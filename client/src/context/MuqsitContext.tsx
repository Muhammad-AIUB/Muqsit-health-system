"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { TAB_PATHS, tabFromPath } from "@/components/layout/tabs";
import { activityApi, ApiError, patientsApi, prescriptionsApi, prescriptionDraftApi, opdApi, setActiveWorkstationId, type Patient, type Workstation } from "@/lib/api";
import { createRxSnapshotGate } from "@/lib/rxSnapshot";
import { mergeThumbs, safeThumbMap, type ThumbMap } from "@/lib/imageThumbs";
import { buildRxAlertInput, checkRxAlerts } from "@/lib/rxAlerts";
import { patientToPtInfo } from "@/lib/patientForm";
import { displayAge } from "@/lib/age";
import { useAuth } from "@/context/AuthContext";
import { parseInvestigationEntries, mergeFindings, type InvFinding } from "@/lib/investigationSummary";
import { savedChamber, setChamber } from "@/lib/chamber";
import { oeEntriesForDate, type OeFinding } from "@/lib/onExaminationSummary";
import { isoToDdmmyyyy } from "@/lib/dateInput";
import { rxDrugHistoryEntries, syncRxDrugHistory, sameEntries, mirrorClaims, withoutBlocksIn, mergeWithRecord } from "@/lib/rxDrugHistory";
import { unwritableRows, writableItems } from "@/lib/rxRows";
import { readPadHold } from "@/lib/rxPadHold";
import { fingerprint } from "@/lib/visitSig";
import { notesToSave } from "@/lib/finalDiagnosisNotes";
import type { Row } from "@/components/prescription/MedicinePad";
import { adviceLinesFor, padMedicines, syncRxAdvice } from "@/lib/rxDrugAdvice";
import { useDrugAdvice } from "@/hooks/useDrugAdvice";
import { pruneHidden } from "@/lib/investigationHidden";
import { PERM_KEY_OF_LABEL, ALWAYS_ALLOWED } from "@/lib/permissions";
import { tell } from "@/lib/dialogs";
import { historyNotUpdated, notSavedBody, rxNotSaved, whyNotSaved, type SaveNotice, type SaveNoticeKind } from "@/lib/saveNotice";
import { sendUntilAnswered } from "@/lib/sendAgain";
import type {
  Page,
  View,
  TabId,
  RxItem,
  OeData,
  PtInfo,
  FamilyForm,
  FamilyMember,
  IpdPatient,
} from "@/types";

type StringList = string[];
type SetStringList = Dispatch<SetStateAction<StringList>>;

export interface LeftField {
  label: string;
  items: StringList;
  set: SetStringList;
  sugKey?: string;
  /**
   * The assistant permission key gating this field, when its LABEL cannot
   * identify it on its own — see `ExpandableField`'s `permKey`. Only "Note" and
   * "Plan" need it today: they share `rx.note`, and "Plan" collides with the
   * IPD sheet's own label.
   */
  permKey?: string;
}

// ── Initial values ──────────────────────────────────────────
const initialPtInfo: PtInfo = {
  name: "", hospitalId: "", bloodGroup: "", dob: "", age: "", sex: "", ethnicity: "", religion: "Islam",
  mobile: "", nid: "", spouseMobile: "", relativeMobile: "", relativeRelation: "",
  district: "", fullAddress: "", monthlyIncome: "", picture: null, tags: [],
};

const initialOeData: OeData = {
  age: "", dob: "",
  heightCm: "", heightFt: "", heightIn: "",
  weightLb: "", weightKg: "",
  sbp: "", dbp: "",
  pulse: "", pulseNote: "",
  rr: "", spo2: "",
  anaemia: "", jaundice: "",
  ascites: "",
  auscHeart: "", auscLung: "",
  specialNote: "",
  diseaseHistory: "", surgicalHistory: "",
};

/** Said when Save & print refuses a pad with a line it cannot write. */
export const UNWRITABLE_PAD =
  "Not saved: a line on the prescription has no medicine name (marked in red on the ℞ pad). Type the medicine's name on that line — for a >>> line, on the line above it — or remove the line.";

// ⚕️ The ℞ pad's held lines, read back from a draft or another device
// (lib/rxPadHold.ts). A hold that is there and cannot be read is SAID — its
// lines are not on the pad — never dropped without a word (independent
// review, 19/10/2026). Nothing this build writes reads back as unreadable.
function heldFrom(x: unknown): Row[] | null {
  const rows = readPadHold(x);
  if (rows === null && x !== undefined && x !== null) {
    console.warn("[rx] lines the ℞ pad held could not be read back:", x);
    void tell({
      title: "Lines of the ℞ pad could not be brought back",
      body: "The visit was restored, but lines on its ℞ pad that had no medicine name could not be read, and they are not on the pad. Check the prescription before saving it.",
    });
  }
  return rows;
}

// Returns today's date as YYYY-MM-DD (ISO) in the device's local timezone.
// Using an explicit template keeps the format stable on stripped-ICU runtimes
// where toLocaleDateString("en-CA") may not return YYYY-MM-DD.
function todayISO(): string {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}

// Identity of a family-tree entry: the linked patient when there is one (the
// server's linkNew sets it), else every field the entry carries.
function familyKey(m: FamilyMember): string {
  const linked = (m as FamilyMember & { patientId?: unknown }).patientId;
  if (typeof linked === "string" && linked) return `id:${linked}`;
  return JSON.stringify([m.name ?? "", m.relation ?? "", m.mobile ?? "", m.nid ?? "", m.sex ?? ""]);
}

// Keep the returned promise usable by a caller that awaits it (Undo bar, error
// line) while one that ignores it never raises an unhandled rejection.
// Who an OPD row is for, read off a draft snapshot: a status write that has to
// create the row never names it "Patient" (review of dfdd1c4).
function opdWho(s: Record<string, unknown>) {
  const str = (k: string) => (typeof s[k] === "string" ? (s[k] as string) : "");
  return {
    name: str("ptName").trim() || undefined, phone: str("ptPhone") || undefined,
    age: wholeAge(str("ptAge")), gender: str("ptGender") || undefined,
  };
}

// An age the OPD queue takes: a whole number of years, or nothing. A typed
// `1.5` sent as it stands was refused (`@IsInt`), and the status write with
// it — a printed visit left "Incomplete" (review of 409be0b).
function wholeAge(s: string): number | undefined {
  const t = s.trim();
  return /^\d{1,3}$/.test(t) && Number(t) <= 150 ? Number(t) : undefined;
}

// Whether the list holds these entries together, in this order.
function hasRun(list: string[], entries: string[]): boolean {
  for (let i = 0; i + entries.length <= list.length; i++) {
    if (entries.every((e, k) => list[i + k] === e)) return true;
  }
  return false;
}

// The list without the LAST run of exactly these entries, together and in this
// order — the lines one press added. Line by line, a failed medicine's taper
// took another medicine's identical taper off the list (review of 409be0b).
function withoutBlock(list: string[], entries: string[]): string[] {
  for (let i = list.length - entries.length; i >= 0; i--) {
    if (entries.every((e, k) => list[i + k] === e)) return [...list.slice(0, i), ...list.slice(i + entries.length)];
  }
  return list;
}

// The list with the FIRST run of exactly these entries — together, in this
// order — replaced by `to`: one stored medicine with its date and durations put
// right (`editDrugHistoryBlock`). The list itself is not changed.
function replaceRun(list: string[], from: string[], to: string[]): string[] {
  for (let i = 0; i + from.length <= list.length; i++) {
    if (from.every((e, k) => list[i + k] === e)) return [...list.slice(0, i), ...to, ...list.slice(i + from.length)];
  }
  return list;
}

function surfaced<T>(p: Promise<T>, what: string): Promise<T> {
  p.catch((e) => console.error(`[patient] ${what} was NOT saved:`, e));
  return p;
}

