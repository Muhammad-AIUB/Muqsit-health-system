// ═══════════════════════════════════════════════════════════
// Typed client for the Muqsit API (NestJS, server/).
//
// Auth: the API issues an httpOnly access cookie (short-lived) and an
// httpOnly refresh cookie (long-lived, scoped to /api/auth). Tokens are
// never readable from JavaScript, so XSS cannot steal a session. We send
// cookies on every request via `credentials: "include"`. On a 401 we try
// the refresh endpoint once before bouncing the user to /login.
// ═══════════════════════════════════════════════════════════

import { compressImage } from "./compressImage";
import type { AdviceScope, DrugAdvice } from "./rxDrugAdvice";
import type { PadStage } from "./opdPresence";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api";

// ── Types ───────────────────────────────────────────────────
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  displayName?: string | null;
  role: string;
  accountTier?: string;
  // The admin's "Free" mark: no monthly subscription is asked of this doctor.
  freeAccess?: boolean;
}

export interface AuthResponse {
  user: AuthUser;
}

export type Profession =
  | "doctor"
  | "intern_doctor"
  | "nurse"
  | "medical_technologist"
  | "computer_operator";

export interface RegisterInput {
  name: string;
  email: string;
  mobile: string;
  profession: Profession;
  registrationNo?: string;
  nidNo: string;
  designation: string;
  specialty: string;
  password: string;
  registrationCertUrl: string;
  nidFrontUrl: string;
  nidBackUrl: string;
  profilePictureUrl: string;
}

export interface MessageResponse {
  message: string;
  email?: string;
}

export interface Patient {
  id: string;
  name: string;
  hospitalId: string | null;
  bloodGroup: string | null;
  dob: string | null;
  age: number | null;
  // Calendar year the manual age was recorded — powers age auto-increment.
  ageAsOfYear: number | null;
  sex: string | null;
  ethnicity: string | null;
  religion: string | null;
  mobile: string | null;
  nid: string | null;
  spouseMobile: string | null;
  relativeMobile: string | null;
  relativeRelation: string | null;
  district: string | null;
  fullAddress: string | null;
  monthlyIncome: string | null;
  pictureUrl: string | null;
  tags: string[];
  watched: boolean;
  prescriptionImages: string[];
  reportImages: string[];
  // Small copies for the two galleries above — { [fullImageUrl]: thumbUrl }.
  // A URL with no entry falls back to the full image; every image stored before
  // this column has none, and nothing was migrated. Json column, so unknown at
  // this boundary — read it through `safeThumbMap`, never cast it.
  imageThumbs: unknown;
  // Fingerprint of the printed sheet behind the newest AUTO gallery snapshot
  // (lib/rxSnapshot.ts). Null when none has been filed.
  lastRxImageKey: string | null;
  hmDrugDates: Record<string, { sf: string; upto: string }> | null;
  hmSymptomDates: Record<string, { sf: string; upto: string }> | null;
  hmSelectedDrugs: string[];
  familyMembers: Array<{ name: string; mobile: string; nid: string; sex: string; relation: string; patientId?: string }>;
  investigationSummary: Array<{ date: string; category: string; test: string; value: string }>;
  // `by`: the practice doctor who wrote it, stamped by the server (31/10/2026);
  // entries from before that have none.
  onExaminationSummary: Array<{ date: string; text: string; by?: string; removedAt?: string; removedBy?: string }>;
  drugHistory: string[];
  incompleteRx: Record<string, unknown> | null;
  doctorId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PatientInput {
  name: string;
  hospitalId?: string | null;
  bloodGroup?: string | null;
  dob?: string | null;
  age?: number | null;
  ageAsOfYear?: number | null;
  sex?: string | null;
  ethnicity?: string | null;
  religion?: string | null;
  mobile?: string | null;
  nid?: string | null;
  spouseMobile?: string | null;
  relativeMobile?: string | null;
  relativeRelation?: string | null;
  district?: string | null;
  fullAddress?: string | null;
  monthlyIncome?: string | null;
  pictureUrl?: string | null;
  tags?: string[];
  watched?: boolean;
  prescriptionImages?: string[];
  reportImages?: string[];
  // Sent only in the same PATCH as the gallery it belongs to (see MuqsitContext).
  imageThumbs?: Record<string, string>;
  lastRxImageKey?: string;
  hmDrugDates?: Record<string, { sf: string; upto: string }>;
  hmSymptomDates?: Record<string, { sf: string; upto: string }>;
  hmSelectedDrugs?: string[];
  familyMembers?: Array<{ name: string; mobile: string; nid: string; sex: string; relation: string; patientId?: string }>;
  investigationSummary?: Array<{ date: string; category: string; test: string; value: string }>;
  onExaminationSummary?: Array<{ date: string; text: string; by?: string; removedAt?: string; removedBy?: string }>;
  drugHistory?: string[];
  incompleteRx?: Record<string, unknown> | null;
}

// A family-tree member matching a searched number (shown info-only in lookup).
export interface RelativeMatch {
  patientId: string;
  patientName: string;
  name: string;
  relation: string;
  sex: string;
  mobile: string;
}

// Create a NEW patient related to an EXISTING one, with reciprocal family links.
// `relation` is the new patient's role relative to the existing one (X is T's
// <relation>): son | daughter | spouse | father | mother | brother | sister.
export interface LinkPatientInput {
  existingId: string;
  name: string;
  relation: string;
  mobile?: string;
  sex?: string;
  hospitalId?: string;
  dob?: string;
  age?: number;
  ageAsOfYear?: number;
  fullAddress?: string;
}

export class ApiError extends Error {
  status: number;
  /** The server's `code`, where it gives one to tell two refusals of one status apart. */
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.name = "ApiError";
    if (code !== undefined) this.code = code;
  }
}

// ── Auth-failure listeners (used by AuthContext to clear state) ──
type AuthFailureListener = () => void;
const authFailureListeners = new Set<AuthFailureListener>();
export const onAuthFailure = (fn: AuthFailureListener): (() => void) => {
  authFailureListeners.add(fn);
  return () => authFailureListeners.delete(fn);
};

// ── The practice is turned off (its monthly subscription ended, 23/12/2026) ──
// Any request can be the one that is told so: 402 SUBSCRIPTION_OFF. The practice
// handed on is the one the REQUEST was sent for (null = the user's own account),
// not the one on screen when the answer lands.
type SubscriptionOffListener = (practiceId: string | null) => void;
const subscriptionOffListeners = new Set<SubscriptionOffListener>();
export const onSubscriptionOff = (fn: SubscriptionOffListener): (() => void) => {
  subscriptionOffListeners.add(fn);
  return () => { subscriptionOffListeners.delete(fn); };
};

// ── Active workstation ──────────────────────────────────────
// When the user is working inside a doctor they assist, every request carries
// that doctor's id (X-Workstation) so the API scopes data to that practice.
// Null = the user's own account (no header → unchanged behaviour).
let activeWorkstationId: string | null = null;
export const setActiveWorkstationId = (id: string | null): void => {
  activeWorkstationId = id;
};

// ── Active chamber (multi-chamber OPD, 01/11/2026) ──────────
// The chamber the user works in (`lib/chamber.ts` keeps the choice). Sent as
// `X-Chamber`; the server resolves it for the practice and answers 404 for one
// that is not the practice's. Null = no header = the default chamber.
let activeChamberId: string | null = null;
export const setActiveChamberId = (id: string | null): void => {
  activeChamberId = id;
};

// Endpoints where a 401 is meaningful in itself (bad credentials, or the
// refresh call itself) and must NOT trigger a silent-refresh retry. Note
// /auth/me is deliberately NOT here: an expired access cookie on /auth/me
// should refresh silently so a valid refresh cookie keeps the session alive
// across reloads (otherwise every reload after the access cookie expires
// would log the user out).
const NO_REFRESH_PATHS = [
  "/auth/login",
  "/auth/refresh",
  "/auth/register",
  "/auth/verify-email",
  "/auth/resend-otp",
  "/auth/forgot-password",
  "/auth/reset-password",
];
const skipRefresh = (path: string) => NO_REFRESH_PATHS.some((p) => path.startsWith(p));

