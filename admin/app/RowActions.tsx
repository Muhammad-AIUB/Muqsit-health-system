"use client";

import { useState } from "react";
import Link from "next/link";
import { adminApi, ApiError, type Registration } from "@/lib/api";
import { Dialog, type Question } from "./Dialog";
import type { NavId } from "./nav";
import { actBtn, actOutline, actSelect, C } from "./styles";

const TIERS = ["premium", "primary", "secondary"] as const;
type Tier = (typeof TIERS)[number];
const TIER_LABEL: Record<Tier, string> = { premium: "Premium", primary: "Primary", secondary: "Secondary" };

// ── Per-row actions ──────────────────────────────────────────
// "View details" opens the account's page (Profile / Dr's patient data / Profile
// settings; the Profile tab prints). The other buttons depend on which list the
// row is in (see the spec in NAV).
export function RowActions({ reg, mode, onChanged }: { reg: Registration; mode: NavId; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<(Question & { answer: (ok: boolean) => void }) | null>(null);
  const [failed, setFailed] = useState("");

  // Run a mutation with an optional confirm, then reload the list.
  //
  // The question and a failure are drawn by the page (`Dialog` below), not by
  // the browser's confirm() / alert(). After a second one of those the browser
  // offers "Prevent this page from creating additional dialogs"; tick it and
  // every later confirm() answers NO unseen — Suspend and Delete then do
  // nothing at all, with no word why — and a failed action says nothing.
  const run = async (fn: () => Promise<unknown>, question?: Question) => {
    if (question) {
      // Back to the control that asked, whatever the answer.
      const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const ok = await new Promise<boolean>((answer) => setAsk({ ...question, answer }));
      setAsk(null);
      opener?.focus();
      if (!ok) return;
    }
    setBusy(true);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setFailed(e instanceof ApiError ? e.message : "The change was not made. Check your internet connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  // The account's own page, in THIS tab (16/11/2026): it was a new tab with only
  // the print record in it. A link, not a button, so it can still be opened in a
  // new tab on purpose. Its Back returns to the list the account belongs to.
  const view = (
    <Link href={`/accounts/${reg.id}`} style={{ ...actBtn(C.white), textDecoration: "none", display: "inline-flex", alignItems: "center" }}>
      View details
    </Link>
  );

  // Live tiers (premium / primary / secondary) share the same action set; only
  // the "Move to …" targets differ (you can't move a row into the tier it's
  // already in). Trash has its own set below.
  const isLive = mode === "premium" || mode === "primary" || mode === "secondary";
  const targets = TIERS.filter((t) => mode === "trash" || t !== mode);

  // Every tier change revokes the account's sessions (server setTier), and
  // secondary locks the doctor out of their own practice — confirm both.
  const moveTo = (tier: Tier) => {
    const lockout = tier === "secondary" ? " Secondary accounts cannot open their own practice until they are upgraded again." : "";
    // A move to any tier ends a suspension.
    const suspension = reg.approvalStatus === "suspended" ? " This ends the suspension: they will be able to sign in again." : "";
    void run(
      () => adminApi.setTier(reg.id, tier),
      // Red only for the move that locks a doctor out of their own practice.
      { title: `Move ${reg.name} to ${TIER_LABEL[tier]}?`, body: `They will be signed out on every device.${suspension}${lockout}`, confirm: "Move", danger: tier === "secondary" },
    );
  };

  const approveLabel = isLive && reg.approvalStatus === "suspended" ? "Unsuspend" : "Approve";

  const moveSelect = (
    <select
      value=""
      disabled={busy}
      aria-label={`Move ${reg.name} to another tier`}
      onChange={(e) => { if (e.target.value) moveTo(e.target.value as Tier); }}
      style={actSelect}
    >
      <option value="">{mode === "trash" ? "Restore to…" : "Move to…"}</option>
      {targets.map((t) => <option key={t} value={t}>{TIER_LABEL[t]}</option>)}
    </select>
  );

  return (
    // A fixed width: the usual four controls (329px) sit on one line, and a row
    // with more — an account still to approve, or one in Trash — takes a second
    // line of its own instead of squeezing the name and the email beside it
    // (measured in Trash at 1280px: the name was left 58px and broke over
    // three lines, the email mid-word).
    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", width: 340 }}>
      {ask && <Dialog title={ask.title} body={ask.body} confirm={ask.confirm} danger={ask.danger} onAnswer={ask.answer} />}
      {failed && <Dialog title="That did not work" body={failed} onAnswer={() => setFailed("")} />}
      {view}

      {/* A live account that is not approved gets this button; on a suspended
          one it is how the suspension is removed. */}
      {((isLive && reg.approvalStatus !== "approved") || mode === "trash") && (
        <button
          onClick={() => void run(
            () => adminApi.approve(reg.id),
            // Approving restores from Trash and lifts a suspension/rejection:
            // the account can sign in and reach patient data at once.
            mode === "trash" || reg.approvalStatus === "suspended" || reg.approvalStatus === "rejected"
              ? { title: `${approveLabel} ${reg.name}?`, body: `${mode === "trash" ? "This restores the account from Trash and they" : "They"} will be able to sign in right away.`, confirm: approveLabel }
              : undefined,
          )}
          style={actBtn(C.pri, "#fff")}
          disabled={busy}
        >
          {approveLabel}
        </button>
      )}
      {moveSelect}
      {isLive && reg.approvalStatus !== "suspended" && (
        <button
          onClick={() => void run(() => adminApi.suspend(reg.id), { title: `Suspend ${reg.name}?`, body: "They will be signed out on every device right away. There is no end date: they stay suspended until you unsuspend them or move them to another tier.", confirm: "Suspend", danger: true })}
          style={actOutline("#854F0B")}
          disabled={busy}
        >
          Suspend
        </button>
      )}
      {isLive && (
        <button onClick={() => void run(() => adminApi.softDelete(reg.id), { title: `Move ${reg.name} to Trash?`, body: "They'll be signed out and can be restored later.", confirm: "Move to Trash", danger: true })} style={actOutline(C.dangerDark)} disabled={busy}>Delete</button>
      )}
      {mode === "trash" && (
        <button onClick={() => void run(() => adminApi.hardDelete(reg.id), { title: `Permanently delete ${reg.name}?`, body: "This cannot be undone.", confirm: "Delete permanently", danger: true })} style={actOutline(C.dangerDark)} disabled={busy}>Delete permanently</button>
      )}
    </div>
  );
}
