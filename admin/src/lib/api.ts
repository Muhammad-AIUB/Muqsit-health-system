// ═══════════════════════════════════════════════════════════
// Typed client for the Muqsit API — admin dashboard.
//
// Auth mirrors the main client: the API issues httpOnly access + refresh
// cookies (never readable from JS), sent on every request via
// `credentials: "include"`. On a 401 we try one silent refresh; only when the
// server REFUSES it are the listeners told (which drop the user → login screen).
// ═══════════════════════════════════════════════════════════

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: string;
}

export interface AuthResponse {
  user: AuthUser;
}

export interface Registration {
  id: string;
  email: string;
  name: string;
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
  emailVerified: boolean;
  approvalStatus: string;
  rejectionReason: string | null;
  accountTier: string;
  // Non-null → the account is in Trash (soft-deleted).
  deletedAt: string | null;
  // Profile settings (16/11/2026): see `DoctorSettings`.
  isolated: boolean;
  hideMhsLogo: boolean;
  freeAccess: boolean;
  monthlyFee: number | null;
  subscriptionEndsOn: string | null;
  createdAt: string;
  updatedAt: string;
  // Only populated by getRegistration(id) (the View-details print page).
  otherCertificates?: { id: string; url: string; details: string | null }[];
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "ApiError";
  }
}

// ── Auth-failure listeners (the page subscribes to drop the user) ──
type AuthFailureListener = () => void;
const authFailureListeners = new Set<AuthFailureListener>();
export const onAuthFailure = (fn: AuthFailureListener): (() => void) => {
  authFailureListeners.add(fn);
  return () => authFailureListeners.delete(fn);
};

// "refreshed"   → a new access cookie; send the request again.
// "rejected"    → the server refused the refresh token (401/403): the session is over.
// "unreachable" → no answer about the session: no network, or a 5xx/429 (the API
//                 restarting behind the proxy, the rate limit). The session is kept.
type RefreshResult = "refreshed" | "rejected" | "unreachable";

/** Did the server say that this session is over — as opposed to not answering? */
export const isSignedOut = (e: unknown): boolean => e instanceof ApiError && (e.status === 401 || e.status === 403);

// ── Single in-flight refresh so a burst of 401s triggers one refresh. ──
let refreshInFlight: Promise<RefreshResult> | null = null;

async function attemptRefresh(): Promise<RefreshResult> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, { method: "POST", credentials: "include" });
      if (res.ok) return "refreshed";
      return res.status === 401 || res.status === 403 ? "rejected" : "unreachable";
    } catch {
      return "unreachable";
    } finally {
      setTimeout(() => {
        refreshInFlight = null;
      }, 0);
    }
  })();
  return refreshInFlight;
}

// Where a 401 is the answer itself (wrong credentials, a refused refresh). /auth/me is
// NOT here: on a reload after the access cookie has expired it must renew the session
// (the doctor app's rule, client/src/lib/api.ts).
const NO_REFRESH_PATHS = ["/auth/login", "/auth/refresh", "/auth/logout"];

async function apiFetch<T>(path: string, options: RequestInit = {}, retried = false): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };

  const res = await fetch(`${API_URL}${path}`, { ...options, headers, credentials: "include" });

  if (!res.ok) {
    // 401 on a signed-in request → access cookie expired. Try one silent
    // refresh, then retry once. Only a refused refresh notifies the listeners, so
    // the dashboard drops the user back to the sign-in screen.
    if (res.status === 401 && !retried && !NO_REFRESH_PATHS.includes(path)) {
      const result = await attemptRefresh();
      if (result === "refreshed") return apiFetch<T>(path, options, true);
      // Not an ApiError: the screens then say their own "check your internet
      // connection" words, not the "Unauthorized" of the first answer.
      if (result === "unreachable") throw new Error("The session could not be renewed: the server was not reached.");
      authFailureListeners.forEach((fn) => fn());
    }

    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.message) message = Array.isArray(body.message) ? body.message.join(", ") : body.message;
    } catch {
      /* non-JSON */
    }
    throw new ApiError(res.status, message);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

// A payment through the gateway (EPS), newest first, at most 200. The server applies
// a paid one by itself (SMS added, or the subscription extended).
export interface OnlinePaymentRow {
  id: string;
  doctorId: string;
  kind: "renew" | "sms" | string;
  months: number | null;
  sms: number | null;
  /** Taka. */
  amount: number;
  status: "pending" | "paid" | "failed" | "cancelled" | string;
  failReason: string | null;
  createdAt: string;
  paidAt: string | null;
  doctor: { id: string; name: string; displayName: string | null; email: string; mobile: string | null } | null;
}

// A doctor's request made by hand, from before the gateway: the admin credits the
// doctor's SMS wallet after the payment has come in. Doctors make no new ones.
export interface PaymentRequestRow {
  id: string;
  doctorId: string;
  kind: "sms" | "renew" | string;
  quantity: number | null;
  amount: number | null;
  note: string | null;
  status: "pending" | "credited" | "rejected" | string;
  credited: number | null;
  adminNote: string | null;
  handledAt: string | null;
  createdAt: string;
  doctor: { id: string; name: string; displayName: string | null; email: string; mobile: string | null } | null;
  /** The wallet: a number of SMS (it was taka until 23/12/2026). */
  balance: number;
}

// Account → Profile settings (physician's sheet, 16/11/2026): the two switches,
// and the monthly subscription (also set from the account list).
export interface DoctorSettings {
  /** This practice works on its own patients only — no opening another doctor's
   *  patient with the patient's code, and none of its own opened that way. */
  isolated: boolean;
  /** The practice's screens and printed prescriptions leave the MHS mark off. */
  hideMhsLogo: boolean;
  /** No monthly subscription is asked of this doctor, in whichever tier they are. */
  freeAccess: boolean;
  /** Taka per month (1–1,000,000); null = not set. Kept, unused, while `freeAccess`. */
  monthlyFee: number | null;
  /** The last day paid for, `yyyy-mm-dd`; null = none recorded (never turned off). */
  subscriptionEndsOn: string | null;
}