// "refreshed" → got a new access cookie, retry the request.
// "rejected"  → server said the refresh token is invalid → real session loss.
// "unreachable" → network error (e.g. dev server restarting) → transient,
//                 keep the session; the next call will succeed once it's back.
type RefreshResult = "refreshed" | "rejected" | "unreachable";

// ── Single in-flight refresh promise so a burst of 401s doesn't kick off
// ── multiple parallel refresh calls (each of which would rotate the token).
let refreshInFlight: Promise<RefreshResult> | null = null;

async function attemptRefresh(): Promise<RefreshResult> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
      });
      return res.ok ? "refreshed" : "rejected";
    } catch {
      return "unreachable";
    } finally {
      // Allow the next refresh attempt only after this one settles.
      setTimeout(() => {
        refreshInFlight = null;
      }, 0);
    }
  })();
  return refreshInFlight;
}

// ── Core fetch wrapper ──────────────────────────────────────
async function apiFetch<T>(path: string, options: RequestInit = {}, retried = false): Promise<T> {
  // A multipart body (a file upload) names its own Content-Type, with the
  // boundary; setting JSON here would break it.
  const isForm = typeof FormData !== "undefined" && options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isForm ? {} : { "Content-Type": "application/json" }),
    ...(activeWorkstationId ? { "X-Workstation": activeWorkstationId } : {}),
    ...(activeChamberId ? { "X-Chamber": activeChamberId } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };

  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
    credentials: "include",
  });

  if (!res.ok) {
    // 401 on an authenticated request → access cookie likely expired. Try one
    // silent refresh, then retry the original request once. Only a definitive
    // "rejected" (the refresh token is invalid) drops the user — a transient
    // "unreachable" (dev server mid-restart) keeps the session so a code
    // change doesn't bounce the user to /login.
    if (res.status === 401 && !retried && !skipRefresh(path)) {
      const result = await attemptRefresh();
      if (result === "refreshed") return apiFetch<T>(path, options, true);
      if (result === "rejected") authFailureListeners.forEach((fn) => fn());
    }

    let message = `Request failed (${res.status})`;
    let code: string | undefined;
    try {
      const body = await res.json();
      if (body?.message) message = Array.isArray(body.message) ? body.message.join(", ") : body.message;
      if (typeof body?.code === "string") code = body.code;
    } catch {
      /* non-JSON error body */
    }
    if (res.status === 402 && code === "SUBSCRIPTION_OFF") {
      const practiceId = headers["X-Workstation"] ?? null;
      subscriptionOffListeners.forEach((fn) => fn(practiceId));
    }
    throw new ApiError(res.status, message, code);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

// ── Auth ────────────────────────────────────────────────────
export const authApi = {
  login: (identifier: string, password: string, remember: boolean) =>
    apiFetch<AuthResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier, password, remember }),
    }),
  register: (input: RegisterInput) =>
    apiFetch<MessageResponse>("/auth/register", { method: "POST", body: JSON.stringify(input) }),
  verifyEmail: (email: string, otp: string) =>
    apiFetch<MessageResponse>("/auth/verify-email", { method: "POST", body: JSON.stringify({ email, otp }) }),
  resendOtp: (email: string) =>
    apiFetch<MessageResponse>("/auth/resend-otp", { method: "POST", body: JSON.stringify({ email }) }),
  forgotPassword: (identifier: string) =>
    apiFetch<MessageResponse>("/auth/forgot-password", { method: "POST", body: JSON.stringify({ identifier }) }),
  resetPassword: (identifier: string, otp: string, password: string) =>
    apiFetch<MessageResponse>("/auth/reset-password", { method: "POST", body: JSON.stringify({ identifier, otp, password }) }),
  logout: () => apiFetch<void>("/auth/logout", { method: "POST" }),
  me: () => apiFetch<AuthUser>("/auth/me"),
};

// ── Profile (self-service) ──────────────────────────────────
export interface Chamber {
  id: string;
  address: string;
  mapLink: string | null;
  order: number;
}

export interface ChamberInput {
  id?: string;
  address: string;
  mapLink?: string;
}

export interface OtherCertificate {
  id: string;
  url: string;
  details: string | null;
  order: number;
}

export interface OtherCertificateInput {
  id?: string;
  url: string;
  details?: string;
}

export interface ProfileMe {
  id: string;
  email: string;
  name: string;
  displayName: string | null;
  role: string;
  mobile: string | null;
  profession: string | null;
  registrationNo: string | null;
  nidNo: string | null;
  designation: string | null;
  specialty: string | null;
  institutionCode: string | null;
  profilePictureUrl: string | null;
  registrationCertUrl: string | null;
  nidFrontUrl: string | null;
  nidBackUrl: string | null;
  otherCertificates: OtherCertificate[];
  emailVerified: boolean;
  approvalStatus: string;
  accountTier: string;
  chambers: Chamber[];
  favouriteInvestigations: string[];
  investigationUnitPrefs: Record<string, string>;
  fieldRecents: Record<string, string[]>;
  /** The doctor's own investigation groups. A Json column: read it through
   *  `safeGroups` (lib/investigationGroups), never directly. */
  investigationGroups?: unknown;
}

export interface ProfileUpdateInput {
  // Note: registrationNo and registrationCertUrl are NOT here — BMDC details
  // are admin-managed (the server's UpdateProfileDto also rejects them).
  displayName?: string;
  email?: string;
  mobile?: string;
  nidNo?: string;
  designation?: string;
  specialty?: string;
  profilePictureUrl?: string;
  nidFrontUrl?: string;
  nidBackUrl?: string;
  otherCertificates?: OtherCertificateInput[];
  chambers?: ChamberInput[];
  favouriteInvestigations?: string[];
  investigationUnitPrefs?: Record<string, string>;
  fieldRecents?: Record<string, string[]>;
  investigationGroups?: { name: string; tests: string[] }[];
}

export const usersApi = {
  me: () => apiFetch<ProfileMe>("/users/me"),
  update: (input: ProfileUpdateInput) =>
    apiFetch<ProfileMe>("/users/me", { method: "PATCH", body: JSON.stringify(input) }),
};

// ── Medicines search ────────────────────────────────────────
export interface MedicineHit {
  id: string;
  brandName: string;
  genericName: string | null;
  dosageForm: string | null;
  strength: string | null;
  company: string | null;
  priceRaw: string | null;
}

export const medicinesApi = {
  search: (q: string) =>
    apiFetch<MedicineHit[]>(`/medicines/search?q=${encodeURIComponent(q)}`),
  /** `#para`: the generics whose name holds this. */
  generics: (q: string) => apiFetch<string[]>(`/medicines/generics?q=${encodeURIComponent(q)}`),
  /** `#generic#company`: that exact generic's brands of the company. */
  brands: (generic: string, company: string) =>
    apiFetch<MedicineHit[]>(`/medicines/brands?generic=${encodeURIComponent(generic)}&company=${encodeURIComponent(company)}`),
  /** The medicine chart's rows for these brand words — `{ rows }`, read by `lib/monthlyCost.ts#readChartRows`, never trusted. */
  byBrand: (words: string[], abort?: AbortSignal) =>
    apiFetch<unknown>("/medicines/by-brand", { method: "POST", body: JSON.stringify({ words: words }), signal: abort }),
};

// ── Prescribing habits ("your usual dose") ──────────────────
// Learned from this doctor's own saved prescriptions and offered back in the
// ℞ pad's medicine dropdown. Every value below is echoed verbatim from a
// prescription the doctor already saved and printed — nothing is generated.
// Scoped server-side to the workstation doctor: a doctor never sees another
// doctor's habits.

/** One continuation (`>>>`) line of a tapering block. */
export interface RxHabitContLine {
  dose: string;
  food: string;
  duration: string;
}

