"use client";

import { Fragment, type ReactNode } from "react";
import { C, font } from "@/theme";
import { shadowCard, tabInk, tabOn } from "@/theme/styles";
import { useMuqsit } from "@/context/MuqsitContext";
import MhsMark from "./MhsMark";
import { TABS, TRAILING_TABS, HEADER_TABS, isPrescriptionGroup } from "./tabs";
import TabIcon from "./TabIcon";
import AccountMenu from "./AccountMenu";
import MirrorToggle from "./MirrorToggle";
import { BanglaTyping, LanguageToggle } from "./BanglaTyping";
import ThemeToggle from "./ThemeToggle";
import PatientSearch from "./PatientSearch";
import { WorkstationIndicator } from "./WorkstationSwitcher";
import ChamberPicker from "./ChamberPicker";
import CriticalAlert from "@/components/ipd/CriticalAlert";
import PatientHeader from "@/components/prescription/PatientHeader";
import PrescriptionView from "@/components/prescription/PrescriptionView";
import TabRouter from "@/components/TabRouter";
import InvestigationPopup from "@/components/investigation/InvestigationPopup";
import OePopup from "@/components/examination/OePopup";

// `notice` = a line for every screen (the subscription warning), under the header.
export default function DesktopShell({ notice }: { notice?: ReactNode }) {
  const { activeTab, setActiveTab } = useMuqsit();
  const showHeader = HEADER_TABS.includes(activeTab);

  return (
    <div style={{ border: `1px solid ${C.n[200]}`, borderRadius: 12, overflow: "hidden", background: C.n[50], position: "relative", boxShadow: shadowCard }}>
      {/* Two rows on purpose. On one row the header needed ~1300px, and with the
          page zoom a 1366px laptop has ~1220 — so it wrapped wherever it happened
          to break. Row 1 says who and where; row 2 is the navigation. */}
      <div style={{ background: C.n[0], borderBottom: `1px solid ${C.n[200]}` }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, rowGap: 8, padding: "10px 20px 8px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <MhsMark size={{ width: 32, height: 32 }} radius={8} fontSize={10} letterSpacing="0.02em" />
            <span style={{ fontSize: 15, fontWeight: 600, color: C.n[900], whiteSpace: "nowrap" }}>Muqsit Health System</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <MirrorToggle />
            <WorkstationIndicator />
            <PatientSearch />
            <AccountMenu size={32} />
          </div>
        </div>
        <div style={{ padding: "0 14px 8px" }}>
          <nav aria-label="Main" style={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap", rowGap: 4 }}>
            {TABS.map((t) => {
              const active = activeTab === t.id || (t.id === "prescription" && isPrescriptionGroup(activeTab));
              return (
                <Fragment key={t.id}>
                  <button onClick={t.disabled ? undefined : () => setActiveTab(t.id)} disabled={t.disabled} title={t.disabled ? "Coming soon" : undefined} aria-current={active ? "page" : undefined} style={{ minHeight: 34, padding: "0 12px", borderRadius: 8, border: "none", cursor: t.disabled ? "not-allowed" : "pointer", fontSize: 13, background: active ? tabOn.background : "transparent", color: t.disabled ? C.n[400] : tabInk, fontWeight: active ? 600 : 500, display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "nowrap", fontFamily: font }}><span className="nav-ico"><TabIcon id={t.id} /></span>{t.label}</button>
                  {/* Flashing emergency beacon right after OPD when any IPD patient is Critical. */}
                  {/* "My Chamber" beside Prescription (sheet 28/10/2026, item 8). */}
                  {t.id === "prescription" && <span style={{ margin: "0 6px" }}><ChamberPicker /></span>}
                  {t.id === "opd" && <CriticalAlert onClick={() => setActiveTab("ipd")} />}
                </Fragment>
              );
            })}
            {/* BAN / EN and ☀ / ☾ sit at the end of the tab row, beside Settings. */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: 8 }}>
              <LanguageToggle />
              <ThemeToggle />
            </div>
            {TRAILING_TABS.map((t) => {
              const active = activeTab === t.id;
              return (
                <button key={t.id} onClick={() => setActiveTab(t.id)} aria-current={active ? "page" : undefined} style={{ minHeight: 34, padding: "0 12px", marginLeft: 6, borderRadius: 8, border: "none", cursor: "pointer", fontSize: 13, background: active ? tabOn.background : "transparent", color: tabInk, fontWeight: active ? 600 : 500, display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "nowrap", fontFamily: font }}><span className="nav-ico"><TabIcon id={t.id} /></span>{t.label}</button>
              );
            })}
          </nav>
        </div>
      </div>
      {notice}
      <div style={{ padding: 20 }}>
        {showHeader && <PatientHeader />}
        {activeTab === "prescription" ? <PrescriptionView /> : <TabRouter />}
      </div>
      <InvestigationPopup />
      <OePopup />
      <BanglaTyping />
    </div>
  );
}
