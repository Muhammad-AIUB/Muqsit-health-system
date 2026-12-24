"use client";

import { useCallback, useEffect, useState } from "react";
import { adminApi, ApiError, type PaymentRequestRow } from "@/lib/api";
import { ddmmyyyy } from "./date";
import { Dialog, type Question } from "./Dialog";
import { LoadFailed } from "./LoadFailed";
import { OnlinePayments } from "./OnlinePayments";
import { actBtn, actOutline, C, tab, tabActive, td, tdSub, th } from "./styles";

// ── SMS payments (Settings → Payment in the doctor app, 2026-11-01) ────────
// Two lists. Online payments (23/12/2026): what came through the gateway, applied
// by the server. Requests: made by hand before the gateway; the admin credits the
// wallet once the payment has come in. Credit is one transaction on the server
// (wallet + ledger + request) and a request pressed twice is credited once (409).
// The wallet holds SMS; 1 SMS = 0.50 taka.
export function PaymentsPage() {
  const [rows, setRows] = useState<PaymentRequestRow[]>([]);
  const [status, setStatus] = useState<"pending" | "">("pending");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [ask, setAsk] = useState<(Question & { answer: (ok: boolean) => void }) | null>(null);
  const [failed, setFailed] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setRows(await adminApi.paymentRequests(status || undefined));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load the requests. Check your internet connection and try again.");
    } finally {
      setLoading(false);
    }
  }, [status]);
  useEffect(() => { void load(); }, [load]);

  const act = async (r: PaymentRequestRow, kind: "credit" | "reject") => {
    const who = r.doctor?.displayName || r.doctor?.name || "this doctor";
    const question: Question = kind === "credit"
      ? r.kind === "sms"
        ? { title: `Add ${r.quantity ?? 0} SMS to ${who}'s balance?`, body: "Do this only after the payment has been received. The balance is a number of SMS; 1 SMS = 0.50 taka.", confirm: "Add SMS" }
        : { title: `Mark ${who}'s subscription renewal as done?`, body: "Renew is the doctor's monthly subscription. This only records that the renewal was handled: it does not move the date the subscription ends. Set that date under “Subscription ends” in the account list.", confirm: "Mark done" }
      : { title: `Reject ${who}'s request?`, confirm: "Reject", danger: true };
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const ok = await new Promise<boolean>((answer) => setAsk({ ...question, answer }));
    setAsk(null);
    opener?.focus();
    if (!ok) return;
    setBusy(r.id);
    try {
      if (kind === "credit") await adminApi.creditPaymentRequest(r.id);
      else await adminApi.rejectPaymentRequest(r.id);
    } catch (e) {
      setFailed(e instanceof ApiError ? e.message : "The change was not made. Check your internet connection and try again.");
    } finally {
      setBusy(null);
      void load();
    }
  };

  return (
    <div>
      <h1 style={{ fontSize: 22, fontWeight: 700, color: C.n900, marginBottom: 18 }}>SMS payments</h1>
      <OnlinePayments />
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 12 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: C.n900 }}>Requests</h2>
        {!loading && !error && <span style={{ fontSize: 13, color: C.n600, fontVariantNumeric: "tabular-nums" }}>{rows.length} {rows.length === 1 ? "request" : "requests"}</span>}
      </div>
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button type="button" onClick={() => setStatus("pending")} style={status === "pending" ? { ...tab, ...tabActive } : tab}>Pending</button>
        <button type="button" onClick={() => setStatus("")} style={status === "" ? { ...tab, ...tabActive } : tab}>All</button>
      </div>
      {error && <LoadFailed text={error} onRetry={() => void load()} />}
      {!error && (
        <div style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 12, overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", color: C.n600, background: C.n50 }}>
                <th style={th}>Doctor</th><th style={th}>Request</th><th style={th}>Note</th><th style={th}>Date</th><th style={th}>Balance</th><th style={th}>Status</th><th style={th} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} style={{ borderTop: `1px solid ${C.border}` }}>
                  <td style={td}>
                    <div>{r.doctor?.displayName || r.doctor?.name || r.doctorId}</div>
                    <div style={tdSub}>{r.doctor?.email}{r.doctor?.mobile ? ` · ${r.doctor.mobile}` : ""}</div>
                  </td>
                  <td style={{ ...td, fontVariantNumeric: "tabular-nums" }}>
                    {r.kind === "sms" ? `Buy ${r.quantity ?? "—"} SMS` : `Renew monthly subscription${r.quantity ? ` · ${r.quantity} month${r.quantity === 1 ? "" : "s"}` : ""}`}
                    {r.amount !== null && <div style={tdSub}>Pays {r.amount} taka</div>}
                  </td>
                  <td style={{ ...td, maxWidth: 240, overflowWrap: "anywhere" }}>{r.note ?? "—"}</td>
                  <td style={td}>{ddmmyyyy(r.createdAt)}</td>
                  <td style={{ ...td, fontVariantNumeric: "tabular-nums" }}>{r.balance} SMS</td>
                  <td style={td}>{r.status === "credited" ? `Done${r.credited !== null ? ` · ${r.credited} SMS added` : ""}` : r.status === "rejected" ? "Rejected" : "Pending"}</td>
                  <td style={td}>
                    {r.status === "pending" && (
                      <div style={{ display: "flex", gap: 6 }}>
                        <button type="button" disabled={busy === r.id} onClick={() => act(r, "credit")} style={actBtn(C.pri, C.white)}>{r.kind === "sms" ? "Add SMS" : "Mark done"}</button>
                        <button type="button" disabled={busy === r.id} onClick={() => act(r, "reject")} style={actOutline(C.dangerDark)}>Reject</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={7} style={{ ...td, color: C.n600, textAlign: "center" }}>No requests.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {ask && <Dialog title={ask.title} body={ask.body} confirm={ask.confirm} danger={ask.danger} onAnswer={ask.answer} />}
      {failed && <Dialog title="Not done" body={failed} onAnswer={() => setFailed("")} />}
    </div>
  );
}
