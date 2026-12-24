// Colours and shared styles of the console (sign-in, sidebar, accounts, payments).
// The account page has its own set: `accounts/[id]/ui.ts`.

import type { CSSProperties } from "react";

// Same roles as the doctor app (client/src/theme/index.ts): `pri` is the brand
// and anything pressable or selected — blue since 2026-10-05; `ok` is a status
// or category that was green before the rebrand and still is.
export const C = {
  pri: "#1A73E8",
  priDark: "#185ABC",
  priLight: "#E8F0FE",
  okDark: "#0F6E56",
  okLight: "#E1F5EE",
  danger: "#E24B4A",
  dangerDark: "#A32D2D",
  dangerLight: "#FCEBEB",
  warn: "#EF9F27",
  warnLight: "#FAEEDA",
  border: "#E3E6EA",
  n50: "#F8F9FA",
  n500: "#6B7075",
  n600: "#565A5F",
  n900: "#202124",
  white: "#fff",
};

// ── Shared styles ────────────────────────────────────────────
export const lblStyle: CSSProperties = { fontSize: 12, color: C.n600, display: "block", marginBottom: 5 };
export const inpStyle: CSSProperties = { width: "100%", padding: "10px 12px", borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 13, outline: "none", boxSizing: "border-box", fontFamily: "inherit" };
export const eyeBtn: CSSProperties = { position: "absolute", right: 4, top: "50%", transform: "translateY(-50%)", width: 34, height: 34, display: "flex", alignItems: "center", justifyContent: "center", border: "none", borderRadius: 6, background: "transparent", color: C.n600, cursor: "pointer" };
export const errBox: CSSProperties = { fontSize: 12, color: C.dangerDark, background: C.dangerLight, borderRadius: 8, padding: "8px 12px", marginTop: 12 };
export const btnPri: CSSProperties = { padding: "10px 20px", borderRadius: 8, border: "none", background: C.pri, color: "#fff", fontSize: 13, fontWeight: 500, cursor: "pointer" };
export const btnGhost: CSSProperties = { padding: "7px 14px", borderRadius: 8, border: `1px solid ${C.border}`, background: C.white, color: C.n900, fontSize: 12.5, fontWeight: 500, cursor: "pointer" };
// Compact per-row action button. Pass a background (and optional text colour);
// a white background keeps the neutral bordered look, a colour fills it.
export const actBtn = (bg: string, fg?: string): CSSProperties => ({
  padding: "5px 10px",
  borderRadius: 7,
  border: `1px solid ${bg === C.white ? C.border : bg}`,
  background: bg,
  color: fg ?? C.n900,
  fontSize: 12,
  fontWeight: 500,
  cursor: "pointer",
  whiteSpace: "nowrap",
});
// Outlined action (text + border in one colour) for actions that should not
// shout on every row: Suspend, Delete.
export const actOutline = (color: string): CSSProperties => ({ ...actBtn(C.white), color, borderColor: color + "55" });
export const actSelect: CSSProperties = { ...actBtn(C.white), padding: "5px 8px", fontFamily: "inherit", outline: "none" };
export const tab: CSSProperties ={ padding: "7px 16px", borderRadius: 999, border: `1px solid ${C.border}`, background: C.white, color: C.n600, fontSize: 13, cursor: "pointer" };
export const tabActive: CSSProperties = { background: C.priLight, borderColor: C.pri, color: C.priDark, fontWeight: 600 };
export const th: CSSProperties = { padding: "11px 14px", fontWeight: 600, fontSize: 12 };
export const td: CSSProperties = { padding: "11px 14px", color: C.n900, verticalAlign: "middle" };
// The second line of a two-line cell: the profession under a name, the mobile under an email.
export const tdSub: CSSProperties = { fontSize: 12, color: C.n600, marginTop: 2 };