export interface RxHabitItem {
  id: string;
  drugLabel: string;
  dose: string;
  food: string;
  duration: string;
  contLines: RxHabitContLine[];
  /** DISTINCT PATIENTS given this exact instruction — never a prescription count. */
  patientCount: number;
  lastUsedAt: string;
  pinned: boolean;
}

/** One medicine's suggestions: at most 3 shown, plus whatever is hidden. */
export interface RxHabitGroup {
  drugKey: string;
  drugLabel: string;
  /**
   * The medicine's generic name, resolved server-side from the `medicines`
   * catalogue and travelling on the SAME response as the suggestion.
   *
   * ⚕️ Safety field. Prescribing-alert rules are written against generics
   * (`entecavir`) while the ℞ line carries the brand ("Tablet. Barcavir
   * 0.5 mg"). Sending it with the suggestion means a slow or failed medicines
   * request can never cost a contraindication warning on the fast path.
   * Absent when the medicine is not in the catalogue — same as a hand-typed
   * brand, and never guessed.
   */
  generic?: string;
  items: RxHabitItem[];
  /** Hidden rows, so `N hidden — show` can put one back without a round trip. */
  hidden: RxHabitItem[];
  hiddenCount: number;
}

export const rxHabitsApi = {
  list: (q: string) =>
    apiFetch<RxHabitGroup[]>(`/rx-habits?q=${encodeURIComponent(q)}`),
  // The "Add Bulk Medicine" list: every medicine this doctor has prescribed,
  // each with its usual instruction. Typed `unknown` on purpose — it reaches
  // the ℞ pad, so `readBulkList` (lib/bulkMedicines.ts) reads it defensively.
  // Unlike `list`, the server answers a failure with an error, not `[]`.
  // `signal: abort` is written out, not `{ signal }`: the contract test reads
  // this file and takes only `name: value` options as ones it can read
  // (server/test/support/client-calls.ts).
  // `scope` "ipd": the IPD sheet's list — what the doctor ordered on the ward comes first.
  all: (abort?: AbortSignal, scope: "opd" | "ipd" = "opd") =>
    apiFetch<unknown>(`/rx-habits/all${scope === "ipd" ? "?for=ipd" : ""}`, { signal: abort }),
  // No remove(): the prescription record is never touched, so "deleting" a
  // suggestion means hiding it — and hiding is always reversible.
  setFlags: (id: string, flags: { hidden?: boolean; pinned?: boolean }) =>
    apiFetch<RxHabitItem>(`/rx-habits/${id}`, {
      method: "PATCH",
      body: JSON.stringify(flags),
    }),
};

// ── My personal note for this patient ───────────────────────
// PRIVATE to the signed-in user: the server keys it by the authenticated user,
// never the workstation doctor, so nobody else — assistant, owner or supervising
// doctor — can read it. `patientInfo` is frozen at the first save.
export interface PatientNoteInfo {
  name?: string;
  age?: string;
  sex?: string;
  address?: string;
  mobile?: string;
}
export interface PatientNote {
  patientInfo: PatientNoteInfo;
  html: string;
  updatedAt: string;
}
/** One piece of writing on the patient, as the caller may read it. */
export interface PatientNoteBlock {
  id: string;
  mine: boolean;
  /** Written before entries existed: saved through `save`. */
  earlier: boolean;
  anonymous: boolean;
  /** Both null for an anonymous entry: the server does not send them. */
  authorName: string | null;
  writtenAt: string | null;
  html: string;
}
export interface PatientNotesBundle { note: PatientNote | null; shared: boolean; blocks: PatientNoteBlock[] }
export const patientNotesApi = {
  /** What the caller may read, oldest first, and whether the caller has ticked sharing. */
  bundle: (patientId: string) =>
    apiFetch<PatientNotesBundle>(`/patient-notes/${encodeURIComponent(patientId)}`).then((r) => ({ note: r.note ?? null, shared: r.shared === true, blocks: Array.isArray(r.blocks) ? r.blocks : [] })),
  /** A new entry, or a change to one of the caller's own. The id is the browser's: sent twice, it is one entry. */
  saveEntry: (patientId: string, entryId: string, input: { html: string; anonymous: boolean; patientInfo: PatientNoteInfo }) =>
    apiFetch<PatientNoteBlock>(`/patient-notes/${encodeURIComponent(patientId)}/entries/${encodeURIComponent(entryId)}`, { method: "PUT", body: JSON.stringify(input) }),
  setSharing: (patientId: string, shared: boolean) =>
    apiFetch<{ shared: boolean }>(`/patient-notes/${encodeURIComponent(patientId)}/sharing`, { method: "PUT", body: JSON.stringify({ shared }) }),
  save: (patientId: string, input: { html: string; patientInfo: PatientNoteInfo }) =>
    apiFetch<PatientNote>(`/patient-notes/${encodeURIComponent(patientId)}`, { method: "PUT", body: JSON.stringify(input) }),
};

// ── Permissions and Imaging DICOM files of a patient (physician's sheet 07/11/2026) ──
// Kept in their own table (`PatientFile`), not on the Patient row: the galleries
// there are written by the editor's whole-record saves, these are one file at a
// time. Read: anyone who reaches the patient. Add / remove: the patient's own
// practice only (an assistant needs `pt.info`); a removal is soft on the server.
export type PatientFileKind = "permission" | "dicom";
export interface PatientFileRow {
  id: string;
  kind: PatientFileKind;
  name: string;
  fileDate: string; // dd/mm/yyyy
  url: string;
  size: number;
  addedByName: string | null;
  createdAt: string;
}
export const patientFilesApi = {
  list: (patientId: string, kind: PatientFileKind) =>
    apiFetch<PatientFileRow[]>(`/patients/${encodeURIComponent(patientId)}/files/${kind}`),
  upload: (patientId: string, kind: PatientFileKind, file: File | Blob, meta: { name?: string; fileDate?: string; fileName?: string }) => {
    const form = new FormData();
    // Text fields first, the file last — the server reads them as they stream.
    if (meta.name) form.append("name", meta.name);
    if (meta.fileDate) form.append("fileDate", meta.fileDate);
    form.append("file", file, meta.fileName ?? (file instanceof File ? file.name : "file"));
    return apiFetch<PatientFileRow>(`/patients/${encodeURIComponent(patientId)}/files/${kind}`, { method: "POST", body: form });
  },
  remove: (patientId: string, fileId: string) =>
    apiFetch<{ ok: true }>(`/patients/${encodeURIComponent(patientId)}/files/${encodeURIComponent(fileId)}`, { method: "DELETE" }),
};

// ── Revision Notes (physician's sheet, 18/10/2026, item 4) ────
// The SIGNED-IN user's own notebook — nobody else's, an assistant's included.
// A save names the copy it was written from (`baseUpdatedAt`, null for none);
// a save AND a read name the user whose notebook it is (`expectedUserId`). The
// server refuses (409) a save from any other copy, and either one for anyone
// but the session's own user — two tabs share one login cookie
// (`code: SIGNED_IN_USER_CHANGED`).
export interface RevisionNote { html: string; updatedAt: string }
export const revisionNotesApi = {
  get: (expectedUserId: string) =>
    apiFetch<{ note: RevisionNote | null }>(`/revision-notes?expectedUserId=${encodeURIComponent(expectedUserId)}`).then((r) => r.note),
  save: (input: { html: string; baseUpdatedAt: string | null; expectedUserId: string }) =>
    apiFetch<RevisionNote>("/revision-notes", { method: "PUT", body: JSON.stringify(input) }),
};

// ── Special advice per medicine / generic (℞ pad •••) ────────
// The doctor's own standing advice, written in the pad's ••• box. Doctor-scoped
// server-side (@WorkstationDoctorId); see lib/rxDrugAdvice.ts for how the lines
// reach the Advice section.
export const drugAdviceApi = {
  list: () => apiFetch<DrugAdvice[]>("/drug-advice"),
  /** Replace the advice for one medicine / generic (an empty list clears it). */
  save: (input: { scope: AdviceScope; label: string; lines: string[] }) =>
    apiFetch<DrugAdvice>("/drug-advice", { method: "PUT", body: JSON.stringify(input) }),
};

