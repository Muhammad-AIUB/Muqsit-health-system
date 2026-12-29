"use client";

import { C } from "@/theme";
import { useMuqsit } from "@/context/MuqsitContext";
import Icon from "@/components/common/Icon";
import LazyScreen from "@/components/common/LazyScreen";
import { TAB_SCREENS } from "./tabScreens";

// A locked feature reached by deep link (the nav tab is already greyed out).
// Research companion is gated to a higher account tier — kept here so /research
// shows a clear message instead of the working view. (ResearchView itself is
// retained for when the tier is activated.)
function ComingSoon({ title }: { title: string }) {
  return (
    <div style={{ textAlign: "center", padding: "70px 0", color: C.n[500] }}>
      <div style={{ marginBottom: 10, display: "flex", justifyContent: "center" }}><Icon name="lock" size={30} /></div>
      <div style={{ fontSize: 15, fontWeight: 500, color: C.n[800] }}>{title}</div>
      <div style={{ fontSize: 12.5, marginTop: 6 }}>This feature isn’t available on your account yet.</div>
    </div>
  );
}

// Renders the active non-prescription tab (mirrors the original renderPage switch).
// `mobile` is set by the phone shell: its bottom bar has no place for Patients,
// so the "More" page (Settings) is told to offer the way there.
export default function TabRouter({ mobile = false }: { mobile?: boolean }) {
  const { activeTab } = useMuqsit();

  switch (activeTab) {
    case "opd": return <LazyScreen key="opd" code={TAB_SCREENS.opd} name="OPD" screenProps={{}} />;
    case "ipd": return <LazyScreen key="ipd" code={TAB_SCREENS.ipd} name="IPD" screenProps={{}} />;
    case "pt-settings": return <LazyScreen key="pt-settings" code={TAB_SCREENS.ptSettings} name="Patient Settings" screenProps={{}} />;
    case "idsp": return <LazyScreen key="idsp" code={TAB_SCREENS.healthMonitoring} name="Health Monitoring" screenProps={{}} />;
    case "pt-records": return <LazyScreen key="pt-records" code={TAB_SCREENS.records} name="Patient Records" screenProps={{}} />;
    case "patients": return <LazyScreen key="patients" code={TAB_SCREENS.patients} name="Patients" screenProps={{}} />;
    case "message": return <LazyScreen key="message" code={TAB_SCREENS.message} name="Supervised" screenProps={{}} />;
    case "research": return <ComingSoon title="Research companion" />;
    case "settings": return <LazyScreen key="settings" code={TAB_SCREENS.settings} name="Settings" screenProps={{ mobile }} />;
    case "revision": return <LazyScreen key="revision" code={TAB_SCREENS.revision} name="Revision Notes" screenProps={{}} />;
    default: return null;
  }
}
