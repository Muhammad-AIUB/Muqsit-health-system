"use client";

import { useState, type CSSProperties } from "react";
import { adminApi, ApiError, type OnlinePaymentRow } from "@/lib/api";
import { paymentStatus, paymentWhat } from "@/lib/subscription";
import { useLoad } from "./accounts/[id]/useLoad";
import { Dialog } from "./Dialog";

// SMS payments → "Online payments" (owner's sheet, 11/12/2026): what the doctors paid
// through the gateway. The server applies a payment by itself; nothing is credited
// here. "Check again" only makes the server ask the gateway once more, and the row
// then shows what the server answered.

const C = { okDark: "#0F6E56", okLight: "#E1F5EE", danger: "#A32D2D", dangerLight: "#FCEBEB", warn: "#854F0B", warnLight: "#FAEEDA", border: "#E3E6EA", n50: "#F8F9FA", n100: "#EEEEEC", n600: "#565A5F", n900: "#202124", white: "#fff" };
const BADGE: Record<string, { background: string; color: string }> = {
  paid: { background: C.okLight, color: C.okDark },
  pending: { background: C.warnLight, color: C.warn },
  failed: { background: C.dangerLight, color: C.danger },
};
const th: CSSProperties = { padding: "11px 14px", fontWeight: 600, fontSize: 12 };
const td: CSSProperties = { padding: "11px 14px", color: C.n900, verticalAlign: "middle" };
const sub: CSSProperties = { fontSize: 12, color: C.n600, marginTop: 2 };
const btn: CSSProperties = { padding: "5px 10px", borderRadius: 7, border: `1px solid ${C.border}`, background: C.white, color: C.n900, fontSize: 12, fontWeight: 500, cursor: "pointer", whiteSpace: "nowrap" };

const two = (n: number) => String(n).padStart(2, "0");
// dd/mm/yyyy, hh:mm — written out, never `toLocaleString()` (admin/CLAUDE.md).
const stamp = (iso: string) => {
  const d = new Date(iso);
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
};

const LIMIT = 200; // the most rows the server answers

export function OnlinePayments() {
  const loaded = useLoad<OnlinePaymentRow[]>(
    async () => {
      const rows: unknown = await adminApi.onlinePayments();
      if (!Array.isArray(rows)) throw new Error("not the payments");
      return rows as OnlinePaymentRow[];
    },
    "online-payments",
    "Could not load the online payments. Check your internet connection and try again.",
  );
  // Rows checked again since the list was read: the server's newer answer, by id.
  const [checked, setChecked] = useState<Record<string, OnlinePaymentRow>>({});
  const [checking, setChecking] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState("");

  const recheck = async (id: string) => {
    setChecking((s) => new Set(s).add(id));
    try {
      const answer = await adminApi.recheckPayment(id);
      setChecked((all) => ({ ...all, [id]: answer }));
    } catch (e) {
      setFailed(e instanceof ApiError ? e.message : "The payment could not be checked. Check your internet connection and try again.");
    } finally {
      setChecking((s) => { const next = new Set(s); next.delete(id); return next; });
    }
  };

  const list = (loaded.data ?? []).map((p) => checked[p.id] ?? p);
  return (
    <section aria-labelledby="online-payments" style={{ marginBottom: 32 }}>
      <h2 id="online-payments" style={{ fontSize: 16, fontWeight: 600, color: C.n900 }}>Online payments</h2>
      <div style={{ ...sub, marginBottom: 12 }}>
        Paid by doctors through the payment gateway. A paid one is applied by itself: nothing has to be added by hand.
        {list.length >= LIMIT && ` The latest ${LIMIT} are shown.`}
      </div>
      {loaded.error ? (
        <div role="alert" style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 12.5, color: C.danger, background: C.dangerLight, borderRadius: 8, padding: "8px 12px" }}>
          <span>{loaded.error}</span>
          <button type="button" onClick={loaded.retry} style={btn}>Try again</button>
        </div>
      ) : (
        <div style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 12, overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", color: C.n600, background: C.n50 }}>
                <th style={th}>When</th><th style={th}>Doctor</th><th style={th}>What</th><th style={th}>Amount</th><th style={th}>Status</th><th style={th} />
              </tr>
            </thead>
            <tbody>
              {loaded.loading && (
                <tr><td colSpan={6} style={{ ...td, color: C.n600 }}><span role="status" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><span className="spinner" aria-hidden />Loading payments…</span></td></tr>
              )}
              {loaded.data && list.length === 0 && (
                <tr><td colSpan={6} style={{ ...td, color: C.n600, textAlign: "center" }}>No online payments yet.</td></tr>
              )}
              {list.map((p) => {
                const who = p.doctor?.displayName || p.doctor?.name || p.doctorId;
                const busy = checking.has(p.id);
                return (
                  <tr key={p.id} style={{ borderTop: `1px solid ${C.border}` }}>
                    <td style={{ ...td, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{stamp(p.createdAt)}</td>
                    <td style={td}>
                      <div>{who}</div>
                      <div style={sub}>{p.doctor?.email}{p.doctor?.mobile ? ` · ${p.doctor.mobile}` : ""}</div>
                    </td>
                    <td style={td}>{paymentWhat(p)}</td>
                    <td style={{ ...td, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{p.amount} taka</td>
                    <td style={td}>
                      <span style={{ fontSize: 11.5, fontWeight: 600, padding: "3px 10px", borderRadius: 999, whiteSpace: "nowrap", ...(BADGE[p.status] ?? { background: C.n100, color: C.n600 }) }}>{paymentStatus(p.status)}</span>
                      {p.status !== "paid" && p.failReason && <div style={{ ...sub, maxWidth: 260, overflowWrap: "anywhere" }}>{p.failReason}</div>}
                    </td>
                    <td style={td}>
                      {p.status !== "paid" && (
                        <button type="button" disabled={busy} onClick={() => void recheck(p.id)} aria-label={`Check ${who}'s payment again`} style={{ ...btn, color: busy ? C.n600 : C.n900 }}>
                          {busy ? "Checking…" : "Check again"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {failed && <Dialog title="Not checked" body={failed} onAnswer={() => setFailed("")} />}
    </section>
  );
}