// ── The store hook (single source of truth) ─────────────────
function useMuqsitStore() {
  const queryClient = useQueryClient();
  // The signed-in user — used (via ref, so callbacks stay stable) to tell a
  // SUPERVISED patient (owned by another doctor) from an owned one.
  const { user: authUser } = useAuth();
  const authIdRef = useRef<string | null>(null);
  useEffect(() => { authIdRef.current = authUser?.id ?? null; }, [authUser]);
  const [page, setPage] = useState<Page>("login");
  const [view, setView] = useState<View>("desktop");

  // The active tab is mirrored to the URL (see TAB_PATHS): switching tabs
  // pushes a history entry via the native History API — a shallow update,
  // so the app shell (and all the state below) survives tab changes —
  // while refresh and deep links are served by the app/[tab] route.
  const [activeTab, setActiveTabState] = useState<TabId>(() =>
    typeof window === "undefined" ? "prescription" : tabFromPath(window.location.pathname) ?? "prescription",
  );

  // `path` opens a page inside the tab (e.g. "/settings/payment"); default: the tab's own.
  const setActiveTab = useCallback((tab: TabId, path: string = TAB_PATHS[tab]) => {
    setActiveTabState(tab);
    if (typeof window !== "undefined" && window.location.pathname !== path) {
      window.history.pushState(null, "", path);
    }
  }, []);

  // Browser back/forward moves between tabs.
  useEffect(() => {
    const onPop = () => setActiveTabState(tabFromPath(window.location.pathname) ?? "prescription");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Patient header — starts empty; the date defaults to today.
  const [ptName, setPtName] = useState("");
  const [ptAge, setPtAge] = useState("");
  const [ptGender, setPtGender] = useState("");
  const [ptAddress, setPtAddress] = useState("");
  const [ptWeight, setPtWeight] = useState("");
  const [ptDate, setPtDate] = useState(todayISO);
  const [ptPhone, setPtPhone] = useState("");
  const [ptHospitalId, setPtHospitalId] = useState("");

  // Left column fields
  const [chiefComplaints, setChiefComplaints] = useState<StringList>([]);
  const [previousComplaints, setPreviousComplaints] = useState<StringList>([]);
  const [history, setHistory] = useState<StringList>([]);
  const [investigation, setInvestigation] = useState<StringList>([]);
  // ⚕️ Set while an IPD admission's detail view BORROWS `investigation` and
  // `invImages` (to reuse the one Investigation popup); holds the loaded OPD
  // patient's own values meanwhile. While set, those two fields hold ANOTHER
  // patient's findings, so nothing may persist or mirror them as this editor's:
  // the draft auto-save stands down and the mirror sends the held values. See
  // `beginInvBorrow`.
  const invBorrowRef = useRef<{ inv: StringList; img: Record<string, string> } | null>(null);
  // ⚕️ Investigation findings the doctor marked "do not print" (2026-09-21),
  // by their exact stored string. It changes the printed document only — the
  // findings themselves stay in the record and stay on screen. Carried in the
  // draft snapshot, so the marks survive a reload and a patient switch and last
  // until the doctor unhides them; a new visit starts with an empty list and so
  // with nothing hidden. See `lib/investigationHidden.ts`.
  const [hiddenInvestigation, setHiddenInvestigation] = useState<StringList>([]);
  // ⚕️ The WHOLE Drug history section, kept off the printed sheet (2026-09-21).
  // A boolean, not a list: the medicines live behind a modal, so this row can
  // only offer an all-or-nothing choice — see `DrugHistoryField`.
  // Hidden BY DEFAULT since the physician's sheet of 18/10/2026 (item 1:
  // "Drug history hidden default thakbe"): every new visit starts with it off
  // the sheet, and ⊘ puts it back on for that visit.
  const [hideDrugHistory, setHideDrugHistory] = useState(true);
  // ⚕️ ⊘ Hide for On examination (physician's sheet 28/10/2026, item 7: "like
  // the medication list, it can be hidden before printing"). Whole section,
  // like Drug history — but OFF by default: On examination has always printed,
  // and a new visit must print it exactly as before until ⊘ is pressed.
  const [hideOnExamination, setHideOnExamination] = useState(false);
  // ⚕️ ⊘ Hide for the History section (physician's sheet 28/10/2026, item 7:
  // "like the medication list, it can be hidden before printing"). Whole
  // section — this visit's History lines and the patient's Disease / Surgical
  // history under them. OFF by default: History has always printed, and a new
  // visit prints it exactly as before until ⊘ is pressed.
  const [hideHistory, setHideHistory] = useState(false);
  // ⚕️ A hide mark must not outlive the finding it was put on. Without this, a
  // line deleted and later re-typed — the same words, a different clinical
  // moment — would come back already hidden, with nothing on screen saying why.
  // Returns `prev` unchanged when nothing was orphaned, so this cannot loop.
  useEffect(() => {
    // An admission's findings are on loan in `investigation`: the marks belong
    // to the OPD patient's own list, which comes back when the loan ends.
    if (invBorrowRef.current) return;
    setHiddenInvestigation((prev) => {
      if (prev.length === 0) return prev;
      const next = pruneHidden(prev, investigation);
      return next.length === prev.length ? prev : next;
    });
  }, [investigation]);
  const [drugHistory, setDrugHistory] = useState<StringList>([]);
  // ⚕️ The loaded patient's drug history AS STORED on their record (null = no
  // saved patient). Opening a patient hydrates `drugHistory` from the record, so
  // a non-empty list says nothing about THIS visit — counting it as "work" made
  // merely opening a patient with any stored medication auto-save an incomplete
  // prescription and put a token in today's OPD queue for someone never seen.
  // Only a list that differs from this baseline is visit content.
  const drugHistoryBaselineRef = useRef<string[] | null>(null);
  // Every write this editor makes to a patient's drug history goes through this
  // queue, one after another: Save & print's whole list, and "+ Add medicine"'s
  // appends after it (review of 409be0b: a line added right after the print
  // was lost when the print's list landed after it).
  const dhWritesRef = useRef<Promise<unknown>>(Promise.resolve());
  // Lines a failed "+ Add medicine" took back off the screen. A whole-list
  // write queued BEFORE that was known (a re-print, its list taken with the
  // line) sends its list without them (review of b8e4a3e: the doctor was told
  // the line was not added, and the re-print then wrote it).
  const dhWithdrawnRef = useRef<{ pid: string; entries: string[]; seq: number }[]>([]);
  const dhSeqRef = useRef(0);
  const drugHistoryIsVisitContent = (list: string[]) => !sameEntries(list, drugHistoryBaselineRef.current ?? []);
  const [onExamination, setOnExamination] = useState<StringList>([]);
  // "Note / plan" was one field until 2026-09-07; the physician split it into
  // two lists. `note` keeps its column (and everything already stored in it).
  const [note, setNote] = useState<StringList>([]);
  const [plan, setPlan] = useState<StringList>([]);
  const [provisionalDiagnosis, setProvisionalDiagnosis] = useState<StringList>([]);
  const [associatedIllness, setAssociatedIllness] = useState<StringList>([]);
  const [finalDiagnosis, setFinalDiagnosis] = useState<StringList>([]);
  // ⚕️ "Additional information" beside each Final diagnosis (physician,
  // 07/12/2026): "diagnosis<SEP>note" pairs, a list of their own — never written
  // into `finalDiagnosis`, whose exact text statistics, advice and alerts match.
  // A note whose diagnosis is no longer on the list stays here (an Undo finds it
  // again) but is not sent or printed (`notesToSave`). Everything that replaces
  // the editor replaces this with it, or one patient's note would reach the next.
  const [finalDiagnosisNotes, setFinalDiagnosisNotes] = useState<StringList>([]);

  // Right column
  const [rxItems, setRxItems] = useState<RxItem[]>([]);
  const [advice, setAdvice] = useState<StringList>([]);
  const [adviceTest, setAdviceTest] = useState<StringList>([]);
  // ⚕️ Special advice per medicine (℞ pad •••, lib/rxDrugAdvice.ts). Per VISIT:
  // `rxAdviceOwned` = Advice lines the mirror itself added (the only lines it may
  // ever withdraw); `rxAdviceOff` = lines the doctor unticked for a medicine on
  // this visit. Both ride the draft and the device mirror; resetEditor clears them.
  const [rxAdviceOwned, setRxAdviceOwned] = useState<StringList>([]);
  const [rxAdviceOff, setRxAdviceOff] = useState<StringList>([]);
  // ⚕️ The Drug-history lines the ℞ mirror INSERTED this visit — the only ones
  // it may ever withdraw (`mirrorClaims`, lib/rxDrugHistory.ts). Part of the
  // visit, like `rxAdviceOwned`: it rides the draft and the device mirror, so a
  // reload or a second device knows it (second review, 18/10/2026). `null` =
  // not known (a draft or a peer from before it existed): the mirror then claims
  // what the pad writes, as it always did.
  const [rxMirrorOwned, setRxMirrorOwned] = useState<StringList | null>(null);
  // The line under the Save buttons, with its KIND (lib/saveNotice.ts) — a
  // save that did not happen is a box (`tell()`), never this line.
  const [savedMsg, setSavedMsg] = useState<SaveNotice | null>(null);
  // Each line takes ITSELF off after its time, and nothing else: one timer per
  // message used to clear whatever was showing when it ran, and a warning's
  // three seconds took "Prescription saved!" off a second after it appeared.
  const notify = useCallback((kind: SaveNoticeKind, text: string, ms: number) => {
    const notice: SaveNotice = { kind, text };
    setSavedMsg(notice);
    setTimeout(() => setSavedMsg((now) => (now === notice ? null : now)), ms);
  }, []);
  // ⚕️ The OPD ℞ pad's rows, HELD while a line on them cannot be written
  // (`unwritableRows`, lib/rxRows.ts; lib/rxPadHold.ts) — a dose with no
  // medicine name, a >>> line with no named medicine directly above it. Such a
  // line is never in `rxItems` (the printed sheet reads a nameless line as a
  // >>> line), so until 19/10/2026 a pad drawn again from `rxItems` — another
  // tab, a reload, a mirrored device — was drawn without it, and nothing said
  // so. Part of the visit: it rides the draft, `incompleteRx` and the device
  // mirror, and `resetEditor` clears it. Written by the pad (`usePadSync`);
  // `null` while every line can be written.
  const [rxPadHeld, setRxPadHeld] = useState<Row[] | null>(null);
  // How many lines of the pad cannot be written as they stand. While any is,
  // Save & print, Preview PDF and Save to complete later refuse: a >>> line
  // with no medicine above it was printed under the medicine before
  // (18/10/2026). From the hold, so it holds with the ℞ column off the screen
  // and on a mirrored device (it was reported by RightColumn, and set to 0 as
  // the column left the screen).
  const rxPadUnwritable = useMemo(() => (rxPadHeld ? unwritableRows(rxPadHeld).length : 0), [rxPadHeld]);
  // Bumped by every `resetEditor`, and by the device mirror when it brings
  // another patient: a new visit, which redraws the ℞ pad from `rxItems`
  // (lib/usePadSync.ts) — never carries one patient's lines over.
  const [editorEpoch, setEditorEpoch] = useState(0);
  const rxPadUnwritableRef = useRef(0);
  rxPadUnwritableRef.current = rxPadUnwritable;
  const [followUpNum, setFollowUpNum] = useState("");
  const [followUpUnit, setFollowUpUnit] = useState("day");
  const [followUpMandatory, setFollowUpMandatory] = useState(false);
  // Days the doctor pushed the follow-up date on (the +1 button). Editor-only: the date itself is worked out from the visit date and the number, so a reopened visit starts from the plain date.
  const [followUpShift, setFollowUpShift] = useState(0);

  // Investigation popup
  const [showInvPopup, setShowInvPopup] = useState(false);
  const [invActiveCat, setInvActiveCat] = useState("Hematology");
  const [invFormData, setInvFormData] = useState<Record<string, string>>({});
  const [calDate, setCalDate] = useState<Date>(new Date());
  const [showMonthPicker, setShowMonthPicker] = useState(false);
  const [invSearch, setInvSearch] = useState("");
  const [invImages, setInvImages] = useState<Record<string, string>>({});

  // "Patient records" view galleries — uploaded prescription and report image
  // URLs (self-hosted /uploads). Persisted on the Patient record.
  const [rxImages, setRxImages] = useState<string[]>([]);
  // Fingerprint of the printed sheet behind the newest AUTO gallery snapshot
  // (lib/rxSnapshot.ts). A ref, not state: nothing renders it, and a ref reads
  // at its current value rather than the value some earlier render closed over
  // — which matters because the click handler that uses it was built before the
  // save it belongs to even started.
  const rxGateRef = useRef(createRxSnapshotGate());
  // ⚕️ Prescribing warnings the doctor pressed "Ignore warning" on, by
  // `RxAlert.id`. THIS PRESCRIPTION ONLY (physician's decision, 2026-08-23):
  // never persisted, cleared when the visit is saved and when the editor is
  // reset, so the next visit puts the same decision in front of the doctor
  // again. It hides the ℞ pad's bubble and nothing else — the advisory in
  // "Notifications, Chats & Reports" stays up, and the save-time audit line
  // is written whether the warning was ignored or not.
  const [ignoredAlerts, setIgnoredAlerts] = useState<ReadonlySet<string>>(() => new Set());
  const ignoreAlert = useCallback((id: string) => {
    setIgnoredAlerts((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, []);
  // The pad's sign tucks every warning away / brings every one back (including
  // one the doctor ignored). Since 2026-09-24 this set means "message
  // dismissed", never "sign out" — the sign stays while the medicine does.
  const hideAlerts = useCallback((ids: string[]) => {
    setIgnoredAlerts((prev) => (ids.every((id) => prev.has(id)) ? prev : new Set([...prev, ...ids])));
  }, []);
  const showAlerts = useCallback((ids: string[]) => {
    setIgnoredAlerts((prev) => (ids.some((id) => prev.has(id)) ? new Set([...prev].filter((x) => !ids.includes(x))) : prev));
  }, []);
  const [reportImages, setReportImages] = useState<string[]>([]);
  // Small copies for both galleries above, keyed by full image URL. Display-only
  // (lib/imageThumbs.ts), and kept in a ref as well as state because it is
  // merged inside save callbacks that must not re-create on every change.
  const [imageThumbs, setImageThumbs] = useState<ThumbMap>({});
  const imageThumbsRef = useRef<ThumbMap>({});
  const putThumbs = useCallback((added: ThumbMap): ThumbMap | null => {
    if (!added || Object.keys(added).length === 0) return null;
    const next = mergeThumbs(imageThumbsRef.current, added);
    imageThumbsRef.current = next;
    setImageThumbs(next);
    return next;
  }, []);

  // On-examination popup + patient settings
  const [showOePopup, setShowOePopup] = useState(false);
  const [ptSettingsTab, setPtSettingsTab] = useState("info");
  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  // Persistent per-patient investigation history (records-page summary).
  const [investigationSummary, setInvestigationSummary] = useState<InvFinding[]>([]);
  const [onExaminationSummary, setOnExaminationSummary] = useState<OeFinding[]>([]);
  // ⚕️ Id of the patient whose RECORD collections above (galleries, thumbs,
  // family tree, investigation / on-examination history, HM ticks) are in state
  // right now, straight from the server (null = none / not loaded yet). Every
  // writer that PATCHes one of those collections WHOLE refuses unless this
  // matches its target: until the fetch lands, the lists are a blank stand-in —
  // or, without this, the PREVIOUS patient's — and a whole-value PATCH built on
  // them overwrites the stored record.
  const recordHydratedRef = useRef<string | null>(null);
  // Bumped whenever the editor is reset (patient opened / new / workstation
  // switch) and whenever another device's state is applied to it (the device
  // mirror), so the mount-time draft hydration can tell it is no longer wanted.
  const editorEpochRef = useRef(0);
  // Moved by each `loadPatientById`: only the last patient asked for is opened.
  const loadSeqRef = useRef(0);
  // Family members the doctor deliberately removed from this patient's tree, by
  // identity (`familyKey`), so the merge in `saveFamilyMembers` does not bring
  // them back from the stored copy. Per patient.
  const familyRemovedRef = useRef<{ pid: string | null; keys: Set<string> }>({ pid: null, keys: new Set() });
  const [showFamilyForm, setShowFamilyForm] = useState(false);
  const [familyRelation, setFamilyRelation] = useState("");
  const [familyForm, setFamilyForm] = useState<FamilyForm>({ name: "", mobile: "", nid: "", sex: "" });
  const [ptInfo, setPtInfo] = useState<PtInfo>(initialPtInfo);
  // Patient-settings form unlock: existing patients open read-only until
  // "Edit" is pressed. Lives here (not in the view) so it can be mirrored.
  const [ptEditing, setPtEditing] = useState(true);
  // id of the patient currently loaded for editing (null = creating a new one)
  const [currentPatientId, setCurrentPatientId] = useState<string | null>(null);
  // `currentPatientId` as of RIGHT NOW. A callback created before the patient
  // existed still closes over the old state, and `savePrescription` creates the
  // patient mid-flight — which is how the very first gallery snapshot used to be
  // dropped for a new patient: the PATCH was skipped for a null id and the
  // patient-load effect then replaced the local list with the server's.
  const patientIdRef = useRef<string | null>(null);
  useEffect(() => { patientIdRef.current = currentPatientId; }, [currentPatientId]);

  // IPD events + misc
  const [eventsPatient, setEventsPatient] = useState<IpdPatient | null>(null);
  const [eventMsg, setEventMsg] = useState("");
  const [rcQuery, setRcQuery] = useState("");
  const [rcFilter, setRcFilter] = useState("both");
  const [rcSelected, setRcSelected] = useState<Set<string>>(new Set());
  const [watchPatient, setWatchPatient] = useState(false);

  // Health monitoring selections
  const [hmDrugs, setHmDrugs] = useState<Set<string>>(new Set());
  const [oeData, setOeData] = useState<OeData>(initialOeData);

  // ── Handlers ──────────────────────────────────────────────
  const handleLogin = () => setPage("app");

  // ⚕️ Nothing here puts a NEW medicine on the pad: this store holds the pad,
  // clears it, and restores it from a draft or another device. What goes onto
  // it comes from the pad itself (`MedicinePad` via `RightColumn`), "Your
  // usual", the OPD templates the signed-in user saved, Drug history's "Move to Rx"
  // and "Add Bulk Medicine" — each of them what a doctor wrote, and no more.
  // The legacy drug picker (`addDrug`: any medicine of an 18-item list, with
  // `1+0+1 · After meal · 5 days` beside it) and the static "templates"
  // (`loadTemplate`: whole regimens written into the app) were reachable from
  // no screen, and were removed on 2026-10-14 so that neither could come back
  // by accident.
  // Saves the prescription to the API. If no saved patient is loaded,
  // a patient record is created first from the header fields.
  //
  // ⚕️ NOT re-entrant, and it does not serialise itself. Two overlapping calls
  // POST twice and the consultation lands in the record as two prescriptions —
  // which is exactly what a double-press on Save & print used to do. Its one
  // caller, `PrescriptionView#handleSave`, holds a synchronous in-flight guard;
  // any new caller owes the same.
  const savePrescription = async (): Promise<boolean> => {
    // ⚕️ Never save — and so never print — a pad with a line it cannot write:
    // as the pad reports it, or as the items themselves read (an old draft, a
    // peer device: `writableItems`).
    if (rxPadUnwritableRef.current > 0 || writableItems(rxItems).dropped > 0) {
      tell({ title: "The prescription was not saved.", body: UNWRITABLE_PAD, tone: "danger" });
      return false;
    }
    // A prescription is saveable with a medicine OR any clinical detail/advice —
    // not every visit prescribes a drug. Only a completely empty form is blocked.
    const hasContent =
      rxItems.length > 0 ||
      drugHistoryIsVisitContent(drugHistory) ||
      [
        chiefComplaints, previousComplaints, history, investigation,
        onExamination, note, plan, provisionalDiagnosis, associatedIllness, finalDiagnosis,
        advice, adviceTest,
      ].some((a) => a.length > 0);
    if (!hasContent) {
      notify("warn", "Add a medicine or some clinical detail before saving.", 3000);
      return false;
    }
    let ok = false;
    // An answer of the create was lost on the way: the prescription MAY be on
    // the record (`rxNotSaved`).
    let answerLost = false;
    // What is SENT is what is printed (review, 19/10/2026): anything typed while
    // the save is on its way is not on the record, and is parked.
    const sentSig = visitSigRef.current;
    // …and how far the drug history's withdrawals had got at the press: the
    // list this save writes is the one at the press, so a line withdrawn after
    // it — also while the prescription is on its way — is taken out of it
    // (review of 340d901: read after the answer, it missed those).
    const dhSince = dhSeqRef.current;
    try {
      let pid = currentPatientId;
      if (!pid) {
        const patient = await patientsApi.create({
          name: ptName.trim() || "Unnamed patient",
          hospitalId: ptHospitalId || undefined,
          age: ptAge ? Number(ptAge) : undefined,
          // Header age is always manual — base it to this year so it auto-increments.
          ageAsOfYear: ptAge ? new Date().getFullYear() : undefined,
          sex: ptGender || undefined,
          mobile: ptPhone || undefined,
          fullAddress: ptAddress || undefined,
          pictureUrl: ptInfo.picture || undefined,
        });
        pid = patient.id;
        setCurrentPatientId(pid);
        // Synchronously, not via the effect: the rest of this save (and the
        // gallery snapshot that follows it) runs before React re-renders.
        patientIdRef.current = pid;
        // A patient created a moment ago has no stored drug history, so what is
        // in the editor IS their history — the guard on the write below can let
        // it through.
        drugHistoryHydratedRef.current = pid;
        drugHistoryBaselineRef.current = [];
        // Same for the record collections: a new patient has none stored, so
        // what the editor holds (carried over just below) IS the record.
        recordHydratedRef.current = pid;
        // Flush everything that was entered BEFORE this patient existed — the
        // per-change PATCHes (family tree, health-monitoring ticks/dates, watch,
        // image galleries) all no-op without a patient id, so carry them over
        // now. Non-fatal: a prescription must still save even if this fails.
        const carryOver: Parameters<typeof patientsApi.update>[1] = {};
        if (rxImages.length) carryOver.prescriptionImages = rxImages;
        if (reportImages.length) carryOver.reportImages = reportImages;
        if (familyMembers.length) carryOver.familyMembers = familyMembers;
        if (hmDrugs.size) carryOver.hmSelectedDrugs = Array.from(hmDrugs);
        if (watchPatient) carryOver.watched = true;
        if (Object.keys(carryOver).length) {
          void patientsApi.update(pid, carryOver).catch(() => {});
        }
      }

      // ⚕️ ONE request, built once and sent again AS IT IS while its answer is
      // lost (`lib/sendAgain.ts`): the server answers the very same
      // prescription with the one on record (server/src/prescriptions/
      // repeat.ts), so a re-send never files the visit twice — the "not saved"
      // said of a stored one did, once the doctor changed a word and pressed
      // again. A re-send built afresh, with anything in it changed, would be a
      // second prescription.
      const sent: Parameters<typeof prescriptionsApi.create>[0] = {
        patientId: pid,
        chiefComplaints, previousComplaints, history, investigation, drugHistory, onExamination,
        note, plan, provisionalDiagnosis, associatedIllness, finalDiagnosis,
        // Only the notes of the diagnoses this visit lists (07/12/2026).
        finalDiagnosisNotes: notesToSave(finalDiagnosis, finalDiagnosisNotes),
        advice, adviceTest,
        followUpNum: followUpNum || undefined,
        followUpUnit: followUpUnit || undefined,
        followUpMandatory,
        // Tapering lines carry an empty drug (they belong to the line above) —
        // fill the name back in so each saved item is self-contained.
        items: (() => {
          let lastDrug = "";
          return rxItems.map((r, i) => {
            // Notes are free text — they don't carry a drug name forward, and a
            // >>> line after one has no medicine to take a name from (refused
            // above; never filled with the medicine before the note).
            if (r.isNote) { lastDrug = ""; return { ...r, order: i }; }
            if (r.drug.trim()) lastDrug = r.drug.trim();
            return { ...r, drug: r.drug.trim() || lastDrug, order: i };
          });
        })(),
      };
      const created = await sendUntilAnswered(() => prescriptionsApi.create(sent), () => { answerLost = true; });
      notify("ok", "Prescription saved!", 3000);
      ok = true;
      // The server answered with the prescription already on record (the same
      // one sent again — server/src/prescriptions/repeat.ts). Its audit lines
      // are written once per print: a repeat of what this editor knows it
      // printed — the print mark and what was sent, which ride the draft and
      // the device mirror — writes none (review of dfdd1c4: a mark kept in one
      // device's memory wrote them again after a reload, and on a second
      // device); a repeat answering a save whose answer was lost writes them,
      // nothing having been written then — also for a corrected re-print of a
      // visit printed before (review of 409be0b).
      const repeat = (created as { repeat?: boolean } | undefined)?.repeat === true;
      const audit = !repeat || !(rxCompletedRef.current === pid && printedSigRef.current === sentSig);

      // "Save & print" = complete: clear the patient's incomplete draft and flag
      // their OPD entry Complete (don't let the auto-save re-mark it incomplete).
      // ⚕️ FIRST, before anything that could throw: a visit on the record left
      // "Incomplete", with itself as its draft, is resumed and filed a second
      // time (review, 18/10/2026 — it ran last, and a throw in the history merge
      // skipped it).
      if (pid) {
        rxCompletedRef.current = pid;
        setRxCompletedPid(pid); // carried to mirror devices — see mirrorSnapshot
        printedSigRef.current = sentSig;
        setRxPrintedSig(sentSig);
        printedOnRef.current = todayISO();
        changedSincePrintRef.current = null;
        rxFlaggedRef.current = null;
        // The practice's own parked visit is on the record now: a supervising
        // practice keeps it in a place of its own, the owner's on the patient.
        if (supervisedRef.current) void patientsApi.setSupervisedDraft(pid, null).catch(() => {});
        else void patientsApi.update(pid, { incompleteRx: null }).catch(() => {});
        void opdApi.setRxStatus({
          patientId: pid, rxStatus: "complete",
          name: ptName.trim() || undefined, phone: ptPhone || undefined,
          age: wholeAge(ptAge), gender: ptGender || undefined,
        }).then(() => queryClient.invalidateQueries({ queryKey: ["opd"] })).catch(() => {});
      }

      // Measurement for "Your usual": what share of ℞ lines the suggestions
      // actually saved the doctor from typing. There is no proxy for this
      // number — it is the whole point of the feature — and it cannot be
      // recovered later, because `fromHabit` is stripped before the
      // prescription is stored (a record says what was prescribed, never how it
      // was typed). One activity line per prescription carries both halves, so
      // the ratio is a sum over the feed.
      //
      // Fire-and-forget and silent: a failed measurement must never disturb a
      // save that has already succeeded, and must never be visible to the
      // doctor mid-consultation.
      const rxLines = rxItems.filter((r) => !r.isNote);
      const fromHabit = rxLines.filter((r) => r.fromHabit).length;
      if (fromHabit > 0 && audit) {
        void activityApi
          .log({
            section: "Prescribing habits",
            detail: `${fromHabit} of ${rxLines.length} ℞ line${rxLines.length === 1 ? "" : "s"} inserted from "Your usual"`,
            action: "saved",
            patientId: pid ?? undefined,
          })
          .catch(() => {});
      }
      // ⚕️ The prescribing warnings this visit raised, written to the activity
      // feed so they OUTLIVE the screen (physician's decision, 2026-08-23).
      // The advisory itself is derived and vanishes with the editor; this line
      // is the permanent record that the doctor was warned, and it is written
      // whether or not they pressed "Ignore warning" — a dismissal hides the
      // bubble, never the fact that the warning was raised.
      //
      // The message is logged VERBATIM. It is the physician's own rule text
      // (data/rxAlerts.ts); rewording it here would put a sentence no one
      // approved into the patient's permanent record.
      //
      // Same shape as the habit line above: fire-and-forget, wrapped, silent.
      // The matcher is written never to throw, but a save that has already
      // succeeded must not be disturbed by an audit line that failed.
      if (audit) try {
        const alerts = checkRxAlerts(
          buildRxAlertInput({ rxItems, leftFields, drugHistory, visitDate: isoToDdmmyyyy(ptDate) }),
        ).alerts;
        for (const a of alerts) {
          void activityApi
            .log({
              section: "Prescribing alert", detail: a.message, action: "saved",
              // Name the patient. An audit line that says a contraindication was
              // raised is worth little if the record cannot say for whom.
              patientId: pid ?? undefined, patientName: ptName.trim() || undefined,
            })
            .catch(() => {});
        }
      } catch { /* an audit line is never worth a failed save */ }

      // Merge this visit's investigation findings into the patient's permanent
      // investigation history (records-page summary).
      if (pid) {
        // The new visit is on the record: Previous diagnosis / Previous complaints
        // / Health monitoring read it through these keys, and would otherwise
        // show the history without it until the cache went stale.
        void queryClient.invalidateQueries({ queryKey: ["prescriptions", pid] });
        // Each with what it writes, so a failure says WHICH history it was.
        const patientWrites: { what: string; done: Promise<unknown> }[] = [];
        // ⚕️ Both histories are merged in memory and PATCHed WHOLE, so only once
        // this patient's stored history is actually in hand (`recordHydratedRef`).
        // Merging into the blank stand-in — a reload whose patient fetch is slow
        // or failed — would replace years of history with this one visit. When
        // it is not in hand the history is left as stored: this visit's findings
        // are not lost, they are on the Prescription row just created.
        const historyInHand = recordHydratedRef.current === pid;
        const parsed = parseInvestigationEntries(investigation);
        if (parsed.length && historyInHand) {
          const merged = mergeFindings(investigationSummary, parsed);
          setInvestigationSummary(merged);
          patientWrites.push({ what: "investigation history", done: patientsApi.update(pid, { investigationSummary: merged }) });
        }
        // On-examination: this visit's findings are APPENDED by the server to the
        // patient's shared history, with the author stamped there (physician's
        // sheets 28/10 + 31/10/2026: every doctor of the patient sees it — a
        // supervising doctor's findings too, which a whole-list PATCH refused).
        // Nothing is merged here, so it needs no stored list in hand; the
        // answer is the history as stored, taken only while this patient is
        // still the one loaded.
        const oeAdds = oeEntriesForDate(onExamination, isoToDdmmyyyy(ptDate));
        if (oeAdds.length) {
          const forPid = pid;
          patientWrites.push({
            what: "examination history",
            done: patientsApi.appendOnExamination(pid, oeAdds).then((r) => {
              if (patientIdRef.current === forPid && Array.isArray(r?.onExaminationSummary)) {
                setOnExaminationSummary(r.onExaminationSummary as OeFinding[]);
              }
            }),
          });
        }
        if (parsed.length && !historyInHand) {
          console.warn("[patient] record not loaded — this visit's findings were saved on the prescription, the history summary was left as stored");
        }
        // Persist the (date-stamped) drug history so it carries across visits;
        // the Current/Distant-past split is derived from the date on load.
        //
        // ⚕️ ONLY once this patient's own list is actually in hand. A save fired
        // inside the window before the patient fetch lands would otherwise write
        // the blank the editor starts with straight over their recorded
        // medications — and the ℞ mirror now fills that blank with today's
        // medicines, which is exactly what makes the loss look like real data.
        if (drugHistoryHydratedRef.current === pid) {
          drugHistoryBaselineRef.current = drugHistory;
          const list = drugHistory;
          const write = () => patientsApi.update(pid as string, {
            drugHistory: dhWithdrawnRef.current.reduce((l, w) => (w.pid === pid && w.seq > dhSince ? withoutBlock(l, w.entries) : l), list),
          });
          const done = dhWritesRef.current.then(write, write);
          dhWritesRef.current = done.catch(() => {});
          patientWrites.push({ what: "drug history", done });
        }
        // The patient record (drug history for Health monitoring) is re-read once
        // the writes above have landed, not before — a refetch racing them would
        // bring back the old record. A write that failed is SAID: the prescription
        // itself is saved, but the doctor must not believe the history is too.
        // In a box: after Save & print the print sheet covers the line under the
        // buttons, so a line there was said to nobody.
        const donePid = pid;
        void Promise.allSettled(patientWrites.map((w) => w.done))
          .then((results) => {
            const failed = patientWrites.filter((_, i) => results[i].status === "rejected");
            if (failed.length) {
              console.error("[patient] history update failed after save:", results.filter((r) => r.status === "rejected"));
              tell(historyNotUpdated(failed.map((w) => w.what)));
            }
            return queryClient.invalidateQueries({ queryKey: ["patient", donePid] });
          })
          .catch(() => {});
      }
    } catch (e) {
      if (ok) {
        // ⚕️ The prescription IS on the record; what threw came after it — the
        // history merge. Never "not saved" of a saved visit: the doctor would
        // press again, and the server stores a second prescription.
        console.error("[patient] after the prescription was saved:", e);
        tell(historyNotUpdated(null));
      } else {
        // ⚕️ The visit did not come back saved: a box the doctor has to read,
        // never a line that goes after three seconds (Save & print closes its
        // sheet) — and "may not have been saved" where an answer was lost.
        console.error("[rx] the prescription was not saved:", e);
        tell(rxNotSaved(e, answerLost));
      }
    }
    // The visit is on the record — the next one asks about its warnings afresh.
    if (ok) setIgnoredAlerts(new Set());
    return ok;
  };

  // ⚕️ "the drug history in state belongs to THIS patient and came from stored
  // data" — not from the blank slate `resetEditor` leaves behind. The ℞ → Drug
  // history mirror below refuses to run until this matches, because merging
  // today's medicines into a not-yet-hydrated (empty) list would show the doctor
  // a patient with no drug history and hand that emptiness to whatever saves next.
  const drugHistoryHydratedRef = useRef<string | null>(null);
  // Bumped by every `loadPatient`, so re-opening the SAME patient re-runs the
  // hydration below (see loadPatient).
  const [patientLoadNonce, setPatientLoadNonce] = useState(0);
  // ⚕️ Whether the loaded patient's RECORD (above) is in hand — said, not
  // guessed: the sidebar's Disease / Surgical history draws "Loading…" or a
  // LoadError with Try again from it, and never an empty list for a record
  // that did not arrive (02/11/2026). `recordRetry` asks again.
  const [recordLoad, setRecordLoad] = useState<{ pid: string | null; status: "loading" | "ready" | "error" }>({ pid: null, status: "loading" });
  const [recordRetry, setRecordRetry] = useState(0);
  const retryRecord = useCallback(() => setRecordRetry((n) => n + 1), []);

  // Load the patient's saved image galleries whenever a patient is opened — also
  // the one already loaded, via the nonce (and clear them for a fresh, unsaved one).
  useEffect(() => {
    const clearRecord = () => {
      setRxImages([]); rxGateRef.current.reset(null); setReportImages([]);
      imageThumbsRef.current = {}; setImageThumbs({});
      setHmDrugs(new Set()); setFamilyMembers([]); setInvestigationSummary([]); setOnExaminationSummary([]);
      familyRemovedRef.current = { pid: currentPatientId, keys: new Set() };
    };
    if (!currentPatientId) {
      drugHistoryHydratedRef.current = null;
      drugHistoryBaselineRef.current = null;
      recordHydratedRef.current = null;
      clearRecord();
      return;
    }
    // ⚕️ A DIFFERENT patient (or a re-open, which un-hydrates in loadPatient):
    // drop the previous record's collections NOW, not when the fetch lands — or
    // if it never lands. Until then they would show, and be written back as,
    // this patient's. (A patient `savePrescription` just created is already
    // hydrated with what the editor carried over, and is left alone.)
    if (recordHydratedRef.current !== currentPatientId) {
      recordHydratedRef.current = null;
      clearRecord();
      setRecordLoad({ pid: currentPatientId, status: "loading" });
    } else {
      setRecordLoad({ pid: currentPatientId, status: "ready" });
    }
    const pid = currentPatientId;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // A flaky network gets two quiet retries before giving up (calm UX) — and
    // giving up leaves the writers above refusing, never guessing.
    const RETRY_MS = [1000, 3000];
    const attempt = (n: number) => patientsApi
      .get(pid)
      .then((p) => {
        if (!cancelled) {
          setRxImages(p.prescriptionImages ?? []);
          rxGateRef.current.reset(p.lastRxImageKey ?? null);
          setReportImages(p.reportImages ?? []);
          const thumbs = safeThumbMap(p.imageThumbs);
          imageThumbsRef.current = thumbs;
          setImageThumbs(thumbs);
          setHmDrugs(new Set(p.hmSelectedDrugs ?? []));
          setFamilyMembers((p.familyMembers as FamilyMember[]) ?? []);
          setInvestigationSummary((p.investigationSummary as InvFinding[]) ?? []);
          setOnExaminationSummary((p.onExaminationSummary as OeFinding[]) ?? []);
          // ⚕️ Merge, never overwrite: anything already live in the editor —
          // restored from a draft by `applyEditorSnapshot`, or just typed
          // through "+ Add medicine" — is not yet in `p.drugHistory` while
          // this fetch is in flight, and nothing else ever reconstructs it
          // (unlike an ℞-mirrored entry, which the mirror effect re-derives
          // from `rxItems` on its own). The record's own order comes first;
          // whatever the live list carries beyond it is appended, never
          // dropped. The functional updater reads state at the moment this
          // resolves — not a value closed over when the fetch was issued —
          // so it is correct whether the extra line arrived before or after.
          // ⚕️ In BLOCKS, a medicine with its tapers (`mergeWithRecord`): line
          // by line, a live taper that read like one on the record was dropped
          // as the record's, and left its medicine without it (independent
          // review, 18/10/2026).
          const fromRecord = (p.drugHistory as string[]) ?? [];
          setDrugHistory((liveNow) => mergeWithRecord(fromRecord, liveNow));
          drugHistoryBaselineRef.current = fromRecord;
          drugHistoryHydratedRef.current = pid;
          recordHydratedRef.current = pid;
          setRecordLoad({ pid, status: "ready" });
        }
      })
      .catch((e) => {
        if (cancelled) return;
        if (n < RETRY_MS.length) retry = setTimeout(() => attempt(n + 1), RETRY_MS[n]);
        else {
          console.error("[patient] record did not load — its history and galleries stay read-only:", e);
          // A record already in hand (a re-read that failed) stays usable.
          if (recordHydratedRef.current !== pid) setRecordLoad({ pid, status: "error" });
        }
      });
    void attempt(0);
    return () => { cancelled = true; if (retry) clearTimeout(retry); };
  }, [currentPatientId, patientLoadNonce, recordRetry]);
  const recordStatus: "none" | "loading" | "ready" | "error" =
    !currentPatientId ? "none" : recordLoad.pid === currentPatientId ? recordLoad.status : "loading";

  // ⚕️ A gallery ADDITION for a patient whose record is not hydrated here. The
  // local list is then a blank stand-in, so the new images are laid onto the
  // STORED list, re-read now: an image gets filed, a gallery never overwritten.
  const addToStoredGallery = useCallback(async (
    pid: string, gallery: "rx" | "report", urls: string[], addedThumbs: ThumbMap | null, lastRxImageKey?: string | null,
  ): Promise<void> => {
    const p = await patientsApi.get(pid);
    const stored = (gallery === "rx" ? p.prescriptionImages : p.reportImages) ?? [];
    const kept = stored.filter((u) => !urls.includes(u));
    const next = gallery === "rx" ? [...urls, ...kept] : [...kept, ...urls];
    const thumbs = addedThumbs ? mergeThumbs(p.imageThumbs, addedThumbs) : null;
    await patientsApi.update(pid, {
      ...(gallery === "rx" ? { prescriptionImages: next } : { reportImages: next }),
      ...(lastRxImageKey ? { lastRxImageKey } : {}),
      ...(thumbs ? { imageThumbs: thumbs } : {}),
    });
  }, []);

  // Update a gallery and persist it to the loaded patient. If no patient is
  // saved yet it's a no-op on the server — the array is included when the
  // patient is created in savePrescription.
  //
  // `addedThumbs` is the small copy of each image being added, folded into the
  // patient's map and sent in the SAME PATCH as the array — one write, so the
  // gallery and its thumbnails cannot end up describing different sets. Omit it
  // for a remove or a reorder: those change the order, not the images, and the
  // map is keyed by URL rather than by position.
  //
  // Returns the write, so a caller can hold its Undo bar until it lands and say
  // so when it fails. Ignoring it is safe (no unhandled rejection).
  const saveGallery = useCallback((gallery: "rx" | "report", next: string[], addedThumbs?: ThumbMap): Promise<void> => {
    const pid = currentPatientId;
    const set = gallery === "rx" ? setRxImages : setReportImages;
    const what = gallery === "rx" ? "prescription gallery" : "report gallery";
    if (pid && recordHydratedRef.current !== pid) {
      // Not hydrated: the list on screen was empty, so everything in `next` is
      // an addition — file it onto the stored gallery, never replace that.
      set(next);
      return surfaced(addToStoredGallery(pid, gallery, next, addedThumbs ?? null), what);
    }
    set(next);
    const thumbs = addedThumbs ? putThumbs(addedThumbs) : null;
    if (!pid) return Promise.resolve();
    return surfaced(patientsApi.update(pid, {
      ...(gallery === "rx" ? { prescriptionImages: next } : { reportImages: next }),
      ...(thumbs ? { imageThumbs: thumbs } : {}),
    }).then(() => undefined), what);
  }, [currentPatientId, putThumbs, addToStoredGallery]);
  const saveRxImages = useCallback((next: string[], addedThumbs?: ThumbMap) => saveGallery("rx", next, addedThumbs), [saveGallery]);
  // ── "Save & print" gallery snapshot ────────────────────────────────────
  // Claim this sheet for the patient's gallery. False means the gallery already
  // holds it, so there is nothing to capture: the doctor re-saved a visit they
  // changed nothing on (physician's decision, 2026-08-23). The claim is taken
  // HERE, before the capture, and the capture is slow — a second click landing
  // mid-capture therefore finds the key already taken instead of filing the
  // same paper twice. Whoever claims must then either file it or release it.
  const claimRxSnapshot = useCallback((key: string | null): boolean => rxGateRef.current.claim(key), []);
  // ⚕️ The capture or the upload failed. Hand the fingerprint back, or the next
  // identical save would be suppressed for a sheet that never reached the
  // gallery — a printed document with no copy on file.
  const releaseRxSnapshot = useCallback(() => rxGateRef.current.release(), []);
  // File it: the image and the fingerprint of the sheet it pictures go in ONE
  // PATCH, so the two can never disagree. The id comes from the ref and the
  // insert is functional, because this runs after `savePrescription` may have
  // just created the patient.
  //
  // ⚕️ Newest FIRST (physician's decision, 2026-08-30): the sheet just printed
  // goes to the front of the gallery, so today's prescription is the one the
  // doctor sees without scrolling past years of visits. The URLs carry no date
  // (uploads are named by UUID), so the array order is the only record of
  // order — which is also why nothing here re-sorts what is already stored: a
  // gallery the doctor dragged into their own order stays in it.
  const saveRxSnapshot = useCallback((url: string, key: string | null, thumbUrl?: string) => {
    const pid = patientIdRef.current;
    rxGateRef.current.file(key);
    // The paper never reached the gallery: forget the fingerprint, so the next
    // identical Save & print files it rather than being suppressed.
    const unfile = () => { if (patientIdRef.current === pid) rxGateRef.current.reset(null); };
    if (pid && recordHydratedRef.current !== pid) {
      // Record not hydrated (see addToStoredGallery): add to the stored gallery.
      setRxImages((prev) => [url, ...prev]);
      void surfaced(addToStoredGallery(pid, "rx", [url], thumbUrl ? { [url]: thumbUrl } : null, key), "prescription snapshot")
        .catch(unfile);
      return;
    }
    const thumbs = thumbUrl ? putThumbs({ [url]: thumbUrl }) : null;
    setRxImages((prev) => {
      const next = [url, ...prev];
      if (pid) {
        void surfaced(patientsApi.update(pid, {
          prescriptionImages: next,
          ...(key ? { lastRxImageKey: key } : {}),
          ...(thumbs ? { imageThumbs: thumbs } : {}),
        }), "prescription snapshot").catch(unfile);
      }
      return next;
    });
  }, [putThumbs, addToStoredGallery]);
  // ⚕️ A finished upload batch joins its gallery HERE, not through
  // `saveRxImages`/`saveReportImages` with a list the caller read before the
  // upload began. An upload is slow: by the time it lands the doctor may have
  // removed an image (a stale list would bring it back), a Save & print may
  // have filed a snapshot (it would be dropped), or another patient may be open
  // (their editor would receive — and later PATCH — this patient's images). So
  // the batch is dropped unless `forPid` is still the loaded patient, and it is
  // added to whatever the gallery holds NOW. Returns false when dropped.
  //
  // Prescriptions go to the FRONT (newest first, as `saveRxSnapshot`); reports
  // append, as they always have.
  const appendGalleryImages = useCallback((
    gallery: "rx" | "report", forPid: string | null, urls: string[], addedThumbs?: ThumbMap,
  ): boolean => {
    if (patientIdRef.current !== forPid) return false;
    if (urls.length === 0) return true;
    const what = gallery === "rx" ? "prescription gallery" : "report gallery";
    if (forPid && recordHydratedRef.current !== forPid) {
      // Record not hydrated (see addToStoredGallery): add to the stored gallery.
      (gallery === "rx" ? setRxImages : setReportImages)((prev) => (gallery === "rx" ? [...urls, ...prev] : [...prev, ...urls]));
      void surfaced(addToStoredGallery(forPid, gallery, urls, addedThumbs ?? null), what);
      return true;
    }
    const thumbs = addedThumbs ? putThumbs(addedThumbs) : null;
    const set = gallery === "rx" ? setRxImages : setReportImages;
    set((prev) => {
      const next = gallery === "rx" ? [...urls, ...prev] : [...prev, ...urls];
      if (forPid) {
        void surfaced(patientsApi.update(forPid, {
          ...(gallery === "rx" ? { prescriptionImages: next } : { reportImages: next }),
          ...(thumbs ? { imageThumbs: thumbs } : {}),
        }), what);
      }
      return next;
    });
    return true;
  }, [putThumbs, addToStoredGallery]);
  const saveReportImages = useCallback((next: string[], addedThumbs?: ThumbMap) => saveGallery("report", next, addedThumbs), [saveGallery]);

  // Clear the whole prescription editor — every patient is different, so this is
  // called whenever a patient is switched/opened/created so one patient's
  // clinical assessment can never bleed into the next. Identity (currentPatientId,
  // ptInfo) is set by the caller right after.
  const resetEditor = useCallback(() => {
    editorEpochRef.current += 1; // see the mount-time draft hydration
    setEditorEpoch((n) => n + 1);
    setPtName(""); setPtAge(""); setPtGender(""); setPtAddress(""); setPtWeight("");
    setPtDate(todayISO()); setPtPhone(""); setPtHospitalId("");
    // ⚕️ The patient's record fields — the header PHOTO among them — go with the
    // rest (02/11/2026). Left as they were, "New Prescription" showed the last
    // patient's face over an empty header, and a new patient saved from it was
    // created with that photo (`pictureUrl: ptInfo.picture`) and the last
    // patient's watch flag. A caller that opens a patient sets both after this.
    setPtInfo(initialPtInfo);
    setWatchPatient(false);
    setChiefComplaints([]); setPreviousComplaints([]); setHistory([]); setInvestigation([]); setHiddenInvestigation([]); setHideDrugHistory(true); setHideOnExamination(false); setHideHistory(false);
    setDrugHistory([]); setOnExamination([]); setNote([]); setPlan([]); setProvisionalDiagnosis([]);
    setAssociatedIllness([]); setFinalDiagnosis([]); setFinalDiagnosisNotes([]);
    setRxItems([]); setAdvice([]); setAdviceTest([]); setRxAdviceOwned([]); setRxAdviceOff([]); setRxMirrorOwned(null);
    setRxPadHeld(null);
    setFollowUpNum(""); setFollowUpUnit("day"); setFollowUpMandatory(false); setFollowUpShift(0);
    setInvImages({}); setOeData(initialOeData);
    setIgnoredAlerts(new Set());
    drugHistoryHydratedRef.current = null; // blank list — nothing to mirror onto yet
    // The held values belonged to the editor just cleared (a patient switch while
    // an IPD detail is open): never hand them back into the next patient's.
    invBorrowRef.current = null;
    // ⚕️ A fresh visit is not printed, and holds nothing of the last one's print
    // (third review, 19/10/2026: what was sent, kept past "New Prescription" or
    // "+ New patient", rode the next patient's parked copy). Nor is it the
    // records' "+ Add" box of the last patient: left on, the next patient's
    // parked copy read the last one's findings, and their summary took its finding.
    rxCompletedRef.current = null;
    setRxCompletedPid(null);
    printedSigRef.current = null;
    setRxPrintedSig(null);
    printedOnRef.current = null;
    changedSincePrintRef.current = null;
    setInvSummaryMode(false);
    invSnapshotRef.current = [];
  }, []);

  // Apply a saved editor snapshot (header + clinical) — used to restore a
  // patient's in-progress, not-yet-printed prescription (incompleteRx).
  // `record`: the patient's saved drug history, when the caller has it.
  const applyEditorSnapshot = useCallback((d: Record<string, unknown>, record?: unknown) => {
    const str = (k: string, set: (v: string) => void) => { if (typeof d[k] === "string") set(d[k] as string); };
    let advancedFrom: string | null = null;
    const arr = (k: string, set: (v: string[]) => void) => { if (Array.isArray(d[k])) set(d[k] as string[]); };
    str("ptName", setPtName); str("ptAge", setPtAge); str("ptGender", setPtGender);
    str("ptAddress", setPtAddress); str("ptWeight", setPtWeight);
    // Restore the visit date but advance it to today if the draft is from a prior
    // calendar day. Keeps the prescription header and drug-history Current/Past
    // split both anchored to today across all callers (loadPatient + page-reload).
    str("ptDate", (v) => {
      const today = todayISO();
      setPtDate(v < today ? today : v);
      // ⚕️ The draft's ℞ lines were mirrored into its drug history at the OLD
      // date. They are the mirror's own, and today's now: told so, the mirror
      // re-stamps them to today. Left at yesterday's date they read as "the
      // previous visit" in Current medications — a visit never printed — and
      // pushed the real previous visit out to Distant past (review, 18/10/2026).
      advancedFrom = v < today ? v : null;
    });
    str("ptPhone", setPtPhone); str("ptHospitalId", setPtHospitalId);
    arr("chiefComplaints", setChiefComplaints); arr("previousComplaints", setPreviousComplaints);
    arr("history", setHistory); arr("investigation", setInvestigation);
    arr("hiddenInvestigation", setHiddenInvestigation);
    arr("drugHistory", setDrugHistory); arr("onExamination", setOnExamination);
    arr("note", setNote); arr("plan", setPlan); arr("provisionalDiagnosis", setProvisionalDiagnosis);
    arr("associatedIllness", setAssociatedIllness); arr("finalDiagnosis", setFinalDiagnosis);
    // A snapshot is the whole editor: one from before this list existed has no
    // notes, and must not leave the last editor's notes standing under it.
    setFinalDiagnosisNotes(Array.isArray(d.finalDiagnosisNotes) ? (d.finalDiagnosisNotes as string[]) : []);
    arr("advice", setAdvice); arr("adviceTest", setAdviceTest);
    arr("rxAdviceOwned", setRxAdviceOwned); arr("rxAdviceOff", setRxAdviceOff);
    if (Array.isArray(d.rxItems)) setRxItems(d.rxItems as RxItem[]);
    // ⚕️ With the items, the pad's lines that cannot be written (lib/rxPadHold.ts).
    // The pad draws them back only where they still fit these items.
    setRxPadHeld(heldFrom(d.rxPadHeld));
    // What the mirror owns, as the draft recorded it. A draft from before the
    // record existed, resumed on a LATER day: its ℞ lines at the old date are
    // taken as the mirror's, so they are re-stamped to today — left at
    // yesterday's date they read as "the previous visit" (review, 18/10/2026).
    let owned: string[] | null = Array.isArray(d.rxMirrorOwned) ? (d.rxMirrorOwned as string[])
      : advancedFrom && Array.isArray(d.rxItems) ? rxDrugHistoryEntries(d.rxItems as RxItem[], isoToDdmmyyyy(advancedFrom))
      : null;
    // ⚕️ Resumed on a later day: a line its earlier Save & print put on the
    // RECORD is the record's, not the mirror's to take back out. (Ownership is
    // kept through Save & print itself — print, correct, print again must leave
    // only the second print's lines; release review, 18/10/2026.)
    if (owned && advancedFrom && Array.isArray(record)) owned = withoutBlocksIn(owned, record as string[]);
    setRxMirrorOwned(owned);
    str("followUpNum", setFollowUpNum); str("followUpUnit", setFollowUpUnit);
    if (typeof d.followUpMandatory === "boolean") setFollowUpMandatory(d.followUpMandatory);
    if (typeof d.hideDrugHistory === "boolean") setHideDrugHistory(d.hideDrugHistory);
    if (typeof d.hideOnExamination === "boolean") setHideOnExamination(d.hideOnExamination);
    if (typeof d.hideHistory === "boolean") setHideHistory(d.hideHistory);
    if (d.invImages && typeof d.invImages === "object") setInvImages(d.invImages as Record<string, string>);
    if (d.oeData && typeof d.oeData === "object") setOeData(d.oeData as OeData);
  }, []);

  // Tracks the loaded patient's prescription lifecycle so the auto-save below
  // doesn't re-flag a just-completed visit as incomplete.
  const rxFlaggedRef = useRef<string | null>(null);   // patient already flagged incomplete in OPD
  const rxCompletedRef = useRef<string | null>(null); // patient whose Rx was just completed
  // The same, as state: it rides the device mirror so a RECEIVING device knows
  // the visit was completed on the publishing one (its own ref never saw it).
  const [rxCompletedPid, setRxCompletedPid] = useState<string | null>(null);
  // ⚕️ PRINTED MEANS: Save & print happened for this patient AND what the visit
  // says is still what was SENT then (19/10/2026; review). The mark alone, as a
  // one-way latch, was dropped by anything that moved the editor off the
  // printed visit for a moment — an admission's findings on loan, the records'
  // "+ Add" box, a letter typed and deleted — and the printed patient went back
  // to "Incomplete" for good. `rxPrintedSig` is what was sent (`visitSig` at the
  // press — a fingerprint, never the visit's text); state, to ride the draft and
  // the device mirror.
  const [rxPrintedSig, setRxPrintedSig] = useState<string | null>(null);
  const printedSigRef = useRef<string | null>(null);
  printedSigRef.current = rxPrintedSig;
  // The day of that print (ISO), riding with the mark: a parked copy carries
  // the mark only on that day, and a printed visit kept across midnight by a
  // reload is that day's visit once it is changed (review of 409be0b: the
  // visit's own date was read for it, and a back-dated visit lost its mark).
  const printedOnRef = useRef<string | null>(null);
  const visitSigRef = useRef("");
  // A change after the print may be PARKED — parked here, its parked copy
  // opened, or the changed visit arrived from another device that parked it —
  // so putting it back takes the parked copy back (third review: undone after
  // a switch and return, or on another device, it stayed parked).
  const changedSincePrintRef = useRef<string | null>(null);
  // A printed visit just restored by a reload: if it differs from what was
  // sent, its change was parked before the reload (checked once, below).
  const restoredPrintedRef = useRef<string | null>(null);
  const drugHistoryRef = useRef<StringList>([]);
  const ptNameRef = useRef("");
  const printedNow = (pid: string | null) =>
    !!pid && rxCompletedRef.current === pid && printedSigRef.current !== null && visitSigRef.current === printedSigRef.current;
  // Park the visit where its practice keeps it — the patient's own
  // `incompleteRx`, or a supervising practice's own place — unless it is
  // printed; a change after printing that has been undone takes the parked copy
  // back. Says which it did, for the OPD flag. It reads refs only, so it is made
  // once: the auto-save lists it, and must not start its wait again at every draw.
  const parkVisit = useCallback((pid: string, snapshot: Record<string, unknown>, supervised: boolean, hasRx: boolean): "parked" | "unparked" | null => {
    if (printedNow(pid)) {
      if (changedSincePrintRef.current !== pid) return null;
      changedSincePrintRef.current = null;
      if (supervised) void patientsApi.setSupervisedDraft(pid, null).catch(() => {});
      else void patientsApi.update(pid, { incompleteRx: null }).catch(() => {});
      return "unparked";
    }
    if (!hasRx) return null;
    if (rxCompletedRef.current === pid) {
      if (printedOnRef.current === todayISO()) changedSincePrintRef.current = pid;
      else {
        // Printed on an earlier day and changed today: today's visit, unprinted.
        rxCompletedRef.current = null;
        setRxCompletedPid(null);
        printedSigRef.current = null;
        setRxPrintedSig(null);
        printedOnRef.current = null;
        changedSincePrintRef.current = null;
      }
    }
    if (supervised) void patientsApi.setSupervisedDraft(pid, snapshot).catch(() => {});
    else void patientsApi.update(pid, { incompleteRx: snapshot }).catch(() => {});
    return "parked";
  }, []);
  // True while the loaded patient belongs to ANOTHER practice (opened as their
  // supervising doctor). A supervisor's edits must NEVER be written into the
  // owner's shared Patient.incompleteRx / OPD flag — only into the supervisor's
  // own per-user server draft.
  const supervisedRef = useRef<boolean>(false);
  // Latest editor snapshot pending debounced save, so a patient/workstation
  // switch can flush it synchronously before the editor is reset (otherwise the
  // last <1200 ms of edits are silently discarded).
  const pendingDraftRef = useRef<{ snapshot: Record<string, unknown>; pid: string | null; supervised: boolean; hasRx: boolean } | null>(null);

  // Load a saved patient into the editor (header + settings form), starting from
  // a clean clinical slate. If the patient has an in-progress (not printed)
  // prescription saved, restore it. Galleries / health-monitoring / family tree
  // are hydrated by the currentPatientId effect below.
  // Synchronously persist the pending editor snapshot for the OUTGOING patient
  // before we reset the editor for a new one, so the last <1200 ms of edits are
  // not lost. Never writes the owner's incompleteRx for a supervised patient:
  // a supervising practice parks it in a place of its own (19/10/2026).
  const flushEditorDraft = useCallback(() => {
    if (!draftReadyRef.current) return;
    const p = pendingDraftRef.current;
    if (!p) return;
    void prescriptionDraftApi.save(p.snapshot).catch(() => {});
    if (!p.pid) return;
    const done = parkVisit(p.pid, p.snapshot, p.supervised, p.hasRx);
    if (p.supervised) return; // never the owner's OPD queue
    // A printed visit changed (or put back) inside the auto-save's wait: OPD is
    // told, as the auto-save would have told it.
    if (done === "unparked") void opdApi.setRxStatus({ patientId: p.pid, rxStatus: "complete", ...opdWho(p.snapshot) }).catch(() => {});
    if (done === "parked" && rxCompletedRef.current === p.pid) void opdApi.setRxStatus({ patientId: p.pid, rxStatus: "incomplete", ...opdWho(p.snapshot) }).catch(() => {});
  }, [parkVisit]);

  // ⚕️ The doctor typed into the gate's mobile box (09/12/2026). A page load
  // that is not a fresh sign-in asks for the stored draft, and the box is there
  // before it arrives: applied late, the draft erased the number typed (its own
  // empty mobile) or put its patient in its place — a patient nobody asked for.
  // What was typed is the newer: the editor has moved on, as when a patient is
  // opened (G6) or another device's state arrives (G6b), and the late draft is
  // dropped by the hydration's `stale()`. The ref only — nothing is redrawn.
  const noteGateTyping = useCallback(() => { editorEpochRef.current += 1; }, []);

  // An IPD detail view borrows `investigation` / `invImages` for the length of
  // its mount. Begin: persist the OPD patient's pending edits (the debounced
  // save is about to stand down) and hold their values. End: put them back.
  const beginInvBorrow = useCallback(() => {
    if (invBorrowRef.current) return;
    flushEditorDraft();
    invBorrowRef.current = { inv: investigation, img: invImages };
  }, [investigation, invImages, flushEditorDraft]);
  const endInvBorrow = useCallback(() => {
    const held = invBorrowRef.current;
    if (!held) return; // ended by resetEditor — nothing of this editor to restore
    invBorrowRef.current = null;
    setInvestigation(held.inv);
    setInvImages(held.img);
  }, []);

  const loadPatient = useCallback((p: Patient) => {
    flushEditorDraft();       // persist the outgoing patient's last edits first
    resetEditor();
    setPtName(p.name);
    setPtAge(displayAge(p));
    setPtGender(p.sex || "");
    setPtPhone(p.mobile || "");
    setPtAddress(p.fullAddress || "");
    setPtHospitalId(p.hospitalId || "");
    setPtInfo(patientToPtInfo(p));
    setWatchPatient(p.watched);
    setCurrentPatientId(p.id);
    rxCompletedRef.current = null;
    setRxCompletedPid(null);
    printedSigRef.current = null;
    setRxPrintedSig(null);
    printedOnRef.current = null;
    changedSincePrintRef.current = null;
    // Their record collections are fetched afresh (also on a re-open), and
    // nothing may be written over them as a whole until that lands.
    recordHydratedRef.current = null;
    // A patient from ANOTHER practice (opened as their supervising doctor) gets
    // a FRESH prescription — never the owner's in-progress draft. The owner's
    // saved prescriptions stay hidden too (those queries scope to the owner).
    // Effective doctor = chosen workstation, else the signed-in user themselves
    // (covers loads that happen before a workstation is selected).
    const effectiveDoctor = activeWsRef.current ?? authIdRef.current;
    const supervised = !!p.doctorId && !!effectiveDoctor && p.doctorId !== effectiveDoctor;
    supervisedRef.current = supervised; // gate the auto-save's incompleteRx/OPD writes
    // ⚕️ Re-opening the patient ALREADY loaded (e.g. after Save & print, which
    // keeps them loaded): `setCurrentPatientId` above is then a no-op, so the
    // [currentPatientId] effect that hydrates their drug history would not re-run
    // — while resetEditor has just blanked it. The list read "0 current · 0 past",
    // drug-drug alerts lost the current medications, the ℞ mirror stayed frozen
    // and the next Save stored an empty drug history. Every load now bumps
    // `patientLoadNonce`, so that effect re-fetches and re-hydrates exactly as it
    // does for a different patient.
    setPatientLoadNonce((n) => n + 1);
    // The pad the ℞ mirror last saw was the visit just closed. Forget it, or an
    // empty new pad would withdraw the entries that visit put on the record.
    // (`patientIdRef` still holds the previous id here.)
    // (resetEditor has set `rxMirrorOwned` to "not known" for the same reason.)
    // Unknown until hydrated (the effect sets it WITH the list); a baseline set
    // ahead of the list would make the blank editor read as a changed history.
    drugHistoryBaselineRef.current = null;
    const inc = p.incompleteRx;
    // ⚕️ `incompleteRx` is the parked visit of the practice that READ the patient
    // (19/10/2026): the owner's practice gets the patient's own; a supervising
    // practice gets its own (never the owner's — the server gives it no other).
    // And for a supervising practice it is opened only when it says it was
    // written in this practice: an owner's draft carries the owner's.
    const parked = !!inc && typeof inc === "object" && Object.keys(inc).length > 0 &&
      (!supervised || (inc as Record<string, unknown>).workstationId === effectiveDoctor);
    if (parked) {
      applyEditorSnapshot(inc as Record<string, unknown>, p.drugHistory); // advances ptDate if draft is stale
      // ⚕️ A change made after this visit was printed, parked: it carries the
      // print's mark and what was sent, so that putting the change back takes
      // the parked copy back (third review: undone after a switch and return,
      // it stayed parked and "Incomplete").
      // Only on the day of the PRINT: opened on a later day it is that day's
      // visit, and nothing has been printed for it (reviews of dfdd1c4 and
      // 409be0b) — as a draft resumed on a later day is a new visit.
      const incRec = inc as Record<string, unknown>;
      if (incRec.rxCompletedPid === p.id && typeof incRec.rxPrintedSig === "string" && incRec.rxPrintedOn === todayISO()) {
        rxCompletedRef.current = p.id;
        setRxCompletedPid(p.id);
        printedSigRef.current = incRec.rxPrintedSig;
        setRxPrintedSig(incRec.rxPrintedSig);
        printedOnRef.current = incRec.rxPrintedOn;
        changedSincePrintRef.current = p.id;
      }
      // The parked draft carries this patient's own drug history, so it is a valid
      // base to mirror onto while the background patient fetch is still in flight.
      drugHistoryHydratedRef.current = p.id;
      drugHistoryBaselineRef.current = (p.drugHistory as string[]) ?? [];
      rxFlaggedRef.current = supervised ? null : p.id; // already saved as incomplete
    } else {
      rxFlaggedRef.current = null;
    }
  }, [resetEditor, applyEditorSnapshot, flushEditorDraft]);

  // Convenience: load by id (fetches first). Returns the patient, or null.
  // ⚕️ The answer is taken only while it is still the LAST patient asked for and
  // the editor has not been reset meanwhile (02/11/2026). A slow fetch for A that
  // landed after B was opened, or after "New Prescription", put A — name, record
  // and photo — back on the screen the doctor had moved on from.
  const loadPatientById = useCallback(async (id: string): Promise<Patient | null> => {
    const seq = ++loadSeqRef.current;
    const epoch = editorEpochRef.current;
    try {
      const p = await patientsApi.get(id);
      if (loadSeqRef.current !== seq || editorEpochRef.current !== epoch) return null;
      loadPatient(p);
      return p;
    } catch {
      return null;
    }
  }, [loadPatient]);

  // ── Active workstation (the practice the user is currently working in) ──
  // `null` until chosen. Switching scopes every API request to that doctor
  // (via the X-Workstation header) and starts a clean editor for that practice.
  const [activeWorkstation, setActiveWorkstationState] = useState<Workstation | null>(null);
  const [showWorkstations, setShowWorkstations] = useState(false);
  const activeWsRef = useRef<string | null>(null);
  const selectWorkstation = useCallback((ws: Workstation) => {
    const prev = activeWsRef.current;
    if (prev === ws.doctorId) { setShowWorkstations(false); return; }
    const isFirstSelect = prev === null; // page-load auto-select vs an actual switch
    // Persist the current practice's pending edits before the header switches.
    if (!isFirstSelect) flushEditorDraft();
    activeWsRef.current = ws.doctorId;
    setActiveWorkstationId(ws.doctorId);     // module-level → goes out as a header
    // The chamber goes with the practice, in the same step: the last practice's
    // chamber sent with this one is a 404 (multi-chamber, 01/11/2026).
    setChamber(savedChamber(authIdRef.current ?? undefined, ws.doctorId));
    setActiveWorkstationState(ws);
    setShowWorkstations(false);
    // Only wipe the editor when CHANGING practice — not on the first auto-select,
    // so a reloaded draft (own workspace) isn't lost.
    if (!isFirstSelect) {
      resetEditor();
      setCurrentPatientId(null);
    }
    // A reloaded draft written in THIS practice, held until it was picked.
    const parked = parkedDraftRef.current;
    parkedDraftRef.current = null;
    if (isFirstSelect && parked && parked.ws === ws.doctorId) parked.resume();
    void queryClient.invalidateQueries();    // (re)fetch all data under this doctor
  }, [resetEditor, queryClient, flushEditorDraft]);
  const activeWorkstationId = activeWorkstation?.doctorId ?? null;

  // Permission check for the active workstation. Owner (or before a workstation
  // is chosen) → full access. Assistant → only the granted keys (+ always-on).
  const can = useCallback((key: string): boolean => {
    if (!activeWorkstation || activeWorkstation.role === "owner") return true;
    return activeWorkstation.permissions.includes(key) || ALWAYS_ALLOWED.includes(key);
  }, [activeWorkstation]);
  // Is a section (identified by its display label) editable? Labels that aren't
  // gated sections are always editable.
  const canEditLabel = useCallback((label: string): boolean => {
    const key = PERM_KEY_OF_LABEL.get(label);
    return key ? can(key) : true;
  }, [can]);
  // True only while acting as an assistant in someone else's workstation.
  const isAssistantMode = !!activeWorkstation && activeWorkstation.role === "assistant";

  // Persist family members whenever the list changes (add or remove).
  //
  // ⚕️ The server also writes this list: linking a new relative (patients
  // service `linkNew`) appends to the stored tree. So the tree is never PATCHed
  // from the local copy alone — the stored one is re-read and merged: every
  // stored entry is kept unless the doctor deliberately removed it here
  // (tracked by identity, `familyKey`), so a relative linked meanwhile survives.
  // Returns the write (see saveGallery).
  const saveFamilyMembers = useCallback((next: FamilyMember[]): Promise<void> => {
    const pid = currentPatientId;
    if (familyRemovedRef.current.pid !== pid) familyRemovedRef.current = { pid, keys: new Set() };
    const removed = familyRemovedRef.current.keys;
    const count = (list: FamilyMember[]) => {
      const c = new Map<string, number>();
      for (const m of list) { const k = familyKey(m); c.set(k, (c.get(k) ?? 0) + 1); }
      return c;
    };
    const have = count(next);
    // Copies taken off in THIS change (a duplicate counts once per copy).
    const takenOff = count(familyMembers);
    for (const [k, n] of takenOff) {
      const left = n - (have.get(k) ?? 0);
      if (left > 0) { takenOff.set(k, left); removed.add(k); } else takenOff.delete(k);
    }
    for (const k of have.keys()) removed.delete(k); // re-added
    setFamilyMembers(next);
    if (!pid) return Promise.resolve();
    const write = patientsApi.get(pid).then(async (p) => {
      const stored = Array.isArray(p.familyMembers) ? (p.familyMembers as FamilyMember[]) : [];
      const merged = [...next];
      for (const m of stored) {
        const k = familyKey(m);
        const n = have.get(k) ?? 0;
        if (n > 0) { have.set(k, n - 1); continue; }   // already in the local list
        const off = takenOff.get(k) ?? 0;
        if (off > 0) { takenOff.set(k, off - 1); continue; } // taken off just now
        if (removed.has(k) && !takenOff.has(k)) continue;    // taken off earlier
        merged.push(m);                                  // linked elsewhere — keep
      }
      await patientsApi.update(pid, { familyMembers: merged });
      if (patientIdRef.current === pid && merged.length !== next.length) setFamilyMembers(merged);
    });
    return surfaced(write, "family tree");
  }, [currentPatientId, familyMembers]);

  // Persist the patient's investigation history (records-page summary + Add).
  // The list is written WHOLE, so only over this patient's hydrated record
  // (`recordHydratedRef`); refused otherwise. Returns the write (see saveGallery).
  const saveInvestigationSummary = useCallback((next: InvFinding[]): Promise<void> => {
    const pid = currentPatientId;
    if (pid && recordHydratedRef.current !== pid) {
      return surfaced(Promise.reject(new Error("this patient's record has not loaded yet")), "investigation history");
    }
    setInvestigationSummary(next);
    if (!pid) return Promise.resolve();
    return surfaced(patientsApi.update(pid, { investigationSummary: next }).then(() => undefined), "investigation history");
  }, [currentPatientId]);

  // (The records page's whole-list write of the on-examination history went
  // with its Edit, 31/10/2026: that history is appended by the server only —
  // `patientsApi.appendOnExamination`, in savePrescription.)

  // Persist the patient's date-stamped drug history (carries across visits).
  const saveDrugHistory = useCallback((next: string[]) => {
    setDrugHistory(next);
    if (currentPatientId) {
      drugHistoryBaselineRef.current = next;
      void surfaced(patientsApi.update(currentPatientId, { drugHistory: next }), "drug history");
    }
  }, [currentPatientId]);

  // ⚕️ Live mirror — every medicine on TODAY'S ℞ pad is written into Drug history
  // as it is typed, stamped with the visit date, so on the next visit it is "the
  // previous visit" — Current medications since the physician's sheet of
  // 18/10/2026 (item 2); today it is on the pad and listed in neither tab
  // (lib/drugHistorySplit.ts). Physician's decision, 2026-09-07 (live on every
  // change, not deferred to "Save & print").
  //
  // Until this existed the ℞ pad and Drug history were two lists that never
  // spoke: "Current medications" held only what the doctor re-typed into the
  // modal by hand, so a patient prescribed Napa today still read "0 current".
  //
  // Four properties are what make writing into a clinical list from a keystroke
  // safe. Do not drop one to simplify this:
  //  • it only ever withdraws entries THIS mirror added — `rxMirrorOwned` is the
  //    record of what it contributed last time — so a medication the doctor
  //    typed into the modal by hand can never be deleted by editing the ℞;
  //  • it echoes the pad verbatim and completes nothing (see rxDrugHistory.ts);
  //  • it is idempotent, so it settles instead of oscillating, and the
  //    `sameEntries` guard means an unchanged ℞ costs no render;
  //  • it never persists by itself. `Patient.drugHistory` keeps exactly the
  //    writers it already had — "Save & print" (savePrescription) and the
  //    modal's Done (saveDrugHistory) — while the debounced editor auto-save
  //    carries it inside `incompleteRx`, so a parked or reloaded visit keeps
  //    it. One writer per field, and no new race against the patient fetch.
  //
  // Known and intended: deleting an ℞-mirrored row inside the Drug-history modal
  // does not stick, because the medicine is still on today's prescription — the
  // ℞ pad owns its own lines. Remove it from the pad instead.
  useEffect(() => {
    // An unsaved patient has no stored history to lose. A saved one must have
    // had their own list hydrated first, or we would be mirroring onto a blank.
    if (currentPatientId && drugHistoryHydratedRef.current !== currentPatientId) return;
    const nextDerived = rxDrugHistoryEntries(rxItems, isoToDdmmyyyy(ptDate));
    // A pad belonging to a DIFFERENT patient says nothing about this one's list:
    // forget it rather than withdraw an entry from a stranger's record.
    // ⚕️ Withdraw only what the mirror INSERTED (`rxMirrorOwned`), and remember
    // only what it inserts (`mirrorClaims`): a line typed by hand that reads like
    // a ℞ line is never the mirror's to withdraw. Not known → as it always was.
    const known = rxMirrorOwned !== null;
    const prevDerived = rxMirrorOwned ?? [];
    const claims = mirrorClaims(drugHistory, prevDerived, nextDerived, known);
    const merged = syncRxDrugHistory(drugHistory, prevDerived, nextDerived);
    if (!sameEntries(merged, drugHistory)) setDrugHistory(merged);
    if (rxMirrorOwned === null || !sameEntries(claims, rxMirrorOwned)) setRxMirrorOwned(claims);
  }, [rxItems, ptDate, currentPatientId, drugHistory, rxMirrorOwned]);

  // ⚕️ "+ Add medicine" (Drug history, 2026-10-14). Before Save & print a plain
  // append to the editor's list — the background patient fetch above is what
  // protects it from being lost to a slow network response (it merges against
  // live state, never overwrites); after it, appended by the server (below).
  //
  // Takes one press's lines together (a medicine and its tapers) and says
  // whether it took them: when it did not, it has said why in a box, and the
  // "+ Add medicine" pad keeps what was typed.
  //
  // `toRecord` (Patient's Prescriptions & reports, physician's sheet 07/11/2026):
  // that screen's "+ Add" is an edit of the patient's RECORD, like its other
  // sections — the line goes to the record at once, before Save & print as well,
  // by the same server append and under the same queue as after it. The editor's
  // own list takes it too, so a Save & print that follows writes it once.
  const addDrugHistoryEntries = useCallback((entries: string[], opts?: { toRecord?: boolean }): boolean => {
    if (!entries.length) return true;
    const pid = patientIdRef.current;
    // Before Save & print the lines are part of the visit: parked with it,
    // written to the record by Save & print.
    if (!pid || (rxCompletedRef.current !== pid && !opts?.toRecord)) {
      setDrugHistory((prev) => [...prev, ...entries]);
      return true;
    }
    // ⚕️ After Save & print the visit is not parked again for them, and a line
    // kept only in the editor was gone with the next patient opened (third
    // review). So they go to the patient's record at once.
    if (supervisedRef.current) {
      tell({
        title: "The medicine was not added.",
        body: rxCompletedRef.current === pid
          ? "This visit is already printed, and as this patient's supervising doctor you cannot add to the drug history on the patient's own record — a line added now would be kept nowhere. Write it before Save & print: the prescription keeps it."
          : "As this patient's supervising doctor you cannot add to the drug history on the patient's own record. Write it on this visit's prescription: it keeps it.",
        tone: "info",
      });
      return false;
    }
    setDrugHistory((prev) => [...prev, ...entries]);
    // ⚕️ APPENDED BY THE SERVER to whatever the record holds — never a list
    // built here. The editor's list follows the ℞ pad (an unprinted change went
    // to the record with it: review of dfdd1c4), and any copy kept here is one
    // device's, behind the record: written over it, it erased what another
    // device had just printed, or, written after a patient switch, another
    // patient's list (review of 409be0b). On the queue behind Save & print's
    // own write, so the print's list never lands after the line.
    const name = ptNameRef.current.trim();
    const shown = entries.filter((x) => !/^[^:]*\(cont\):/.test(x)).map((x) => `“${x.replace(/^[^:]*:\s*/, "").split(" — ")[0]}”`);
    const whose = name ? `${name}'s` : "the patient's";
    // The record as it now stands, taken only by this patient's own editor once
    // its list is in hand (another patient's would make an untouched patient
    // read as changed and be parked "Incomplete"). Opened again while the line
    // was on its way, that editor's list is the record from before it: the
    // line is taken back into it (review of b8e4a3e — the next Save & print
    // wrote the list without it).
    const adopt = (list: unknown) => {
      if (!Array.isArray(list) || patientIdRef.current !== pid || drugHistoryHydratedRef.current !== pid) return;
      const record = list as string[];
      drugHistoryBaselineRef.current = record;
      setDrugHistory((live) => (hasRun(live, entries) ? live : mergeWithRecord(record, live)));
    };
    const send = () => patientsApi.appendDrugHistory(pid, entries);
    const outcome = dhWritesRef.current.then(send, send).then((res) => adopt(res?.drugHistory), async (e) => {
      // No answer is not "not added": the answer may be what was lost (review
      // of b8e4a3e — the doctor added the line again, and it was stored twice).
      // The record says which.
      console.error("[drug history] no answer for an added line:", e);
      let stored: unknown;
      try { stored = (await patientsApi.get(pid)).drugHistory; } catch { stored = undefined; }
      if (Array.isArray(stored) && hasRun(stored as string[], entries)) { adopt(stored); return; }
      if (!Array.isArray(stored)) {
        // Not known either way: the line stays on the screen, and the doctor
        // is asked to look.
        tell({
          title: "The medicine may not have been added.",
          body: `${shown.join(", ")} could not be confirmed in ${whose} drug history. ${whyNotSaved(e)} Open the drug history again in a moment to see whether it is there.`,
          tone: "danger",
        });
        return;
      }
      // Not on the record: said, and taken back off the screen — a line shown
      // there that is not on the record would be lost unseen with the next
      // patient — and out of any write already queued with it.
      dhSeqRef.current += 1;
      dhWithdrawnRef.current.push({ pid, entries, seq: dhSeqRef.current });
      if (patientIdRef.current === pid) setDrugHistory((prev) => withoutBlock(prev, entries));
      tell({
        title: "The medicine was not added.",
        body: `${shown.join(", ")} ${shown.length === 1 ? "is" : "are"} not in ${whose} drug history. ${whyNotSaved(e)}`,
        tone: "danger",
      });
    });
    // The next queued write waits for this outcome, withdrawal included.
    dhWritesRef.current = outcome.catch(() => {});
    return true;
  }, []);

  // ⚕️ ONE medicine of the patient's drug history with its start date and
  // durations put right (Patient's Prescriptions & reports → Drug history → Edit,
  // physician's sheet 07/11/2026). Written to the patient's RECORD at once, by
  // the server (`PATCH /patients/:id/drug-history`): the block is found there BY
  // ITS TEXT under the row's lock, and only a new date and new durations are
  // taken. On the same queue as every other drug-history write, so it never
  // lands before a Save & print's list that was sent first. The editor's own
  // list takes the same change, so a Save & print that follows writes it once.
  //
  // Says whether it was taken. When it was not, it has said why, in a box, in the
  // doctor's words — and the list on the screen is as it was. A block that no
  // longer stands on the record (another device changed it) is a 409 and is never
  // written over. No answer is not "not saved": the record is asked, as for an
  // added line, and only what it says is told.
  const editDrugHistoryBlock = useCallback(async (from: string[], to: string[]): Promise<boolean> => {
    const pid = patientIdRef.current;
    if (!pid) return false;
    if (supervisedRef.current) {
      tell({
        title: "The change was not saved.",
        body: "As this patient's supervising doctor you cannot change the drug history on the patient's own record.",
        tone: "info",
      });
      return false;
    }
    const shown = (from[0] ?? "").replace(/^[^:]*:\s*/, "").split(" — ")[0] || "this medicine";
    const adopt = (list: unknown) => {
      if (patientIdRef.current !== pid) return;
      setDrugHistory((live) => replaceRun(live, from, to));
      if (!Array.isArray(list) || drugHistoryHydratedRef.current !== pid) return;
      const record = list as string[];
      drugHistoryBaselineRef.current = record;
      setDrugHistory((live) => mergeWithRecord(record, live));
    };
    const send = () => patientsApi.replaceDrugHistoryBlock(pid, from, to);
    const outcome: Promise<boolean> = dhWritesRef.current.then(send, send).then(
      (res) => { adopt(res?.drugHistory); return true; },
      async (e) => {
        if (e instanceof ApiError && e.status === 409) {
          tell({
            title: "The change was not saved.",
            body: `“${shown}” has been changed on another screen or device since this list was read, so nothing was changed. Open the patient again, then make the change once more.`,
            tone: "danger",
          });
          return false;
        }
        if (e instanceof ApiError) {
          tell({ title: "The change was not saved.", body: `${whyNotSaved(e)} “${shown}” is as it was.`, tone: "danger" });
          return false;
        }
        // No answer: the change may be on the record all the same. The record says.
        console.error("[drug history] no answer for a changed line:", e);
        let stored: unknown;
        try { stored = (await patientsApi.get(pid)).drugHistory; } catch { stored = undefined; }
        if (Array.isArray(stored) && hasRun(stored as string[], to)) { adopt(stored); return true; }
        if (Array.isArray(stored) && hasRun(stored as string[], from)) {
          tell({ title: "The change was not saved.", body: `${whyNotSaved(e)} “${shown}” is as it was.`, tone: "danger" });
          return false;
        }
        tell({
          title: "The change may not have been saved.",
          body: `${whyNotSaved(e)} Open the patient again to see what “${shown}” says now before changing it again.`,
          tone: "danger",
        });
        return false;
      },
    );
    dhWritesRef.current = outcome.then(() => {}, () => {});
    return outcome;
  }, []);

  // ⚕️ Special advice mirror (℞ pad •••, physician's design 2026-09-24). While a
  // medicine with saved advice is on the pad, its ticked lines sit in Advice;
  // they leave when the medicine or the tick does. Rules (lib/rxDrugAdvice.ts):
  //  • only lines THIS mirror added (`rxAdviceOwned`) are ever withdrawn — a line
  //    the doctor typed into Advice by hand is untouchable, even one that reads
  //    the same;
  //  • a mirrored line the doctor deleted from Advice by hand stays deleted
  //    (it is unticked for this visit, not put straight back);
  //  • nothing runs until the saved advice has actually LOADED. Before that the
  //    list is unknown, not empty — treating it as empty would withdraw every
  //    line this visit already carries the moment the page reloads.
  //  • the advice saved for a FINAL DIAGNOSIS (its ••• box, physician's sheet
  //    15/10/2026) rides the same mirror, after the medicines' advice.
  const drugAdviceQuery = useDrugAdvice(activeWorkstation?.doctorId ?? null);
  const savedDrugAdvice = useMemo(() => drugAdviceQuery.data ?? [], [drugAdviceQuery.data]);
  const savedDrugAdviceReady = drugAdviceQuery.isSuccess;
  useEffect(() => {
    if (!savedDrugAdviceReady) return;
    const derived = adviceLinesFor(padMedicines(rxItems), finalDiagnosis, savedDrugAdvice, rxAdviceOff);
    const r = syncRxAdvice(advice, rxAdviceOwned, derived);
    if (!sameEntries(r.advice, advice)) setAdvice(r.advice);
    if (!sameEntries(r.owned, rxAdviceOwned)) setRxAdviceOwned(r.owned);
    if (r.newlyOff.length) setRxAdviceOff((prev) => [...prev, ...r.newlyOff.filter((k) => !prev.includes(k))]);
  }, [savedDrugAdviceReady, savedDrugAdvice, rxItems, finalDiagnosis, rxAdviceOff, advice, rxAdviceOwned]);

  // "Add" on the records page opens the investigation popup in SUMMARY mode:
  // whatever is entered goes only to the patient's investigation history, not
  // the current prescription. We snapshot the editor's findings, let the popup
  // write as usual, then on close move the additions to the summary and restore.
  const [invSummaryMode, setInvSummaryMode] = useState(false);
  const invSnapshotRef = useRef<string[]>([]);
  const openInvForSummary = useCallback(() => {
    invSnapshotRef.current = [...investigation];
    setInvSummaryMode(true);
    setShowInvPopup(true);
  }, [investigation]);
  useEffect(() => {
    if (showInvPopup || !invSummaryMode) return; // only act when it CLOSES in summary mode
    const additions = investigation.filter((e) => !invSnapshotRef.current.includes(e));
    const parsed = parseInvestigationEntries(additions);
    if (parsed.length) saveInvestigationSummary(mergeFindings(investigationSummary, parsed));
    setInvestigation(invSnapshotRef.current); // keep the prescription untouched
    setInvSummaryMode(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showInvPopup]);

  // ── Server-side prescription draft ──────────────────────────
  // The whole editor (header + clinical sections + investigation findings +
  // medicines + advice) is auto-saved to the server as the doctor types, so a
  // page reload restores exactly where they left off. One active draft per
  // doctor; the saved draft always mirrors the live editor.
  const draftReadyRef = useRef(false);
  // A stored draft that was NOT applied (its patient could not be loaded, or it
  // belongs to another practice). While set, the auto-save does not overwrite
  // it with the blank editor — only real new work (a patient or content) does.
  const draftHeldRef = useRef(false);
  // A draft from another practice, waiting for the practice picked on load.
  const parkedDraftRef = useRef<{ ws: string; resume: () => void } | null>(null);

  // Hydrate the editor from the server draft once, on mount (the provider only
  // renders for a signed-in doctor). `draftReadyRef` then unlocks auto-save so
  // the empty initial state can't overwrite the stored draft before it loads.
  useEffect(() => {
    // On a FRESH login: blank & gated (mobile-first — enter a number first), and
    // clear the stored draft. On a plain page RELOAD (no login): restore the
    // draft so the loaded patient + editor survive the refresh.
    const fresh = typeof window !== "undefined" && window.sessionStorage.getItem("mhs_fresh_login") === "1";
    if (fresh) {
      window.sessionStorage.removeItem("mhs_fresh_login");
      resetEditor();
      setCurrentPatientId(null);
      void prescriptionDraftApi.save({}).catch(() => {});
      draftReadyRef.current = true;
      return;
    }

    let cancelled = false;
    // ⚕️ The draft arrives asynchronously. If the doctor opened a patient (or
    // the editor was reset) meanwhile, what they opened wins: the late draft is
    // dropped rather than written over that patient's editor. So too when
    // another device's state arrived through the mirror meanwhile — any state,
    // its patient or another or none: it is newer than anything stored. Written
    // over it, the draft's patient replaced the one that device had just
    // brought, under that patient's open Investigation box and half-typed
    // result (independent review, 19/10/2026; `applyMirrorSnapshot`).
    const epoch = editorEpochRef.current;
    const stale = () => cancelled || editorEpochRef.current !== epoch;
    // ⚕️ A draft dropped so is still the one stored, and it is HELD (as one
    // whose patient cannot be loaded is): only real new work writes over it.
    // Not held, the next auto-save wrote the blank gate over it — the doctor
    // clears the box, and the last patient's draft is gone (independent review
    // of f1afe30, 09/12/2026; as old as G6). Its visit is parked on its patient
    // too, but by a write that tells nobody when it fails (`parkVisit`).
    const dropped = (d: Record<string, unknown>) => {
      if (!stale()) return false;
      if (cancelled) return true;
      if (typeof d.currentPatientId === "string") draftHeldRef.current = true;
      // Said once the drop is decided — also what `e2e/tests/restore.spec.ts`
      // waits for: nothing on the screen changes when a draft is dropped.
      console.info("[draft] the editor moved on before the stored draft arrived — draft kept, not restored");
      return true;
    };
    const restore = async (d: Record<string, unknown>) => {
      // Moved on before the draft came (the doctor typed a number, opened a
      // patient, another device's state arrived): not even its patient is read.
      if (dropped(d)) return;
      const pid = typeof d.currentPatientId === "string" ? d.currentPatientId : null;
      // ⚕️ A SUPERVISED patient (another practice's) comes back with what THIS
      // practice wrote for them (19/10/2026; a reload used to throw it away).
      // The draft is this user's own, written in this practice — it never held
      // the owner's prescription, which a supervised patient never opens with.
      // A draft that does not say where it was written (from before that field)
      // still reloads the patient fresh, as it always did.
      let record: Patient | null = null;
      let supervised = false;
      if (pid) {
        try {
          const p = await patientsApi.get(pid);
          record = p;
          if (dropped(d)) return;
          const me = activeWsRef.current ?? authIdRef.current;
          supervised = !!p.doctorId && !!me && p.doctorId !== me;
          if (supervised && d.workstationId !== me) {
            loadPatient(p); // sets supervisedRef and gives a fresh Rx
            return;
          }
        } catch (e) {
          // ⚕️ Unreachable patient: whose practice it belongs to is unknown, so
          // it must not be restored as our own — the auto-save would write it
          // into this practice's OPD queue. The stored draft is kept untouched
          // (`draftHeldRef`) so nothing is lost; the editor simply starts blank.
          draftHeldRef.current = true;
          console.warn("[draft] its patient could not be loaded — draft kept, not restored:", e);
          return;
        }
      }
      if (dropped(d)) return;
      draftHeldRef.current = false;
      supervisedRef.current = supervised; // gates where the visit is parked
      applyEditorSnapshot(d, record?.drugHistory);
      if (pid) { drugHistoryHydratedRef.current = pid; setCurrentPatientId(pid); }
      // ⚕️ A visit printed before the reload is still printed (19/10/2026):
      // read as unprinted, it was parked again and put back to "Incomplete" in
      // OPD, to be filed a second time.
      const printed = pid && d.rxCompletedPid === pid ? pid : null;
      restoredPrintedRef.current = printed;
      rxCompletedRef.current = printed;
      setRxCompletedPid(printed);
      const sig = printed && typeof d.rxPrintedSig === "string" ? d.rxPrintedSig : null;
      printedSigRef.current = sig;
      setRxPrintedSig(sig);
      // Kept across midnight while the visit is unchanged; changed, it is that
      // day's visit (parkVisit).
      printedOnRef.current = printed && typeof d.rxPrintedOn === "string" ? d.rxPrintedOn : null;
      // The draft carries the editor, not the patient's record: the photo, the
      // Patient Settings form and the watch flag come from the record, exactly
      // as loadPatient sets them. Without this a reload showed 👤 and a blank
      // settings form for a patient whose photo was on file (2026-09-25).
      if (record) {
        drugHistoryBaselineRef.current = (record.drugHistory as string[]) ?? [];
        setPtInfo(patientToPtInfo(record));
        setWatchPatient(record.watched);
      }
    };
    prescriptionDraftApi
      .get()
      .then(async (res) => {
        const d = (res.data ?? {}) as Record<string, unknown>;
        if (dropped(d)) return;
        // ⚕️ A draft belongs to the practice it was written in. Drafts from
        // before this field existed carry none and restore as they always did.
        const ws = typeof d.workstationId === "string" ? d.workstationId : null;
        if (ws && ws !== (activeWsRef.current ?? authIdRef.current)) {
          draftHeldRef.current = true; // keep it stored, don't apply it
          // No practice chosen yet (it is picked on load): restore it if the one
          // picked turns out to be the draft's own — see selectWorkstation.
          if (activeWsRef.current === null) {
            parkedDraftRef.current = { ws, resume: () => { if (!stale()) void restore(d); } };
          }
          return;
        }
        await restore(d);
      })
      .catch((e) => {
        // ⚕️ Refused because the account is turned off (402): the stored draft
        // was not read, so it is HELD — once the account is on again, a blank
        // gate must not be written over it before a reload can bring it back.
        if (e instanceof ApiError && e.status === 402) draftHeldRef.current = true;
        console.warn("[draft] load failed — editor will not restore on reload:", e);
      })
      .finally(() => { if (!cancelled) draftReadyRef.current = true; });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // True once the editor holds real prescription work (any clinical detail or a
  // medicine) — distinguishes a started-but-unprinted visit from an empty one.
  // Drug history counts only where it differs from the stored record — see
  // `drugHistoryBaselineRef`. A line the ℞ pad holds and cannot write is work
  // too: a pad holding nothing else is parked in `incompleteRx`, not left out.
  //
  // The OPD visit's OWN findings: not an IPD admission's on loan to its detail
  // (`invBorrowRef`), not what the records' "+ Add" box is writing for the
  // patient's history (`invSnapshotRef`, summary mode). Read so by the visit's
  // signature and its parked copy (review, 19/10/2026: both used to read the
  // live list, and a summary finding was parked as the visit's own).
  const visitInvestigation = invSummaryMode ? invSnapshotRef.current : (invBorrowRef.current?.inv ?? investigation);
  const hasRxContent =
    rxItems.length > 0 ||
    rxPadHeld !== null ||
    drugHistoryIsVisitContent(drugHistory) ||
    [chiefComplaints, previousComplaints, history, visitInvestigation,
      onExamination, note, plan, provisionalDiagnosis, associatedIllness, finalDiagnosis,
      advice, adviceTest].some((a) => a.length > 0);

  // ⚕️ A CHANGE MADE AFTER SAVE & PRINT IS UNPRINTED WORK (19/10/2026). It was
  // kept only in the one-slot editor draft, so another patient opened and it
  // was gone — a correction the doctor believed made, never on the record.
  // While what the visit says differs from what was sent (`printedNow`), it is
  // parked like any unprinted visit and the patient is "Incomplete" in OPD;
  // put back as it was printed, it is printed again. What the visit says: the
  // clinical lists, ℞ lines, advice and follow-up the prescription stores, the
  // pad's held lines, and what is hidden from the sheet — read off the visit's
  // OWN findings, with keys sorted (a draft read back from the database gives
  // them in another order). NOT the drug history (the record's own list lands
  // in it after a print) and not the header (name, age, weight, date: not part
  // of the stored prescription).
  // `hideOnExamination` (31/10/2026) and `hideHistory` (02/11/2026) join only
  // when they are SET: a visit printed before they existed keeps the
  // fingerprint it was printed with, and does not read as changed — and go
  // back to "Incomplete" — after the update. The patient's Disease / Surgical
  // history is NOT part of it: like the drug history it is the record's own
  // list, not the visit's.
  const visitSig = useMemo(() => fingerprint([
    chiefComplaints, previousComplaints, history, visitInvestigation, onExamination, note, plan,
    provisionalDiagnosis, associatedIllness, finalDiagnosis, advice, adviceTest, rxItems, rxPadHeld,
    followUpNum, followUpUnit, followUpMandatory, hideDrugHistory, hiddenInvestigation,
    ...(hideOnExamination ? [{ hideOnExamination: true }] : []),
    ...(hideHistory ? [{ hideHistory: true }] : []),
    // What prints beside a diagnosis is part of what was sent: a note changed
    // after Save & print makes the visit "not printed" again. Only a note that
    // would be sent joins, so a visit with none fingerprints as it always did.
    ...(notesToSave(finalDiagnosis, finalDiagnosisNotes).length ? [{ finalDiagnosisNotes: notesToSave(finalDiagnosis, finalDiagnosisNotes) }] : []),
  ]), [
    chiefComplaints, previousComplaints, history, visitInvestigation, onExamination, note, plan,
    finalDiagnosisNotes,
    provisionalDiagnosis, associatedIllness, finalDiagnosis, advice, adviceTest, rxItems, rxPadHeld,
    followUpNum, followUpUnit, followUpMandatory, hideDrugHistory, hideOnExamination, hideHistory, hiddenInvestigation,
  ]);
  visitSigRef.current = visitSig;
  drugHistoryRef.current = drugHistory;
  ptNameRef.current = ptName;
  // The loaded visit is printed and unchanged — read by the BAN / EN switch,
  // which leaves such a visit as it was printed.
  const visitPrinted = !!currentPatientId && rxCompletedPid === currentPatientId && rxPrintedSig !== null &&
    visitSig === rxPrintedSig;
  // A printed visit that ARRIVED changed — from another device, which parked
  // it there, or restored by a reload after this device parked it — has a
  // parked copy: putting the change back takes that copy back. (Changed here,
  // the auto-save's own parking says so.)
  useEffect(() => {
    if (!currentPatientId || rxCompletedPid !== currentPatientId || rxPrintedSig === null) return;
    // (The auto-save, declared below, is what turns "applying" into "applied".)
    const arrived = mirrorApplyingRef.current || mirrorAppliedRef.current;
    const restored = restoredPrintedRef.current === currentPatientId;
    restoredPrintedRef.current = null;
    if (visitSig !== rxPrintedSig && (arrived || restored)) changedSincePrintRef.current = currentPatientId;
  }, [visitSig, rxCompletedPid, rxPrintedSig, currentPatientId]);
  // A printed visit that arrived without what was sent (a device on an older
  // build): what it says on arrival is taken for what was printed.
  useEffect(() => {
    if (rxCompletedPid && rxCompletedPid === currentPatientId && rxPrintedSig === null) {
      printedSigRef.current = visitSig;
      setRxPrintedSig(visitSig);
    }
  }, [visitSig, rxCompletedPid, currentPatientId, rxPrintedSig]);

  // Auto-save the live editor to the server (debounced) on any change. While a
  // patient is loaded with real content, also persist it as that patient's
  // incomplete (not-yet-printed) prescription and flag them "Incomplete" in OPD.
  useEffect(() => {
    if (!draftReadyRef.current) {
      // ⚕️ State that arrives from another device while a reload's draft is
      // still on its way is that device's too (below): unmarked, it was written
      // from here as this device's own at the next change nobody typed — a
      // record landing — and a device on an older build sends no print mark.
      if (mirrorApplyingRef.current) mirrorAppliedRef.current = true;
      return;
    }
    // An IPD admission's findings are in `investigation`/`invImages` right now —
    // saving would file them in this patient's draft and incompleteRx. The
    // pending snapshot from before the loan stays in place for a flush.
    if (invBorrowRef.current) return;
    // A held draft (see draftHeldRef) is not overwritten by a blank editor.
    if (draftHeldRef.current) {
      if (!currentPatientId && !hasRxContent) return;
      draftHeldRef.current = false;
    }
    const snapshot: Record<string, unknown> = {
      ptName, ptAge, ptGender, ptAddress, ptWeight, ptDate, ptPhone, ptHospitalId,
      chiefComplaints, previousComplaints, history, investigation: visitInvestigation, drugHistory,
      onExamination, note, plan, provisionalDiagnosis, associatedIllness, finalDiagnosis, finalDiagnosisNotes,
      rxItems, rxPadHeld, advice, adviceTest, followUpNum, followUpUnit, followUpMandatory,
      rxAdviceOwned, rxAdviceOff, rxMirrorOwned,
      hideDrugHistory, hideOnExamination, hideHistory,
      invImages, oeData, currentPatientId,
      hiddenInvestigation,
      // The practice this draft was written in (checked on reload).
      workstationId: activeWsRef.current ?? authIdRef.current,
      // Save & print happened for this visit, and what was sent then (read
      // back on a reload — see restore — and compared, `printedNow`). Never
      // another patient's (third review).
      rxCompletedPid: rxCompletedPid === currentPatientId ? rxCompletedPid : null,
      rxPrintedSig: rxCompletedPid === currentPatientId ? rxPrintedSig : null,
      rxPrintedOn: rxCompletedPid === currentPatientId ? printedOnRef.current : null,
    };
    // Keep the latest snapshot available for a synchronous flush on switch.
    pendingDraftRef.current = { snapshot, pid: currentPatientId, supervised: supervisedRef.current, hasRx: hasRxContent };
    // ⚕️ State that ARRIVED from another device is that device's to persist —
    // it knows whether the visit was completed; this one may not. No background
    // write until a local edit here (see the listener beside the mirror). An
    // explicit act (switch / Save to complete later) still sees the snapshot,
    // gated by the completion marker the mirror carries.
    if (mirrorApplyingRef.current) mirrorAppliedRef.current = true;
    if (mirrorAppliedRef.current) return;
    const t = setTimeout(() => {
      void prescriptionDraftApi.save(snapshot).catch((e) => console.warn("[draft] save failed:", e));
      if (!currentPatientId) return;
      const pid = currentPatientId;
      // A supervising practice parks its visit in a place of its own — never
      // the owner's shared Patient.incompleteRx, never their OPD queue.
      const supervised = supervisedRef.current;
      const done = parkVisit(pid, snapshot, supervised, hasRxContent);
      if (supervised) return;
      const flag = (rxStatus: "incomplete" | "complete") => void opdApi.setRxStatus({
        patientId: pid, rxStatus,
        name: ptName.trim() || undefined, phone: ptPhone || undefined,
        age: wholeAge(ptAge), gender: ptGender || undefined,
      }).then(() => queryClient.invalidateQueries({ queryKey: ["opd"] })).catch(() => {});
      if (done === "parked" && rxFlaggedRef.current !== pid) {
        rxFlaggedRef.current = pid;
        flag("incomplete");
      }
      // A change after printing, undone: printed again.
      if (done === "unparked") {
        rxFlaggedRef.current = null;
        flag("complete");
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [
    hasRxContent,
    ptName, ptAge, ptGender, ptAddress, ptWeight, ptDate, ptPhone, ptHospitalId,
    chiefComplaints, previousComplaints, history, investigation, drugHistory,
    onExamination, note, plan, provisionalDiagnosis, associatedIllness, finalDiagnosis, finalDiagnosisNotes,
    rxItems, rxPadHeld, advice, adviceTest, followUpNum, followUpUnit, followUpMandatory,
    rxAdviceOwned, rxAdviceOff, rxMirrorOwned,
    hideDrugHistory, hideOnExamination, hideHistory,
    invImages, oeData, currentPatientId,
    hiddenInvestigation, rxCompletedPid, rxPrintedSig, visitInvestigation,
    parkVisit, queryClient,
  ]);

  // "Save to complete later" — the doctor-initiated twin of the auto-save above, for a visit
  // that has to be parked (patient fetching a report, next one already waiting).
  // Two things it does that the background write deliberately does not:
  //   • it is AWAITED and its outcome is shown. The editor is cleared only after
  //     the server confirms, so a failed save can never look like a saved one.
  //     On failure nothing is touched — the doctor still has every value.
  //   • it flags OPD unconditionally. flushEditorDraft doesn't, so a patient
  //     typed-into and left within the 1200 ms debounce could end up with stored
  //     work and no Incomplete badge to find it by.
  const saveDraftNow = useCallback(async (): Promise<boolean> => {
    // ⚕️ It clears the editor once the draft is stored, and a line the pad
    // cannot write never reaches the draft: refused, or that line is lost.
    if (rxPadUnwritableRef.current > 0) {
      tell({ title: "The visit was not saved for later.", body: UNWRITABLE_PAD, tone: "danger" });
      return false;
    }
    const p = pendingDraftRef.current;
    if (!draftReadyRef.current || !p || !p.pid || !p.hasRx) {
      notify("warn", "Add a medicine or some clinical detail before saving.", 3000);
      return false;
    }
    const pid = p.pid;
    try {
      await prescriptionDraftApi.save(p.snapshot);
      // A supervising practice parks it in a place of its own (19/10/2026) —
      // never the owner's shared incompleteRx, never the owner's OPD queue.
      const printed = printedNow(pid);
      // Put back as it was printed, a change parked earlier is taken back.
      if (printed && changedSincePrintRef.current === pid) {
        changedSincePrintRef.current = null;
        if (p.supervised) await patientsApi.setSupervisedDraft(pid, null);
        else {
          await patientsApi.update(pid, { incompleteRx: null });
          await opdApi.setRxStatus({ patientId: pid, rxStatus: "complete", ...opdWho(p.snapshot) });
        }
      }
      if (p.supervised && !printed) {
        await patientsApi.setSupervisedDraft(pid, p.snapshot);
      }
      if (!p.supervised && !printed) {
        await patientsApi.update(pid, { incompleteRx: p.snapshot });
        await opdApi.setRxStatus({
          patientId: pid, rxStatus: "incomplete",
          name: ptName.trim() || undefined, phone: ptPhone || undefined,
          age: wholeAge(ptAge), gender: ptGender || undefined,
        });
        rxFlaggedRef.current = pid;
        void queryClient.invalidateQueries({ queryKey: ["opd"] });
      }
    } catch (e) {
      // ⚕️ Said in a box the doctor has to read: they are about to walk away
      // believing the visit is parked.
      console.error("[draft] the visit was not saved for later:", e);
      tell({ title: "The visit was not saved for later.", body: notSavedBody(e), tone: "danger" });
      return false;                    // editor left intact — nothing is lost
    }
    resetEditor();
    setCurrentPatientId(null);
    notify("ok", "Draft saved — you can complete it later.", 3000);
    return true;
  }, [resetEditor, notify, ptName, ptPhone, ptAge, ptGender, queryClient]);

  // ── Device mirroring (real-time multi-device sync, primary only) ──────────
  // A serialisable snapshot of the mirrorable app state (navigation + the
  // prescription editor + the loaded patient) that gets pushed to the user's
  // other devices, and applied here when one of them changes.
  const [mirrorOn, setMirrorOn] = useState(false);
  const [mirrorConnId, setMirrorConnId] = useState<string | null>(null);
  const mirrorApplyingRef = useRef(false);
  // True while the editor holds state that ARRIVED from another device and has
  // not been touched here since. The auto-save stands down meanwhile — the
  // publishing device persists it (and knows if the visit was completed).
  const mirrorAppliedRef = useRef(false);
  // Any keystroke / pointer press on THIS device makes what follows local work.
  useEffect(() => {
    const onLocal = () => { if (!mirrorApplyingRef.current) mirrorAppliedRef.current = false; };
    document.addEventListener("keydown", onLocal, true);
    document.addEventListener("pointerdown", onLocal, true);
    return () => {
      document.removeEventListener("keydown", onLocal, true);
      document.removeEventListener("pointerdown", onLocal, true);
    };
  }, []);

  const mirrorSnapshot = useMemo(() => ({
    activeTab, view, ptSettingsTab, currentPatientId,
    // Carry the supervised flag so the receiving device gates the incompleteRx/
    // OPD auto-save the same way (recomputed alongside currentPatientId).
    supervised: supervisedRef.current,
    // ⚕️ The practice this state belongs to — a device working in another one
    // ignores it (applyMirrorSnapshot). And whether this visit was completed
    // (Save & print), so a receiving device never re-parks it as a draft.
    workstationId: activeWorkstationId ?? authUser?.id ?? null,
    rxCompletedPid: rxCompletedPid === currentPatientId ? rxCompletedPid : null,
    rxPrintedSig: rxCompletedPid === currentPatientId ? rxPrintedSig : null,
    rxPrintedOn: rxCompletedPid === currentPatientId ? printedOnRef.current : null,
    ptName, ptAge, ptGender, ptAddress, ptWeight, ptDate, ptPhone, ptHospitalId,
    chiefComplaints, previousComplaints, history,
    // The visit's own findings: never an admission's on loan to an IPD detail
    // (invBorrowRef), nor what the records' "+ Add" box is writing.
    investigation: visitInvestigation, drugHistory,
    onExamination, note, plan, provisionalDiagnosis, associatedIllness, finalDiagnosis, finalDiagnosisNotes,
    rxItems, rxPadHeld, advice, adviceTest, followUpNum, followUpUnit, followUpMandatory,
    rxAdviceOwned, rxAdviceOff, rxMirrorOwned,
    hideDrugHistory, hideOnExamination, hideHistory,
    invImages: invBorrowRef.current?.img ?? invImages, oeData,
    hiddenInvestigation,
    // Patient settings: the info form, its Edit/locked state, family tree
    ptInfo, ptEditing, familyMembers, showFamilyForm, familyRelation, familyForm,
    // Popups / pickers, so opening one shows up on the other device too
    showOePopup, showInvPopup, invActiveCat, invFormData, invSearch,
  }), [
    activeTab, view, ptSettingsTab, currentPatientId,
    activeWorkstationId, authUser?.id, rxCompletedPid, rxPrintedSig, visitInvestigation,
    ptName, ptAge, ptGender, ptAddress, ptWeight, ptDate, ptPhone, ptHospitalId,
    chiefComplaints, previousComplaints, history, drugHistory,
    onExamination, note, plan, provisionalDiagnosis, associatedIllness, finalDiagnosis, finalDiagnosisNotes,
    rxItems, rxPadHeld, advice, adviceTest, followUpNum, followUpUnit, followUpMandatory,
    rxAdviceOwned, rxAdviceOff, rxMirrorOwned,
    hideDrugHistory, hideOnExamination, hideHistory,
    invImages, oeData,
    hiddenInvestigation,
    ptInfo, ptEditing, familyMembers, showFamilyForm, familyRelation, familyForm,
    showOePopup, showInvPopup, invActiveCat, invFormData, invSearch,
  ]);

  // Apply a snapshot received from another device. Guarded so applying it
  // doesn't immediately re-publish (echo).
  const applyMirrorSnapshot = useCallback((d: Record<string, unknown>) => {
    // ⚕️ Another practice's state is not applied here: its patient would be
    // written into THIS practice's OPD queue. (A snapshot from a build without
    // the field is refused too — the safe side.)
    const localWs = activeWsRef.current ?? authIdRef.current;
    if ((typeof d.workstationId === "string" ? d.workstationId : null) !== localWs) return;
    mirrorApplyingRef.current = true;
    // ⚕️ The editor now holds that device's state: a draft a reload asked for
    // before it arrived is older, and is not applied over it (the mount-time
    // draft hydration).
    editorEpochRef.current += 1;
    const str = (k: string, set: (v: string) => void) => { if (typeof d[k] === "string") set(d[k] as string); };
    const arr = (k: string, set: (v: string[]) => void) => { if (Array.isArray(d[k])) set(d[k] as string[]); };
    if (typeof d.activeTab === "string") setActiveTab(d.activeTab as TabId);
    if (d.view === "desktop" || d.view === "mobile") setView(d.view);
    if (typeof d.ptSettingsTab === "string") setPtSettingsTab(d.ptSettingsTab as string);
    const pid = typeof d.currentPatientId === "string" ? d.currentPatientId : null;
    // ⚕️ Another patient is a new visit, as `resetEditor`'s is: the ℞ pad is
    // drawn again from `rxItems` (lib/usePadSync.ts). Not moved on, a pad
    // holding only lines it cannot write kept them for the next patient, whose
    // `rxItems` were [] as well (third review, 18/10/2026).
    if (pid !== patientIdRef.current) {
      setEditorEpoch((n) => n + 1);
      // …and none of the last patient's work rides on into it, as after
      // `resetEditor` (review of dfdd1c4): left on, the records' "+ Add" box
      // put the last patient's findings into this one's visit when it closed,
      // and this one's own finding into their history.
      changedSincePrintRef.current = null;
      setInvSummaryMode(false);
      invSnapshotRef.current = [];
      // The box closes with it (the other device's own popup, when its state
      // says one is open, is opened again below): left open, what was typed
      // next went into the new patient's visit (review of 409be0b).
      setShowInvPopup(false);
    }
    setCurrentPatientId(pid);
    // Keep supervisedRef consistent with the peer device so this device's
    // auto-save doesn't write the owner's incompleteRx / flag OPD for a
    // mirror-applied supervised patient (finding: stale supervised flag).
    supervisedRef.current = d.supervised === true;
    // The publishing device's completion marker, so this device never treats a
    // printed visit as unfinished.
    const completed = typeof d.rxCompletedPid === "string" ? d.rxCompletedPid : null;
    rxCompletedRef.current = completed;
    setRxCompletedPid(completed);
    // …and what was sent then (absent from an older build: taken on arrival).
    const sentSig = completed && typeof d.rxPrintedSig === "string" ? d.rxPrintedSig : null;
    printedSigRef.current = sentSig;
    setRxPrintedSig(sentSig);
    // A device on an older build sends no day: its mark is taken as today's
    // (review of b8e4a3e — read as an earlier day's, the first change dropped it).
    printedOnRef.current = completed ? (typeof d.rxPrintedOn === "string" ? d.rxPrintedOn : todayISO()) : null;
    str("ptName", setPtName); str("ptAge", setPtAge); str("ptGender", setPtGender);
    str("ptAddress", setPtAddress); str("ptWeight", setPtWeight);
    // Same stale-date guard as applyEditorSnapshot: a secondary device joining
    // before the primary's first auto-save might receive a pre-advance snapshot.
    // ⚕️ Never for a visit already PRINTED (release review, 18/10/2026): its date
    // is on the sheet, its ℞ lines are on the record, and the device that printed
    // it keeps that date. Moved here alone, a visit printed at 23:58 and received
    // after midnight had its printed line withdrawn from Drug history as the
    // mirror's and written back under today's date — a Save & print from here
    // then stored only that copy. (Dropping the claim instead, as a resumed draft
    // does, needs the record, which a snapshot does not carry; and it would still
    // leave the two devices a day apart on one visit.)
    const printed = completed !== null && completed === pid;
    str("ptDate", (v) => { const today = todayISO(); setPtDate(v < today && !printed ? today : v); });
    str("ptPhone", setPtPhone); str("ptHospitalId", setPtHospitalId);
    arr("chiefComplaints", setChiefComplaints); arr("previousComplaints", setPreviousComplaints);
    arr("history", setHistory);
    // ⚕️ While an IPD detail here has BORROWED `investigation`/`invImages`, the
    // live fields hold the admission's findings; the peer's values belong to
    // the OPD editor, i.e. the held copy that comes back when the loan ends.
    const held = invBorrowRef.current;
    if (held) {
      invBorrowRef.current = {
        inv: Array.isArray(d.investigation) ? (d.investigation as string[]) : held.inv,
        img: d.invImages && typeof d.invImages === "object" ? (d.invImages as Record<string, string>) : held.img,
      };
    } else {
      arr("investigation", setInvestigation);
    }
    arr("hiddenInvestigation", setHiddenInvestigation);
    arr("drugHistory", setDrugHistory); arr("onExamination", setOnExamination);
    arr("note", setNote); arr("plan", setPlan); arr("provisionalDiagnosis", setProvisionalDiagnosis);
    arr("associatedIllness", setAssociatedIllness); arr("finalDiagnosis", setFinalDiagnosis);
    // The peer's snapshot is the whole editor, notes included (absent from an
    // older build → none, never the notes of whatever this editor held before).
    setFinalDiagnosisNotes(Array.isArray(d.finalDiagnosisNotes) ? (d.finalDiagnosisNotes as string[]) : []);
    arr("advice", setAdvice); arr("adviceTest", setAdviceTest);
    arr("rxAdviceOwned", setRxAdviceOwned); arr("rxAdviceOff", setRxAdviceOff);
    if (Array.isArray(d.rxItems)) setRxItems(d.rxItems as RxItem[]);
    // ⚕️ And the peer's lines that cannot be written (lib/rxPadHold.ts), which
    // the pad draws only where they still fit those items. A build from before
    // the hold sends no key: what is held here then stays held — the pad keeps
    // it while it fits — except for another patient, a new visit.
    if ("rxPadHeld" in d) setRxPadHeld(heldFrom(d.rxPadHeld));
    else if (pid !== patientIdRef.current) setRxPadHeld(null);
    // With the pad and the history it describes: the peer's record of what its
    // mirror inserted (absent from an older build → not known).
    setRxMirrorOwned(Array.isArray(d.rxMirrorOwned) ? (d.rxMirrorOwned as string[]) : null);
    str("followUpNum", setFollowUpNum); str("followUpUnit", setFollowUpUnit);
    if (typeof d.followUpMandatory === "boolean") setFollowUpMandatory(d.followUpMandatory);
    if (typeof d.hideDrugHistory === "boolean") setHideDrugHistory(d.hideDrugHistory);
    if (typeof d.hideOnExamination === "boolean") setHideOnExamination(d.hideOnExamination);
    if (typeof d.hideHistory === "boolean") setHideHistory(d.hideHistory);
    if (!held && d.invImages && typeof d.invImages === "object") setInvImages(d.invImages as Record<string, string>);
    if (d.oeData && typeof d.oeData === "object") setOeData(d.oeData as OeData);
    // Patient settings form + family tree
    if (d.ptInfo && typeof d.ptInfo === "object") setPtInfo(d.ptInfo as PtInfo);
    // ⚕️ Another patient with no record fields (an older build): never the last
    // patient's — their photo stood over this one's name (02/11/2026).
    else if (pid !== patientIdRef.current) setPtInfo(initialPtInfo);
    if (typeof d.ptEditing === "boolean") setPtEditing(d.ptEditing);
    if (Array.isArray(d.familyMembers)) setFamilyMembers(d.familyMembers as FamilyMember[]);
    if (typeof d.showFamilyForm === "boolean") setShowFamilyForm(d.showFamilyForm);
    str("familyRelation", setFamilyRelation);
    if (d.familyForm && typeof d.familyForm === "object") setFamilyForm(d.familyForm as FamilyForm);
    // Popups / pickers
    if (typeof d.showOePopup === "boolean") setShowOePopup(d.showOePopup);
    if (typeof d.showInvPopup === "boolean") setShowInvPopup(d.showInvPopup);
    str("invActiveCat", setInvActiveCat); str("invSearch", setInvSearch);
    if (d.invFormData && typeof d.invFormData === "object") setInvFormData(d.invFormData as Record<string, string>);
    // An older build may still send the legacy drug picker's `showDrugPicker`
    // and `drugSearch`: they are read by nothing, here or anywhere.
    // Release the echo guard after the batched state settles.
    setTimeout(() => { mirrorApplyingRef.current = false; }, 300);
  }, [setActiveTab]);

  // Loading/clearing a patient re-locks the settings form — unless the change
  // came from a mirror snapshot, which carries its own ptEditing.
  useEffect(() => {
    if (mirrorApplyingRef.current) return;
    setPtEditing(!currentPatientId);
  }, [currentPatientId]);

  // Toggle "Keep eye on this patient" — persists when a saved patient is loaded.
  const toggleWatch = () => {
    const next = !watchPatient;
    setWatchPatient(next);
    if (currentPatientId) {
      void patientsApi
        .update(currentPatientId, { watched: next })
        .then(() => queryClient.invalidateQueries({ queryKey: ["patients"] }))
        .catch(() => setWatchPatient(!next)); // revert on failure
    }
  };

  const allFieldValues: Record<string, StringList> = {
    chiefComplaints, history, investigation, drugHistory, onExamination,
    note, plan, provisionalDiagnosis, associatedIllness, finalDiagnosis,
  };

  const leftFields: LeftField[] = [
    { label: "Chief complaints", items: chiefComplaints, set: setChiefComplaints },
    { label: "Previous complaints", items: previousComplaints, set: setPreviousComplaints },
    { label: "History", items: history, set: setHistory },
    { label: "Investigation report findings", items: investigation, set: setInvestigation, sugKey: "Investigation report findings" },
    { label: "Drug history", items: drugHistory, set: setDrugHistory },
    { label: "On examination", items: onExamination, set: setOnExamination },
    // ⚕️ One field until 2026-09-07, then two at the physician's request. Both
    // still carry the ONE permission key the combined field had (`rx.note`), and
    // they say so explicitly: "Plan" is also the IPD sheet's label, which is
    // deliberately not gated by any assistant key, so a label lookup would take
    // the IPD field away from assistants who can edit it today.
    { label: "Note", items: note, set: setNote, permKey: "rx.note" },
    { label: "Plan", items: plan, set: setPlan, permKey: "rx.note" },
    { label: "Provisional diagnosis", items: provisionalDiagnosis, set: setProvisionalDiagnosis },
    { label: "Associated illness", items: associatedIllness, set: setAssociatedIllness },
    { label: "Final diagnosis", items: finalDiagnosis, set: setFinalDiagnosis },
  ];

  return {
    page, setPage, activeTab, setActiveTab, view, setView,
    ptName, setPtName, ptAge, setPtAge, ptGender, setPtGender,
    ptAddress, setPtAddress, ptWeight, setPtWeight, ptDate, setPtDate, ptPhone, setPtPhone,
    ptHospitalId, setPtHospitalId,
    chiefComplaints, setChiefComplaints, previousComplaints, setPreviousComplaints,
    history, setHistory, investigation, setInvestigation,
    hiddenInvestigation, setHiddenInvestigation,
    hideDrugHistory, setHideDrugHistory,
    hideOnExamination, setHideOnExamination,
    hideHistory, setHideHistory,
    rxPadUnwritable, rxPadHeld, setRxPadHeld, editorEpoch,
    drugHistory, setDrugHistory, addDrugHistoryEntries, editDrugHistoryBlock, onExamination, setOnExamination, note, setNote, plan, setPlan,
    provisionalDiagnosis, setProvisionalDiagnosis, associatedIllness, setAssociatedIllness,
    finalDiagnosis, setFinalDiagnosis, finalDiagnosisNotes, setFinalDiagnosisNotes,
    rxItems, setRxItems, advice, setAdvice, adviceTest, setAdviceTest,
    rxAdviceOff, setRxAdviceOff, savedDrugAdvice, savedDrugAdviceReady,
    savedMsg, followUpNum, setFollowUpNum, followUpUnit, setFollowUpUnit,
    followUpMandatory, setFollowUpMandatory, followUpShift, setFollowUpShift,
    showInvPopup, setShowInvPopup, invActiveCat, setInvActiveCat, invFormData, setInvFormData,
    calDate, setCalDate, showMonthPicker, setShowMonthPicker, invSearch, setInvSearch,
    invImages, setInvImages, beginInvBorrow, endInvBorrow,
    rxImages, setRxImages, reportImages, setReportImages, saveRxImages,
    claimRxSnapshot, releaseRxSnapshot, saveRxSnapshot, saveReportImages, appendGalleryImages, imageThumbs,
    ignoredAlerts, ignoreAlert, hideAlerts, showAlerts,
    showOePopup, setShowOePopup, ptSettingsTab, setPtSettingsTab, familyMembers, setFamilyMembers, saveFamilyMembers,
    investigationSummary, setInvestigationSummary, saveInvestigationSummary, openInvForSummary,
    onExaminationSummary, setOnExaminationSummary, recordStatus, retryRecord, patientIdRef,
    saveDrugHistory,
    showFamilyForm, setShowFamilyForm, familyRelation, setFamilyRelation, familyForm, setFamilyForm,
    ptInfo, setPtInfo, ptEditing, setPtEditing, currentPatientId, setCurrentPatientId,
    eventsPatient, setEventsPatient, eventMsg, setEventMsg, rcQuery, setRcQuery,
    rcFilter, setRcFilter, rcSelected, setRcSelected, watchPatient, setWatchPatient,
    hmDrugs, setHmDrugs, oeData, setOeData,
    // handlers + derived
    handleLogin, savePrescription, toggleWatch,
    resetEditor, flushEditorDraft, noteGateTyping, saveDraftNow, hasRxContent, visitPrinted, loadPatient, loadPatientById, allFieldValues, leftFields,
    activeWorkstation, activeWorkstationId, showWorkstations, setShowWorkstations, selectWorkstation,
    can, canEditLabel, isAssistantMode, authUserId: authUser?.id ?? null,
    // device mirroring
    mirrorOn, setMirrorOn, mirrorConnId, setMirrorConnId, mirrorSnapshot, applyMirrorSnapshot, mirrorApplyingRef,
  };
}

export type MuqsitStore = ReturnType<typeof useMuqsitStore>;

const MuqsitContext = createContext<MuqsitStore | null>(null);

export function MuqsitProvider({ children }: { children: ReactNode }) {
  const store = useMuqsitStore();
  return <MuqsitContext.Provider value={store}>{children}</MuqsitContext.Provider>;
}

export function useMuqsit(): MuqsitStore {
  const ctx = useContext(MuqsitContext);
  if (!ctx) throw new Error("useMuqsit must be used within a MuqsitProvider");
  return ctx;
}