// ── Learned phrases (Advice + ℞ note lines) ─────────────────
// The free-text sibling of rxHabitsApi: lines this doctor has written before,
// offered back as they type. Doctor-scoped server-side (@WorkstationDoctorId).
export type PhraseSource = "advice" | "rxNote";

export interface DoctorPhrase {
  id: string;
  text: string;
  /** DISTINCT PATIENTS this phrase was written for, never prescriptions. */
  patientCount: number;
}

export const doctorPhrasesApi = {
  list: (source: PhraseSource, q: string) =>
    apiFetch<DoctorPhrase[]>(
      `/doctor-phrases?source=${encodeURIComponent(source)}&q=${encodeURIComponent(q)}`,
    ),
  // No remove(): the prescription the phrase was learned from is never touched,
  // so "deleting" a suggestion means hiding it — and hiding is reversible.
  setHidden: (id: string, hidden: boolean) =>
    apiFetch<DoctorPhrase>(`/doctor-phrases/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ hidden }),
    }),
};

// ── Prescription print layout ───────────────────────────────
export interface PrescriptionLayout {
  rxType: "opd" | "ipd";
  opdLayout: "single" | "extra";
  unit: "in" | "cm";
  totalHeight: string;
  totalWidth: string;
  leftMargin: string;
  rightMargin: string;
  headerHeight: string;
  footerHeight: string;
  headerSplit: boolean;
  headerAlign: "left" | "center" | "right";
  headerHtml: string;
  headerLeftHtml: string;
  headerRightHtml: string;
  footerHtml: string;
  bodySplit: string;
  bodyLeftTopMargin: string;
  bodyRightTopMargin: string;
  bodyBottomLine: boolean;
}

export type PrescriptionLayoutInput = Partial<PrescriptionLayout>;

export const prescriptionLayoutApi = {
  get: () => apiFetch<PrescriptionLayout>("/prescription-layout"),
  update: (input: PrescriptionLayoutInput) =>
    apiFetch<PrescriptionLayout>("/prescription-layout", { method: "PUT", body: JSON.stringify(input) }),
};

// ── OPD chambers (multi-chamber, 01/11/2026) ──
export interface OpdChamber {
  id: string;
  doctorId: string;
  name: string;
  address: string;
  isDefault: boolean;
}
export interface ChamberLayoutAnswer {
  chamberId: string;
  // The chamber's own print settings; null = the doctor's own print.
  layout: PrescriptionLayout | null;
}
export const chambersApi = {
  list: () => apiFetch<OpdChamber[]>("/chambers"),
  create: (input: { name: string; address?: string }) =>
    apiFetch<OpdChamber>("/chambers", { method: "POST", body: JSON.stringify(input) }),
  update: (id: string, input: { name?: string; address?: string }) =>
    apiFetch<OpdChamber>(`/chambers/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }),
  remove: (id: string) => apiFetch<{ id: string }>(`/chambers/${encodeURIComponent(id)}`, { method: "DELETE" }),
  layout: (id: string) => apiFetch<ChamberLayoutAnswer>(`/chambers/${encodeURIComponent(id)}/layout`),
  saveLayout: (id: string, input: PrescriptionLayoutInput) =>
    apiFetch<ChamberLayoutAnswer>(`/chambers/${encodeURIComponent(id)}/layout`, { method: "PUT", body: JSON.stringify(input) }),
  clearLayout: (id: string) =>
    apiFetch<ChamberLayoutAnswer>(`/chambers/${encodeURIComponent(id)}/layout`, { method: "DELETE" }),
};

// ── Prescription templates (OPD / IPD / custom), per doctor ──
export type TemplateCategory = "opd" | "ipd" | "custom";

export interface TemplateItem {
  drug: string;
  dose: string;
  duration: string;
  instruction: string;
  isNote?: boolean;
  /** Carried so prescribing alerts (written against generics) fire for template lines. */
  generic?: string;
  isCont?: boolean;
}

export interface RxTemplateRecord {
  id: string;
  category: TemplateCategory;
  name: string;
  items: TemplateItem[];
  /** Advice lines and Advised tests saved with the template (24/11/2026); [] for an older template. */
  advice: string[];
  adviceTest: string[];
  order: number;
  createdAt: string;
  updatedAt: string;
}

// ── Activity feed (real-time who-did-what log) ──────────────
export interface ActivityRecord {
  id: string;
  actorName: string;
  patientName: string | null;
  patientId: string | null;
  section: string;
  detail: string;
  action: "added" | "saved";
  imageUrl: string | null;
  createdAt: string;
}

export interface LogActivityInput {
  section: string;
  detail: string;
  patientName?: string;
  patientId?: string;
  action?: "added" | "saved";
  imageUrl?: string;
}

export const activityApi = {
  list: (limit = 50, patientId?: string) =>
    apiFetch<ActivityRecord[]>(`/activity?limit=${limit}${patientId ? `&patientId=${encodeURIComponent(patientId)}` : ""}`),
  log: (input: LogActivityInput) =>
    apiFetch<ActivityRecord>("/activity", { method: "POST", body: JSON.stringify(input) }),
};

// ── Workstations (practices the user can work in: own + assisted) ──
export interface Workstation {
  doctorId: string;
  name: string;
  role: "owner" | "assistant";
  permissions: string[]; // owner → [] (full access); assistant → granted keys
  // The PRACTICE's settings, set by the admin (Profile settings, 16/11/2026) and
  // sent by the workstation listing only. Absent (an older answer) reads as off.
  /** No MHS mark on this practice's screens and printed prescriptions; "By EXHORT" stays. */
  hideMhsLogo?: boolean;
  /** This practice works on its own patients only: no opening another doctor's patient by the patient's code. */
  isolated?: boolean;
}

export const workstationsApi = {
  list: () => apiFetch<Workstation[]>("/workstations"),
};

// ── Another practice's patient, opened with the patient's own code (16/11/2026) ──
// The doctor types the patient's mobile, the patient's phone gets a code, the
// doctor enters it. `search` shows only enough to tell people on one number apart.
export interface AccessCandidate { id: string; name: string; sex: string | null; age: number | null }
export interface AccessCodeSent { sentTo: string; expiresInSeconds: number; resendAfterSeconds: number }

export const patientAccessApi = {
  search: (mobile: string) =>
    apiFetch<{ isolated: boolean; patients: AccessCandidate[] }>(`/patient-access/search?mobile=${encodeURIComponent(mobile)}`),
  requestCode: (patientId: string) =>
    apiFetch<AccessCodeSent>(`/patient-access/${encodeURIComponent(patientId)}/code`, { method: "POST" }),
  verify: (patientId: string, code: string) =>
    apiFetch<{ ok: true; patientId: string }>(`/patient-access/${encodeURIComponent(patientId)}/verify`, { method: "POST", body: JSON.stringify({ code }) }),
};

// ── Active prescription draft (auto-saved editor state, one per doctor) ──
export interface PrescriptionDraftRecord {
  data: Record<string, unknown>;
}

export const prescriptionDraftApi = {
  get: () => apiFetch<PrescriptionDraftRecord>("/prescription-draft"),
  save: (data: Record<string, unknown>) =>
    apiFetch<PrescriptionDraftRecord>("/prescription-draft", {
      method: "PUT",
      body: JSON.stringify({ data }),
    }),
  clear: () => apiFetch<{ ok: true }>("/prescription-draft", { method: "DELETE" }),
};

