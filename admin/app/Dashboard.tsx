"use client";

import { useEffect, useState } from "react";
import type { AuthUser } from "@/lib/api";
import { AccountsPage } from "./AccountsPage";
import { BrandMark } from "./BrandMark";
import { NAV, navFromUrl, type NavId } from "./nav";
import { PaymentsPage } from "./PaymentsPage";
import { btnGhost, C } from "./styles";

// Line icons (24-unit grid, currentColor) so the nav follows its text colour.
const NAV_ICON: Record<NavId, React.ReactNode> = {
  premium: <path d="M6 3h12l4 6-10 12L2 9z M2 9h20" />,
  primary: <path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z" />,
  secondary: <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M23 21v-2a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8" />,
  trash: <path d="M3 6h18 M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2 M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />,
  payments: <path d="M2 6h20v12H2z M2 10h20 M6 15h4" />,
};

// ── Dashboard (sidebar layout) ───────────────────────────────
export function Dashboard({ user, onLogout }: { user: AuthUser; onLogout: () => void }) {
  const [nav, setNav] = useState<NavId>(navFromUrl);
  useEffect(() => {
    // The router's own history state is kept as it is.
    window.history.replaceState(window.history.state, "", `/?tab=${nav}`);
  }, [nav]);

  return (
    <div style={{ display: "flex", minHeight: "100vh" }}>
      {/* ── Sidebar ── */}
      <aside style={{ width: 220, flexShrink: 0, background: C.white, borderRight: `1px solid ${C.border}`, display: "flex", flexDirection: "column", padding: "20px 12px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "0 10px", marginBottom: 28 }}>
          <BrandMark size={30} />
          <span style={{ fontSize: 14, fontWeight: 600, color: C.n900 }}>Admin</span>
        </div>

        <nav style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1 }}>
          {NAV.map((item) => (
            <button
              key={item.id}
              onClick={() => setNav(item.id)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "10px 12px",
                borderRadius: 8,
                border: "none",
                textAlign: "left",
                fontSize: 13.5,
                fontWeight: nav === item.id ? 600 : 400,
                background: nav === item.id ? C.priLight : "transparent",
                color: nav === item.id ? C.priDark : C.n600,
                cursor: "pointer",
              }}
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
                {NAV_ICON[item.id]}
              </svg>
              {item.label}
            </button>
          ))}
        </nav>

        <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 14, marginTop: 14 }}>
          <div style={{ fontSize: 12.5, color: C.n900, fontWeight: 500, padding: "0 10px", marginBottom: 8, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.name}</div>
          <button onClick={onLogout} style={{ ...btnGhost, width: "100%" }}>Log out</button>
        </div>
      </aside>

      {/* ── Main content ── */}
      <main style={{ flex: 1, padding: "26px 30px", overflow: "auto" }}>
        {nav === "payments" ? <PaymentsPage /> : <AccountsPage mode={nav} />}
      </main>
    </div>
  );
}