// Account → Profile settings → Point system: ten criteria, a whole number 1–10
// each. A criterion the admin has not scored is absent from `scores`.
export interface PointScoresAnswer {
  criteria: { key: string; label: string }[];
  scores: Record<string, number>;
  updatedAt: string | null;
}

const enc = encodeURIComponent;

export const adminApi = {
  login: (email: string, password: string) =>
    apiFetch<AuthResponse>("/auth/login", { method: "POST", body: JSON.stringify({ identifier: email, password }) }),
  logout: () => apiFetch<void>("/auth/logout", { method: "POST" }),
  me: () => apiFetch<AuthUser>("/auth/me"),
  listRegistrations: (status?: string) =>
    apiFetch<Registration[]>(`/admin/registrations${status ? `?status=${encodeURIComponent(status)}` : ""}`),
  getRegistration: (id: string) =>
    apiFetch<Registration>(`/admin/registrations/${id}`),
  approve: (id: string) =>
    apiFetch<Registration>(`/admin/registrations/${id}/approve`, { method: "PATCH" }),
  reject: (id: string, reason: string) =>
    apiFetch<Registration>(`/admin/registrations/${id}/reject`, { method: "PATCH", body: JSON.stringify({ reason }) }),
  suspend: (id: string) =>
    apiFetch<Registration>(`/admin/registrations/${id}/suspend`, { method: "PATCH" }),
  setTier: (id: string, tier: "primary" | "secondary" | "premium") =>
    apiFetch<Registration>(`/admin/registrations/${id}/tier`, { method: "PATCH", body: JSON.stringify({ tier }) }),
  // Soft-delete → Trash (recoverable).
  softDelete: (id: string) =>
    apiFetch<Registration>(`/admin/registrations/${id}`, { method: "DELETE" }),
  // Permanent delete from Trash.
  hardDelete: (id: string) =>
    apiFetch<{ deleted: true }>(`/admin/registrations/${id}/permanent`, { method: "DELETE" }),
  // Force-logout: revokes every active refresh token for the user, so their
  // next silent refresh fails and they fall through to /login.
  revokeSessions: (id: string) =>
    apiFetch<{ revoked: number }>(`/admin/users/${id}/revoke-sessions`, { method: "POST" }),
  onlinePayments: () => apiFetch<OnlinePaymentRow[]>("/admin/payments"),
  // The server asks the gateway again and applies the payment if it was really paid.
  recheckPayment: (id: string) =>
    apiFetch<OnlinePaymentRow>(`/admin/payments/${enc(id)}/recheck`, { method: "POST" }),
  paymentRequests: (status?: string) =>
    apiFetch<PaymentRequestRow[]>(`/admin/payment-requests${status ? `?status=${encodeURIComponent(status)}` : ""}`),
  // One transaction on the server: wallet + ledger + request. Pressed twice → 409.
  creditPaymentRequest: (id: string, credit?: number) =>
    apiFetch<PaymentRequestRow>(`/admin/payment-requests/${id}/credit`, { method: "PATCH", body: JSON.stringify(credit ? { credit } : {}) }),
  rejectPaymentRequest: (id: string) =>
    apiFetch<PaymentRequestRow>(`/admin/payment-requests/${id}/reject`, { method: "PATCH", body: JSON.stringify({}) }),

  // ── Account → Profile settings ──
  getSettings: (id: string) => apiFetch<DoctorSettings>(`/admin/users/${enc(id)}/settings`),
  // Any of them; one that is not sent stays as it is.
  updateSettings: (id: string, patch: Partial<DoctorSettings>) =>
    apiFetch<DoctorSettings>(`/admin/users/${enc(id)}/settings`, { method: "PATCH", body: JSON.stringify(patch) }),
  getPointScores: (id: string) => apiFetch<PointScoresAnswer>(`/admin/users/${enc(id)}/point-scores`),
  // The WHOLE set: a criterion sent as null is cleared.
  savePointScores: (id: string, scores: Record<string, number | null>) =>
    apiFetch<PointScoresAnswer>(`/admin/users/${enc(id)}/point-scores`, { method: "PUT", body: JSON.stringify({ scores }) }),

  // ── Account → Dr's patient data: the doctor's Statistics, read only. Each
  //    answer is `unknown` here and checked by `lib/statistics.ts#read…` before it is drawn. ──
  statChambers: (id: string) => apiFetch<unknown>(`/admin/users/${enc(id)}/statistics/chambers`),
  statDays: (id: string, month: string, chamber: string) =>
    apiFetch<unknown>(`/admin/users/${enc(id)}/statistics/visits/days?month=${enc(month)}&chamber=${enc(chamber)}`),
  statMonths: (id: string, year: string, chamber: string) =>
    apiFetch<unknown>(`/admin/users/${enc(id)}/statistics/visits/months?year=${enc(year)}&chamber=${enc(chamber)}`),
  statOverall: (id: string, chamber: string) =>
    apiFetch<unknown>(`/admin/users/${enc(id)}/statistics/visits/overall?chamber=${enc(chamber)}`),
  statDiseases: (id: string) => apiFetch<unknown>(`/admin/users/${enc(id)}/statistics/diseases`),
};

export const PROFESSION_LABELS: Record<string, string> = {
  doctor: "Doctor",
  intern_doctor: "Intern doctor",
  nurse: "Nurse",
  medical_technologist: "Medical technologist",
  computer_operator: "Computer operator",
};