export const templatesApi = {
  list: (category?: TemplateCategory) =>
    apiFetch<RxTemplateRecord[]>(`/prescription-templates${category ? `?category=${category}` : ""}`),
  create: (input: { category: TemplateCategory; name: string; items: TemplateItem[]; advice?: string[]; adviceTest?: string[] }) =>
    apiFetch<RxTemplateRecord>("/prescription-templates", { method: "POST", body: JSON.stringify(input) }),
  update: (id: string, input: { name?: string; items?: TemplateItem[]; advice?: string[]; adviceTest?: string[] }) =>
    apiFetch<RxTemplateRecord>(`/prescription-templates/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  remove: (id: string) =>
    apiFetch<{ id: string }>(`/prescription-templates/${id}`, { method: "DELETE" }),
};

// ── File upload (multipart → Cloudinary) ────────────────────
// `maxDim`/`quality` exist for ONE reason: the defaults were chosen for report
// and NID photos, which are printed text. A photographed paper order sheet is
// handwriting a dispenser has to read, and 1600px across an A4 page is roughly
// 135 dpi. Callers that hand a document to a human reader pass their own numbers
// (the analogue order-sheet panel uses 2400 / 0.9); everyone else keeps 1600 /
// 0.8 and is unaffected.
export async function uploadImage(
  file: File,
  // `onReady` is given the file as it is sent, for a caller that shows it itself.
  opts?: { maxDim?: number; quality?: number; onReady?: (sent: File) => void },
): Promise<string> {
  // Shrink large photos in the browser first — uploads get ~10x faster.
  const compressed = await compressImage(file, opts?.maxDim, opts?.quality);
  opts?.onReady?.(compressed);
  const form = new FormData();
  form.append("file", compressed);

  const res = await fetch(`${API_URL}/uploads/image`, {
    method: "POST",
    body: form,
    credentials: "include",
  });
  if (!res.ok) {
    let message = `Upload failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.message) message = Array.isArray(body.message) ? body.message.join(", ") : body.message;
    } catch {
      /* non-JSON */
    }
    throw new ApiError(res.status, message);
  }
  const { url } = (await res.json()) as { url: string };
  return url;
}

// ── Patients ────────────────────────────────────────────────
/** One opening of a patient's record. `practice` is the other practice's doctor,
 *  null when it was opened in the patient's own. */
export interface PatientView {
  id: string;
  at: string;
  name: string;
  practice: string | null;
}

