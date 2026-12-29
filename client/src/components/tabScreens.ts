import type { ComponentType } from "react";
import { lazyModule, preloadQuietly } from "@/lib/lazyModule";

// Every tab but Prescription, each in a file of its own: the app opens on the ℞
// pad, and it used to wait for the code of all of them first.
const screen = <P extends object = object>(fetchIt: () => Promise<{ default: ComponentType<P> }>) =>
  lazyModule(() => fetchIt().then((m) => m.default));

export const TAB_SCREENS = {
  opd: screen(() => import("./tabs/OpdView")),
  ipd: screen(() => import("./tabs/IpdView")),
  ptSettings: screen(() => import("./tabs/PatientSettingsView")),
  healthMonitoring: screen(() => import("./tabs/HealthMonitoringView")),
  records: screen(() => import("./prescription/PatientRecordsView")),
  patients: screen(() => import("./tabs/PatientsView")),
  message: screen(() => import("./tabs/MessageView")),
  settings: screen<{ mobile?: boolean }>(() => import("./tabs/SettingsView")),
  revision: screen(() => import("./tabs/RevisionNotesView")),
};

/**
 * Fetches all of them quietly once the app is up. Not only for speed: a release
 * deletes the old files from the server, so an app left open through one could
 * not fetch a tab it had not opened yet, and neither can one that went offline.
 */
export const preloadTabScreens = () => preloadQuietly(Object.values(TAB_SCREENS));
