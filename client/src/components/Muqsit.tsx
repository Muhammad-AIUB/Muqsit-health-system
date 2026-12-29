"use client";

import { ChamberSync } from "@/components/layout/ChamberPicker";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { C, font } from "@/theme";
import { MuqsitProvider, useMuqsit } from "@/context/MuqsitContext";
import { useMigrateLocalData } from "@/hooks/useMigrateLocalData";
import { useSubscriptionNotice } from "@/hooks/usePayments";
import type { View } from "@/types";
import { preloadTabScreens } from "./tabScreens";
import DesktopShell from "./layout/DesktopShell";
import MobileShell from "./layout/MobileShell";
import WorkstationSwitcher from "./layout/WorkstationSwitcher";
import DeviceMirror from "./layout/DeviceMirror";
import { SubscriptionBanner, SubscriptionOffScreen } from "./layout/SubscriptionNotice";

const VIEWS: View[] = ["desktop", "mobile"];

// Auth is enforced by RequireAuth at the route level (app/page.tsx) —
// this component renders for signed-in users only.
function MuqsitInner() {
  const { view, setView, activeTab, setActiveTab, isAssistantMode, showWorkstations } = useMuqsit();
  // One-time move of any legacy localStorage data (templates, preferences,
  // drug dates) into the server, then clear the local copies.
  useMigrateLocalData();
  // The other tabs' code, quietly, once the ℞ pad is up.
  useEffect(() => preloadTabScreens(), []);

  // Responsive: follow the actual device width. Phones (<768px) always get the
  // mobile layout — the app previously only switched via the manual toggle, so
  // real phones were served the desktop layout. We derive `effectiveView` for
  // rendering instead of mutating the shared `view` state, so device mirroring
  // (which syncs `view`) is unaffected; the toggle still previews mobile on
  // desktop. Starts false so SSR/first client render match (no hydration flash).
  const [viewportMobile, setViewportMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const apply = () => setViewportMobile(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  const effectiveView: View = viewportMobile ? "mobile" : view;

  // The monthly subscription (owner, 23/12/2026): a warning on every screen in
  // the days after it ended, then the account is off. While it is off the doctor
  // still reaches Settings → Payment; everything else is behind the off screen.
  const subscription = useSubscriptionNotice();
  const pathname = usePathname() ?? "";
  const onPayment = activeTab === "settings" && pathname.replace(/\/+$/, "") === "/settings/payment";
  const openPayment = () => setActiveTab("settings", "/settings/payment");
  const covered = subscription?.state === "off" && (isAssistantMode || !onPayment);
  const notice = subscription && !covered
    ? <SubscriptionBanner notice={subscription} assistant={isAssistantMode} onRenew={onPayment ? undefined : openPayment} />
    : null;

  return (
    <div style={{ fontFamily: font, color: C.n[900] }}>
      {/* ⚕️ Hidden, never unmounted, while the account is off: what was typed and
          not yet saved — in the editor and in a screen's own boxes — is still
          here when the subscription is renewed on another device. */}
      <div data-app-shell style={{ display: covered ? "none" : "contents" }}>
        {/* A quiet utility strip: sync state and the layout preview. The brand is
            NOT repeated here — both shells carry it in their own header, and two
            logos stacked 40px apart read as two different products.
            Not on a real phone: the manual preview is only useful on a larger
            screen, the mobile header shows Synced itself, and a strip here would
            push the shell (and its bottom navigation) off the screen. */}
        {!viewportMobile && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 12, marginBottom: 8, minHeight: 24 }}>
            <div role="status" style={{ fontSize: 11, color: C.n[600], display: "flex", alignItems: "center", gap: 5 }}><div style={{ width: 6, height: 6, borderRadius: "50%", background: C.ok[400] }} /> Synced</div>
            <div role="group" aria-label="Layout preview" style={{ display: "flex", gap: 2, background: C.n[200], borderRadius: 8, padding: 2 }}>
              {VIEWS.map((v) => (
                <button key={v} onClick={() => setView(v)} aria-pressed={view === v} style={{ minHeight: 22, padding: "0 10px", borderRadius: 6, border: "none", cursor: "pointer", fontSize: 11, fontWeight: view === v ? 600 : 500, background: view === v ? C.n[0] : "transparent", color: view === v ? C.n[900] : C.n[600], boxShadow: view === v ? "0 1px 2px rgba(0,0,0,0.08)" : "none", fontFamily: font }}>{v === "desktop" ? "Desktop" : "Mobile"}</button>
              ))}
            </div>
          </div>
        )}

        {effectiveView === "desktop" && <DesktopShell notice={notice} />}
        {effectiveView === "mobile" && <MobileShell preview={!viewportMobile} notice={notice} />}
      </div>

      {covered && <SubscriptionOffScreen endsOn={subscription.endsOn} assistant={isAssistantMode} onRenew={openPayment} hasFocus={!showWorkstations} />}

      {/* Practice picker — auto-selects when there's one, forces a choice when many. */}
      <WorkstationSwitcher />

      {/* Real-time multi-device mirror driver (primary only) — renders nothing. */}
      <DeviceMirror />

      {/* The chamber the user works in (OPD) — renders nothing. */}
      <ChamberSync />
    </div>
  );
}

export default function Muqsit() {
  return (
    <MuqsitProvider>
      <MuqsitInner />
    </MuqsitProvider>
  );
}