export const patientsApi = {
  list: (search?: string) =>
    apiFetch<Patient[]>(`/patients${search ? `?search=${encodeURIComponent(search)}` : ""}`),
  watched: () => apiFetch<Patient[]>("/patients/watched"),
  // Every patient sharing a phone number (prescription mobile-lookup dropdown).
  byMobile: (mobile: string) =>
    apiFetch<Patient[]>(`/patients/by-mobile?mobile=${encodeURIComponent(mobile)}`),
  // Family-tree members (across patients) matching a number — info only.
  relativesByMobile: (mobile: string) =>
    apiFetch<RelativeMatch[]>(`/patients/relatives-by-mobile?mobile=${encodeURIComponent(mobile)}`),
  get: (id: string) => apiFetch<Patient>(`/patients/${id}`),
  // Who opened this patient's record, newest first. The patient's own doctor only (403).
  accessLog: (id: string) => apiFetch<PatientView[]>(`/patients/${id}/access-log`),
  link: (input: LinkPatientInput) =>
    apiFetch<{ newPatient: Patient; existing: Patient }>("/patients/link", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  create: (input: PatientInput) =>
    apiFetch<Patient>("/patients", { method: "POST", body: JSON.stringify(input) }),
  update: (id: string, input: Partial<PatientInput>) =>
    apiFetch<Patient>(`/patients/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  // ⚕️ A SUPERVISING practice's unprinted visit for this patient (null takes it
  // away) — what `incompleteRx` is for the owner's practice, which a
  // supervising doctor may never write. A read of the patient gives each
  // practice its own as `incompleteRx`.
  setSupervisedDraft: (id: string, data: Record<string, unknown> | null) =>
    apiFetch<{ ok: true }>(`/patients/${id}/supervised-draft`, { method: "PUT", body: JSON.stringify({ data: data }) }),
  // ⚕️ Lines ADDED to the patient's drug history ("+ Add medicine" after Save
  // & print, 19/10/2026), appended by the server to whatever the record holds —
  // never a whole list built here. Answers with the list as stored.
  appendDrugHistory: (id: string, entries: string[]) =>
    apiFetch<{ drugHistory: string[] }>(`/patients/${id}/drug-history`, { method: "POST", body: JSON.stringify({ entries: entries }) }),
  // ⚕️ ONE stored medicine's start date and durations put right (physician's
  // sheet, 07/11/2026): `replace` is the block — a medicine and its tapering
  // lines — exactly as stored, `replacement` the same lines with a new date and
  // new durations. The server finds the block by its text under the row's lock
  // and refuses any other change; 409 when it is no longer there. Answers with
  // the list as stored.
  replaceDrugHistoryBlock: (id: string, replace: string[], replacement: string[]) =>
    apiFetch<{ drugHistory: string[] }>(`/patients/${id}/drug-history`, { method: "PATCH", body: JSON.stringify({ replace: replace, replacement: replacement }) }),
  // ⚕️ On-examination findings of a saved visit, APPENDED by the server to the
  // patient's shared history with the author stamped there (physician's
  // sheets 28/10 + 31/10/2026). Answers with the history as stored.
  appendOnExamination: (id: string, entries: Array<{ date: string; text: string }>) =>
    apiFetch<{ onExaminationSummary: Array<{ date: string; text: string; by?: string }> }>(`/patients/${id}/on-examination`, { method: "POST", body: JSON.stringify({ entries: entries }) }),
  // ⚕️ A Disease / Surgical history entry of that shared history taken off
  // SOFTLY, or put back (the sidebar's Undo) — sheet 28/10/2026, item 7.
  removeHistoryEntry: (id: string, kind: "disease" | "surgical", text: string) =>
    apiFetch<{ onExaminationSummary: Array<{ date: string; text: string; by?: string; removedAt?: string; removedBy?: string }> }>(`/patients/${id}/on-examination/remove`, { method: "POST", body: JSON.stringify({ kind: kind, text: text }) }),
  restoreHistoryEntry: (id: string, kind: "disease" | "surgical", text: string) =>
    apiFetch<{ onExaminationSummary: Array<{ date: string; text: string; by?: string; removedAt?: string; removedBy?: string }> }>(`/patients/${id}/on-examination/restore`, { method: "POST", body: JSON.stringify({ kind: kind, text: text }) }),
  remove: (id: string) => apiFetch<{ id: string }>(`/patients/${id}`, { method: "DELETE" }),
};

// ── H/O drug hypersensitivity and High-Alert Medication (31/10/2026) ──
// A per-PATIENT list kept for life, read by every practice that reaches the
// patient. One entry is added at a time; removal is SOFT (the server keeps the
// row) and can be undone with `restore`. `editable` is whether the caller's
// practice may change that entry. See server/src/patient-drug-safety.
export interface DrugSafetyEntry {
  id: string;
  kind: "drug" | "text";
  /** kind "drug": the medicine as picked from the catalogue, or as typed. */
  brand: string;
  /** The catalogue's generic name, or null when none is known — never guessed. */
  generic: string | null;
  hypersensitive: boolean;
  highAlert: boolean;
  /** kind "text": the line as typed. */
  text: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  editable: boolean;
}
export interface DrugSafetyAddInput {
  kind: "drug" | "text";
  brand?: string;
  generic?: string;
  hypersensitive?: boolean;
  highAlert?: boolean;
  text?: string;
}
export interface DrugSafetyUpdateInput {
  hypersensitive?: boolean;
  highAlert?: boolean;
  text?: string;
}
export const drugSafetyApi = {
  /** Read by `lib/drugSafety.ts#readDrugSafetyList`, never trusted as it comes. */
  list: (patientId: string, abort?: AbortSignal) =>
    apiFetch<unknown>(`/patients/${encodeURIComponent(patientId)}/drug-safety`, { signal: abort }),
  add: (patientId: string, input: DrugSafetyAddInput) =>
    apiFetch<DrugSafetyEntry>(`/patients/${encodeURIComponent(patientId)}/drug-safety`, { method: "POST", body: JSON.stringify(input) }),
  update: (patientId: string, entryId: string, input: DrugSafetyUpdateInput) =>
    apiFetch<DrugSafetyEntry>(`/patients/${encodeURIComponent(patientId)}/drug-safety/${encodeURIComponent(entryId)}`, { method: "PATCH", body: JSON.stringify(input) }),
  /** A SOFT removal: the server keeps the row. */
  remove: (patientId: string, entryId: string) =>
    apiFetch<{ id: string }>(`/patients/${encodeURIComponent(patientId)}/drug-safety/${encodeURIComponent(entryId)}`, { method: "DELETE" }),
  restore: (patientId: string, entryId: string) =>
    apiFetch<DrugSafetyEntry>(`/patients/${encodeURIComponent(patientId)}/drug-safety/${encodeURIComponent(entryId)}/restore`, { method: "POST" }),
};

// ── Device mirroring (real-time multi-device sync, primary only) ─────
export const mirrorApi = {
  streamUrl: () => `${API_URL}/mirror/stream`,
  publish: (connId: string, type: string, payload: unknown) =>
    apiFetch<{ ok: boolean }>("/mirror/publish", {
      method: "POST",
      body: JSON.stringify({ connId, type, payload }),
    }),
};

// ── Per-patient team chat + supervising doctors (4.docx) ─────
export interface ChatMessage {
  id: string;
  patientId: string;
  authorId: string;
  authorName: string;
  body: string;
  attachmentUrl: string | null;
  createdAt: string;
  mine: boolean;
}

export interface SupervisorRecord {
  doctorId: string;
  name: string;
  email: string;
  createdAt?: string;
}

export interface SupervisedPatient {
  id: string;
  name: string;
  age: number | null;
  ageAsOfYear: number | null;
  dob: string | null;
  sex: string | null;
  mobile: string | null;
  hospitalId: string | null;
  ownerName: string;
}

export const patientChatApi = {
  list: (patientId: string) =>
    apiFetch<ChatMessage[]>(`/patients/${patientId}/chat`),
  send: (patientId: string, input: { body?: string; attachmentUrl?: string }) =>
    apiFetch<ChatMessage>(`/patients/${patientId}/chat`, { method: "POST", body: JSON.stringify(input) }),
  listSupervisors: (patientId: string) =>
    apiFetch<SupervisorRecord[]>(`/patients/${patientId}/supervisors`),
  addSupervisor: (patientId: string, identifier: string) =>
    apiFetch<SupervisorRecord>(`/patients/${patientId}/supervisors`, { method: "POST", body: JSON.stringify({ identifier }) }),
  removeSupervisor: (patientId: string, doctorId: string) =>
    apiFetch<{ doctorId: string }>(`/patients/${patientId}/supervisors/${doctorId}`, { method: "DELETE" }),
  supervised: () => apiFetch<SupervisedPatient[]>("/supervised"),
};

// ── Prescriptions ───────────────────────────────────────────
export interface RxItemInput {
  drug: string;
  dose: string;
  duration: string;
  instruction: string;
  order?: number;
  isNote?: boolean;
  sf?: string;
}

export interface PrescriptionInput {
  patientId: string;
  chiefComplaints?: string[];
  previousComplaints?: string[];
  history?: string[];
  investigation?: string[];
  drugHistory?: string[];
  onExamination?: string[];
  note?: string[];
  plan?: string[];
  provisionalDiagnosis?: string[];
  associatedIllness?: string[];
  finalDiagnosis?: string[];
  // "diagnosis<U+0001>note" pairs — the doctor's additional information beside a
  // Final diagnosis (`lib/finalDiagnosisNotes.ts`).
  finalDiagnosisNotes?: string[];
  advice?: string[];
  adviceTest?: string[];
  followUpNum?: string;
  followUpUnit?: string;
  followUpMandatory?: boolean;
  items: RxItemInput[];
}

export interface PrescriptionRecord extends PrescriptionInput {
  id: string;
  doctorId: string;
  createdAt: string;
}

export const prescriptionsApi = {
  create: (input: PrescriptionInput) =>
    apiFetch<PrescriptionRecord>("/prescriptions", { method: "POST", body: JSON.stringify(input) }),
  listByPatient: (patientId: string) =>
    apiFetch<PrescriptionRecord[]>(`/prescriptions?patientId=${encodeURIComponent(patientId)}`),
};

// ── OPD queue ───────────────────────────────────────────────
export interface OpdVisit {
  id: string;
  // The chamber it is queued in; null = the default chamber (01/11/2026).
  chamberId?: string | null;
  patientId: string | null;
  name: string;
  phone: string | null;
  age: number | null;
  gender: string | null;
  type: string;
  token: string;
  status: string;
  rxStatus: string | null;
  // The Dhaka day the visit is booked for (yyyy-mm-dd) and its place in that
  // day's queue. Null only on a row an older build wrote.
  queueDate: string | null;
  position: number | null;
  // Reception's marks (29/10/2026): when the patient was marked present (the
  // server's clock; null = not present) and the two flags.
  presentAt: string | null;
  criticallyIll: boolean;
  urgent: boolean;
  // Only on the queue's list: the patient's picture, and how far this practice's
  // parked visit has got today. A row answered by an add or a status change has
  // neither until the list is read again.
  pictureUrl?: string | null;
  padStage?: PadStage;
  createdAt: string;
}

export interface OpdPresenceInput {
  present?: boolean;
  criticallyIll?: boolean;
  urgent?: boolean;
}

export interface OpdVisitInput {
  name: string;
  patientId?: string;
  phone?: string;
  age?: number;
  gender?: string;
  type?: string;
  // The day to queue for, yyyy-mm-dd: today (the default) or a later day.
  date?: string;
}

// One day's chamber schedule (start, optional break, minutes per patient). The
// serial times are worked out from it (lib/opdSchedule.ts), never stored.
export interface OpdScheduleInput {
  date: string;
  startTime: string;
  breakStart: string | null;
  breakEnd: string | null;
  minutesPerPatient: number;
}

export interface OpdScheduleAnswer {
  day: string;
  startTime: string;
  breakStart: string | null;
  breakEnd: string | null;
  minutesPerPatient: number;
  // False while the day is showing an earlier day's (or the pre-set) values.
  saved: boolean;
}

export const opdApi = {
  // A day's queue, yyyy-mm-dd (default today), in the order shown.
  list: (date?: string) =>
    apiFetch<OpdVisit[]>(`/opd${date ? `?date=${encodeURIComponent(date)}` : ""}`),
  create: (input: OpdVisitInput) =>
    apiFetch<OpdVisit>("/opd", { method: "POST", body: JSON.stringify(input) }),
  setStatus: (id: string, status: "waiting" | "done") =>
    apiFetch<OpdVisit>(`/opd/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
  // One place up or down within the visit's day; answers that day's queue.
  move: (id: string, direction: "up" | "down") =>
    apiFetch<OpdVisit[]>(`/opd/${id}/move`, { method: "PATCH", body: JSON.stringify({ direction }) }),
  // Reception's marks on one visit (today's queue only).
  setPresence: (id: string, input: OpdPresenceInput) =>
    apiFetch<OpdVisit>(`/opd/${id}/presence`, { method: "PATCH", body: JSON.stringify(input) }),
  schedule: (date: string) =>
    apiFetch<OpdScheduleAnswer>(`/opd/schedule?date=${encodeURIComponent(date)}`),
  saveSchedule: (input: OpdScheduleInput) =>
    apiFetch<OpdScheduleAnswer>("/opd/schedule", { method: "PUT", body: JSON.stringify(input) }),
  // Flag a patient's queue entry incomplete / complete (upserts today's visit).
  setRxStatus: (input: { patientId: string; rxStatus: "incomplete" | "complete"; name?: string; phone?: string; age?: number; gender?: string }) =>
    apiFetch<OpdVisit>("/opd/rx-status", { method: "POST", body: JSON.stringify(input) }),
};

// ── SMS to a day's queue (2026-11-01) ───────────────────────
// The message is built on the SERVER, from the physician's samples; the client
// only shows it. `cost`, `costPerSegment`, `charged` and `balance` are numbers of
// SMS, not taka (owner, 11/12/2026 sheet).
export type SmsLanguage = "en" | "bn";

export interface SmsPlanRow {
  visitId: string;
  serial: number;
  name: string;
  /** As it will be sent (01XXXXXXXXX), or null when it cannot be. */
  mobile: string | null;
  /** The serial's time, minutes since midnight (the Print Queue's), or null. */
  minutes: number | null;
  message: string | null;
  encoding: "GSM-7" | "UCS-2" | null;
  segments: number;
  /** Why this patient is not sent one, in words; null when they are. */
  skip: string | null;
}

export interface SmsPlan {
  day: string;
  language: SmsLanguage;
  doctorName: string;
  /** The chamber whose queue this is (the X-Chamber this app sends; `id` null =
   *  the default chamber) and what the message calls it. */
  chamber: { id: string | null; name: string; address: string; text: string };
  problems: string[];
  rows: SmsPlanRow[];
  recipients: number;
  segments: number;
  cost: number;
  costPerSegment: number;
  balance: number;
  gatewayConfigured: boolean;
  canSend: boolean;
  signature: string;
}

export interface SmsSendResultRow {
  visitId: string;
  serial: number;
  name: string;
  mobile: string | null;
  message: string | null;
  segments: number;
  status: "sent" | "failed" | "skipped";
  detail: string;
}

export interface SmsSendAnswer {
  jobId: string;
  day: string;
  language: SmsLanguage;
  results: SmsSendResultRow[];
  sent: number;
  failed: number;
  skipped: number;
  charged: number;
  balance: number;
}

export const smsApi = {
  // Sends nothing and charges nothing.
  // The chamber is the one chosen on the OPD screen, sent as X-Chamber by apiFetch.
  preview: (input: { date: string; language: SmsLanguage }) =>
    apiFetch<SmsPlan>("/opd/sms/preview", { method: "POST", body: JSON.stringify(input) }),
  send: (input: { date: string; language: SmsLanguage; previewSignature: string; confirmRepeat?: boolean }) =>
    apiFetch<SmsSendAnswer>("/opd/sms/send", { method: "POST", body: JSON.stringify(input) }),
};

// ── Online payment and the monthly subscription (owner, 11/12/2026 sheet; 23/12/2026) ──
// Prices, dates and what a payment adds are the SERVER's; the client shows them.
// Money is whole taka.
export type SubscriptionStateName = "free" | "none" | "active" | "grace" | "off";

export interface PaymentSummary {
  gatewayConfigured: boolean;
  isOwner: boolean;
  freeAccess: boolean;
  /** Taka a month; null = the admin has not set it. */
  monthlyFee: number | null;
  subscription: {
    state: SubscriptionStateName;
    /** The last day of the subscription, yyyy-mm-dd; null = none recorded. */
    endsOn: string | null;
    daysPast: number;
    graceDaysLeft: number;
  };
  smsBalance: number;
  smsPerTaka: number;
  graceDays: number;
}

export type PaymentCheckoutInput =
  | { kind: "renew"; months: number }
  | { kind: "sms"; amount: number };

export interface PaymentCheckoutAnswer {
  id: string;
  /** The gateway's own page: the browser is sent there. */
  redirectUrl: string;
}

export interface PaymentAnswer {
  id: string;
  kind: "renew" | "sms";
  months: number | null;
  sms: number | null;
  amount: number;
  status: "pending" | "paid" | "failed" | "cancelled";
  failReason: string | null;
  paidAt: string | null;
  endsOn: string | null;
}

export const paymentsApi = {
  // Answered for an assistant too, and while the account is off.
  summary: () => apiFetch<PaymentSummary>("/payments/summary"),
  checkout: (input: PaymentCheckoutInput) =>
    apiFetch<PaymentCheckoutAnswer>("/payments/checkout", { method: "POST", body: JSON.stringify(input) }),
  // A payment still pending is asked about at the gateway before this answers.
  get: (id: string) => apiFetch<PaymentAnswer>(`/payments/${encodeURIComponent(id)}`),
};

// ── Statistics (Settings → Statistics, physician's sheet 11/11/2026) ──
// Read only. `chamber` is "all" (the total of every chamber) or a chamber's id;
// the server resolves it for the practice and answers 404 for any other.
export interface StatsDay { day: string; total: number; seen: number }
export interface StatsMonth { month: string; total: number; seen: number }
export interface StatsDays { month: string; days: StatsDay[] }
export interface StatsMonths { year: string; months: StatsMonth[] }
export interface StatsOverall {
  totalVisits: number;
  averageMonthly: number | null;
  averageDaily: number | null;
  thisMonth: number;
  previousMonth: number;
  firstSeenDay: string | null;
  days: number;
  months: number;
  /** The Dhaka day the server counted on — "this month" is this day's month. */
  today: string;
}
export interface StatsDiagnosis { name: string; patients: number }

export const statisticsApi = {
  days: (month: string, chamber: string) =>
    apiFetch<StatsDays>(`/statistics/visits/days?month=${encodeURIComponent(month)}&chamber=${encodeURIComponent(chamber)}`),
  months: (year: string, chamber: string) =>
    apiFetch<StatsMonths>(`/statistics/visits/months?year=${encodeURIComponent(year)}&chamber=${encodeURIComponent(chamber)}`),
  overall: (chamber: string) => apiFetch<StatsOverall>(`/statistics/visits/overall?chamber=${encodeURIComponent(chamber)}`),
  diseases: () => apiFetch<{ diagnoses: StatsDiagnosis[] }>("/statistics/diseases"),
};

// ── IPD ward ────────────────────────────────────────────────
// One "Follow Up" vitals/intake-output snapshot for an IPD admission.
export interface IpdFollowUp {
  bp?: string;          // blood pressure
  hr?: string;          // heart rate
  temp?: string;        // temperature
  spo2?: string;        // oxygen saturation
  urineOutput?: string;
  fluidIntake?: string; // fluid intake / given
  bloodSugar?: string;
  note?: string;        // specific note
}

// A saved follow-up snapshot carries the time it was recorded.
export interface IpdFollowUpEntry extends IpdFollowUp {
  ts: string; // ISO timestamp
}

// One photographed page of the ward's PAPER order sheet (the "analogue" order
// sheet). `id` and `addedAt` are assigned by the SERVER: the id is the handle
// every per-page route addresses, and a ward PC's clock is not something a
// clinical timestamp should depend on.
//
// Removal is SOFT. These are medico-legal documents, so "deleted" means
// `removedAt`/`removedBy` are stamped and the page stops being listed — the
// entry and the uploaded file both stay, and a page removed by mistake is
// recoverable after the Undo bar is long gone.
export interface IpdAnalogueSheet {
  id: string;
  url: string;         // full-resolution page (maxDim 2400)
  thumbUrl?: string;   // 400px copy for the grid; absent when that upload
                       // failed, and on anything stored before thumbnails
  addedAt: string;     // ISO, server-assigned
  addedBy?: string;    // user id
  label?: string;      // optional, doctor-typed, saved on blur
  removedAt?: string;
  removedBy?: string;
}

// Per-admission clinical sheet (IPD detail view). List sections are chip-lists
// (like the prescription page); the diagnosis column on the row is kept in sync.
//
// ⚠️ This object is written WHOLESALE — see `lib/ipdClinical.ts`. A key omitted
// from a save is deleted from the patient's record, so build the payload with
// `mergeIpdClinical`, never from the known fields alone.
export interface IpdClinical {
  diagnosis?: string[];
  // Shown as "Sign" on the ward sheet since 2026-08-15. The key keeps its
  // original name so admissions recorded before the rename still load.
  chiefComplaints?: string[];
  chiefComplaintsNotes?: Record<string, string>; // note box per complaint
  symptoms?: string[];
  symptomsNotes?: Record<string, string>;         // note box per symptom
  investigation?: string[];
  procedure?: string[];
  procedureNotes?: Record<string, string>;        // note box per procedure
  plan?: string[];
  adviceTests?: string[];
  followUps?: IpdFollowUpEntry[]; // timestamped log
  rxItems?: RxItemInput[];
  invImages?: Record<string, string>; // attached report images, keyed like the findings
  // Photographed pages of the paper order sheet, in upload order. Written by the
  // dedicated /ipd/:id/analogue routes, never by the whole-clinical PATCH.
  analogueSheets?: IpdAnalogueSheet[];
}

export interface IpdAdmission {
  id: string;
  patientId: string | null;
  bed: string;
  name: string;
  hospitalId: string | null;
  roomNo: string | null;
  // wardNo is the ward's NAME (what displays and prints). wardId links to the
  // practice's ward list, and so to that ward's team — null when the ward was
  // free-typed or predates the ward list.
  wardNo: string | null;
  wardId: string | null;
  floorBuilding: string | null;
  mobile: string | null;
  age: number | null;
  sex: string | null;
  diagnosis: string | null;
  status: string;
  clinical: IpdClinical | null;
  admittedAt: string;
}

export interface IpdAdmissionUpdateInput {
  bed?: string;
  name?: string;
  hospitalId?: string;
  roomNo?: string;
  wardNo?: string;
  wardId?: string | null;
  floorBuilding?: string;
  mobile?: string;
  diagnosis?: string;
  age?: number | null;
  sex?: string | null;
  clinical?: IpdClinical;
}

export interface IpdAdmissionInput {
  bed: string;
  name: string;
  patientId?: string;
  hospitalId?: string;
  roomNo?: string;
  wardNo?: string;
  wardId?: string | null;
  floorBuilding?: string;
  mobile?: string;
  diagnosis?: string;
  status?: string;
}

export interface IpdEventRecord {
  id: string;
  admissionId: string;
  author: string;
  role: string | null;
  note: string;
  reportUrl: string | null;
  createdAt: string;
}

export const ipdApi = {
  list: () => apiFetch<IpdAdmission[]>("/ipd"),
  create: (input: IpdAdmissionInput) =>
    apiFetch<IpdAdmission>("/ipd", { method: "POST", body: JSON.stringify(input) }),
  setStatus: (id: string, status: string) =>
    apiFetch<IpdAdmission>(`/ipd/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
  update: (id: string, input: IpdAdmissionUpdateInput) =>
    apiFetch<IpdAdmission>(`/ipd/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  events: (id: string) => apiFetch<IpdEventRecord[]>(`/ipd/${id}/events`),
  addEvent: (id: string, note: string, reportUrl?: string) =>
    apiFetch<IpdEventRecord>(`/ipd/${id}/events`, { method: "POST", body: JSON.stringify({ note, reportUrl }) }),

  // Paper order-sheet pages. Per-page on purpose — `update` above replaces the
  // whole clinical sheet, so uploading through it would both carry the editor's
  // half-typed fields along and let two devices overwrite each other's pages.
  // Each call returns the updated admission, so the caller never has to guess
  // what the server made of it. The server assigns `id` and `addedAt`.
  analogue: {
    add: (id: string, sheets: { url: string; thumbUrl?: string; label?: string }[]) =>
      apiFetch<IpdAdmission>(`/ipd/${id}/analogue`, { method: "POST", body: JSON.stringify({ sheets }) }),
    setLabel: (id: string, sheetId: string, label: string) =>
      apiFetch<IpdAdmission>(`/ipd/${id}/analogue/${sheetId}`, { method: "PATCH", body: JSON.stringify({ label }) }),
    remove: (id: string, sheetId: string) =>
      apiFetch<IpdAdmission>(`/ipd/${id}/analogue/${sheetId}`, { method: "DELETE" }),
    restore: (id: string, sheetId: string) =>
      apiFetch<IpdAdmission>(`/ipd/${id}/analogue/${sheetId}/restore`, { method: "POST" }),
  },
};

// ── Assistants & RBAC ───────────────────────────────────────
export interface AssistantRecord {
  id: string;
  assistantId: string;
  name: string;
  email: string;
  mobile: string | null;
  profession: string | null;
  status: "active" | "suspended";
  permissions: string[];
}

export interface AssistantCandidate {
  id: string;
  name: string;
  email: string;
  mobile: string | null;
  profession: string | null;
}

export const assistantsApi = {
  list: () => apiFetch<AssistantRecord[]>("/assistants"),
  search: (q: string) =>
    apiFetch<AssistantCandidate[]>(`/assistants/search?q=${encodeURIComponent(q)}`),
  getDefaults: () => apiFetch<{ permissions: string[] }>("/assistants/defaults"),
  setDefaults: (permissions: string[]) =>
    apiFetch<{ permissions: string[]; updatedAssistants: number }>("/assistants/defaults", { method: "PUT", body: JSON.stringify({ permissions }) }),
  add: (assistantId: string) =>
    apiFetch<AssistantRecord>("/assistants", { method: "POST", body: JSON.stringify({ assistantId }) }),
  update: (id: string, input: { permissions?: string[]; status?: "active" | "suspended" }) =>
    apiFetch<AssistantRecord>(`/assistants/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  remove: (id: string) =>
    apiFetch<{ id: string }>(`/assistants/${id}`, { method: "DELETE" }),
};

// ── IPD wards and their teams ───────────────────────────────
export interface IpdTeamMember {
  id: string;
  userId: string;
  name: string;
  email: string;
  mobile: string | null;
  profession: string | null;
  accountTier: string;
  status: "active" | "suspended" | string;
  permissions: string[];
}

export interface Ward {
  id: string;
  name: string;
  members: IpdTeamMember[];
  /** Admissions currently linked to this ward. */
  admissionCount: number;
}

/** A registered user who can be put on a team — `id` is the USER id. */
export interface WardCandidate {
  id: string;
  name: string;
  email: string;
  mobile: string | null;
  profession: string | null;
  accountTier: string;
}

// Every mutation returns the whole ward, so the caller never has to stitch a
// member list back together and can't render a half-updated team.
export const wardsApi = {
  list: () => apiFetch<Ward[]>("/wards"),
  create: (name: string) =>
    apiFetch<Ward>("/wards", { method: "POST", body: JSON.stringify({ name }) }),
  rename: (id: string, name: string) =>
    apiFetch<Ward>(`/wards/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  remove: (id: string) =>
    apiFetch<{ id: string; unlinkedAdmissions: number }>(`/wards/${id}`, { method: "DELETE" }),
  search: (wardId: string, q: string) =>
    apiFetch<WardCandidate[]>(`/wards/${wardId}/search?q=${encodeURIComponent(q)}`),
  addMember: (wardId: string, userId: string, permissions?: string[]) =>
    apiFetch<Ward>(`/wards/${wardId}/members`, { method: "POST", body: JSON.stringify({ userId, permissions }) }),
  updateMember: (wardId: string, memberId: string, input: { permissions?: string[]; status?: "active" | "suspended" }) =>
    apiFetch<Ward>(`/wards/${wardId}/members/${memberId}`, { method: "PATCH", body: JSON.stringify(input) }),
  removeMember: (wardId: string, memberId: string) =>
    apiFetch<Ward>(`/wards/${wardId}/members/${memberId}`, { method: "DELETE" }),
};

// ── Research companion ──────────────────────────────────────
export interface ResearchHit {
  id: string;
  name: string;
  age: number | null;
  sex: string | null;
  mobile: string | null;
  tags: string[];
  diseases: string[];
}

export const researchApi = {
  search: (q: string) => apiFetch<ResearchHit[]>(`/research/patients?q=${encodeURIComponent(q)}`),
};
