"use client";

import { useCallback, useEffect, useState } from "react";
import { adminApi, ApiError, PROFESSION_LABELS, type DoctorSettings, type Registration } from "@/lib/api";
import { ddmmyyyy } from "./date";
import { LoadFailed } from "./LoadFailed";
import { NAV, type NavId } from "./nav";
import { RowActions } from "./RowActions";
import { C, inpStyle, td, tdSub, th } from "./styles";
import { EndDate, FeeSelect } from "./Subscription";

// ── Accounts page (all sign-ups + full details) ──────────────
const STATUS_BADGE: Record<string, { bg: string; fg: string }> = {
  pending: { bg: "#FAEEDA", fg: "#854F0B" },
  approved: { bg: "#E1F5EE", fg: "#0F6E56" },
  suspended: { bg: "#EEEEEC", fg: "#6B6B6B" },
  rejected: { bg: "#FCEBEB", fg: "#A32D2D" },
};

export function AccountsPage({ mode }: { mode: NavId }) {
  const trash = mode === "trash";
  const [rows, setRows] = useState<Registration[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      // No status filter → every sign-up regardless of state.
      setRows(await adminApi.listRegistrations());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load the accounts. Check your internet connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // The row shows the settings the server answered, without fetching the whole list again.
  const settingsSaved = (id: string, s: DoctorSettings) =>
    setRows((all) => all.map((r) => (r.id === id ? { ...r, ...s } : r)));

  // Trash = soft-deleted accounts (both tiers, hence the Tier column there).
  // Primary/Secondary = live accounts of that tier.
  const visible = rows.filter((r) =>
    trash ? !!r.deletedAt : !r.deletedAt && r.accountTier === mode,
  );

  // Search rules: BMDC/registration number, name, institution code, email, phone number.
  const q = search.trim().toLowerCase();
  const filtered = q
    ? visible.filter((r) =>
        [r.registrationNo ?? "", r.name, r.institutionCode ?? "", r.email, r.mobile ?? ""].some((v) =>
          v.toLowerCase().includes(q),
        ),
      )
    : visible;

  return (
    <div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 18 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: C.n900 }}>{NAV.find((n) => n.id === mode)?.label}</h1>
        {!loading && !error && (
          <span style={{ fontSize: 13, color: C.n600, fontVariantNumeric: "tabular-nums" }}>
            {q ? `${filtered.length} of ${visible.length}` : visible.length} {visible.length === 1 ? "account" : "accounts"}
          </span>
        )}
      </div>

      <input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search by BMDC number, name, institution code, email or phone…"
        style={{ ...inpStyle, maxWidth: 420, marginBottom: 16 }}
      />

      {error && <LoadFailed text={error} onRetry={() => void load()} />}

      {/* One account, one line of controls. The table had seven columns and the
          last — four controls, 329px of them — was left 163px, so every row
          stacked its actions three deep and stood 117px tall: twelve accounts
          were 1400px of scrolling. Profession now sits under the name and the
          mobile under the email, which is how the two pairs are read anyway,
          and the actions keep their own width. Narrower than that, the table
          scrolls sideways instead of being cut off at the card's edge. */}
      {!error && (
        <div style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 12, overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: C.n50, textAlign: "left", color: C.n600 }}>
                <th style={th}>Name</th>
                <th style={th}>Contact</th>
                <th style={th}>Status</th>
                {trash && <th style={th}>Tier</th>}
                <th style={th}>Signed up</th>
                <th style={th}>Subscription ends</th>
                <th style={th}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr><td style={{ ...td, color: C.n600, padding: "22px 14px" }} colSpan={trash ? 7 : 6}><span role="status" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><span className="spinner" aria-hidden />Loading accounts…</span></td></tr>
              )}
              {!loading && filtered.length === 0 && (
                <tr><td style={{ ...td, color: C.n600, textAlign: "center", padding: "30px 14px" }} colSpan={trash ? 7 : 6}>{q ? "No accounts match your search." : trash ? "Trash is empty." : `No ${mode} accounts yet.`}</td></tr>
              )}
              {!loading && filtered.map((r) => {
                const badge = STATUS_BADGE[r.approvalStatus] ?? STATUS_BADGE.pending;
                return (
                  <tr key={r.id} className="acct-row" style={{ borderTop: `1px solid ${C.border}` }}>
                    <td style={td}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {r.profilePictureUrl ? (
                          <img src={r.profilePictureUrl} alt="" style={{ width: 32, height: 32, borderRadius: "50%", objectFit: "cover", border: `1px solid ${C.border}`, flexShrink: 0 }} />
                        ) : (
                          <div aria-hidden style={{ width: 32, height: 32, borderRadius: "50%", background: C.priLight, color: C.priDark, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11.5, fontWeight: 600, flexShrink: 0 }}>
                            {r.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600 }}>
                            {r.name}
                            {r.freeAccess && <span style={{ marginLeft: 6, fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 999, background: C.okLight, color: C.okDark }}>Free</span>}
                          </div>
                          <div style={tdSub}>{r.profession ? PROFESSION_LABELS[r.profession] ?? r.profession : "—"}</div>
                        </div>
                      </div>
                    </td>
                    <td style={td}>
                      <div style={{ overflowWrap: "anywhere" }}>{r.email}</div>
                      <div style={{ ...tdSub, fontVariantNumeric: "tabular-nums" }}>{r.mobile ?? "—"}</div>
                    </td>
                    <td style={td}>
                      <span style={{ fontSize: 11.5, fontWeight: 600, padding: "3px 10px", borderRadius: 999, background: badge.bg, color: badge.fg }}>
                        {r.approvalStatus}
                      </span>
                      {!trash && <div style={{ marginTop: 6 }}><FeeSelect reg={r} onSettings={(s) => settingsSaved(r.id, s)} /></div>}
                    </td>
                    {trash && (
                      <td style={td}>
                        {(() => {
                          const tc = r.accountTier === "secondary" ? { bg: "#E6F1FB", fg: "#185FA5" }
                            : r.accountTier === "premium" ? { bg: "#F3EAFB", fg: "#7B3FB3" }
                            : { bg: C.okLight, fg: C.okDark };
                          return (
                            <span style={{ fontSize: 11.5, fontWeight: 600, padding: "3px 10px", borderRadius: 999, background: tc.bg, color: tc.fg }}>
                              {r.accountTier}
                            </span>
                          );
                        })()}
                      </td>
                    )}
                    <td style={{ ...td, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{ddmmyyyy(r.createdAt)}</td>
                    <td style={td}><EndDate reg={r} onSettings={(s) => settingsSaved(r.id, s)} readOnly={trash} /></td>
                    <td style={{ ...td, width: "1%" }}>
                      <RowActions reg={r} mode={mode} onChanged={load} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
