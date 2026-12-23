// The doctor's monthly subscription as the admin sets it (owner's sheet of
// 11/12/2026, answers of 23/12/2026): the dropdown (Free / 500 / 1000 / Other), the
// day the subscription ends, and the words asked before each change. One copy for
// the account list and the account's Profile settings. Pure: no React. Imports are
// relative because the cases are run by the doctor app's test runner
// (`client/src/lib/adminPayment.test.ts`), where "@/" is another folder.

import { isoToDdmmyyyy } from "./dateInput";
import { freeQuestion } from "./freeAccess";

export interface SubscriptionFacts {
  freeAccess: boolean;
  /** Taka per month; null = the admin has not set it. Kept while the account is Free. */
  monthlyFee: number | null;
  /** `yyyy-mm-dd`, the last day paid for; null = none recorded. */
  subscriptionEndsOn: string | null;
}

export interface SubscriptionQuestion { title: string; body: string; confirm: string; danger?: boolean }

// Days of daily warning after the end date before the account is turned off. The
// SERVER decides; this must equal `GRACE_DAYS` in server/src/payments/subscription.ts.
export const GRACE_DAYS = 5;

// ── The monthly fee ─────────────────────────────────────────────────────────
export const PRESET_FEES = [500, 1000] as const;
export const FEE_MAX = 1_000_000;
export const OTHER = "other";
const NOT_SET = "";

export interface FeeOption { value: string; label: string; disabled?: boolean }

/** What the dropdown shows as chosen, and everything it offers. "Not set" is there
 *  only while it is true, and cannot be chosen back. */
export function feeChoices(f: Pick<SubscriptionFacts, "freeAccess" | "monthlyFee">): { value: string; options: FeeOption[] } {
  const fixed: FeeOption[] = [{ value: "free", label: "Free" }, ...PRESET_FEES.map((n) => ({ value: String(n), label: String(n) }))];
  const other: FeeOption = { value: OTHER, label: "Other…" };
  if (f.freeAccess) return { value: "free", options: [...fixed, other] };
  if (f.monthlyFee == null) return { value: NOT_SET, options: [{ value: NOT_SET, label: "Not set", disabled: true }, ...fixed, other] };
  const value = String(f.monthlyFee);
  if (fixed.some((o) => o.value === value)) return { value, options: [...fixed, other] };
  return { value, options: [...fixed, { value, label: `${value} (other)` }, other] };
}

/** What is sent for a choice. Free leaves the stored fee as it is. */
export const feePatch = (fee: number | "free"): { freeAccess: boolean; monthlyFee?: number } =>
  fee === "free" ? { freeAccess: true } : { freeAccess: false, monthlyFee: fee };

export const FEE_PROBLEM = "Type a whole amount in taka, from 1 to 10,00,000. Digits only.";

/** A typed amount. Spaces around it, thousands commas and Bangla digits are read;
 *  anything that is not a whole amount is refused, never rounded. */
export function readFee(typed: string): { ok: true; value: number } | { ok: false; problem: string } {
  const s = typed.trim().replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));
  const digits = /^\d{1,3}(,\d{2,3})*,\d{3}$/.test(s) ? s.replace(/,/g, "") : s;
  const value = /^\d+$/.test(digits) ? Number(digits) : NaN;
  return value >= 1 && value <= FEE_MAX ? { ok: true, value } : { ok: false, problem: FEE_PROBLEM };
}

// ── The end date ────────────────────────────────────────────────────────────
const dayMs = (iso: string): number => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
};

/** Whole days from the end day to `today` (both `yyyy-mm-dd`); NaN if unreadable. */
export const daysPast = (endsOn: string, today: string): number => (dayMs(today) - dayMs(endsOn)) / 86_400_000;

/** The word beside a date that has passed: in the days of warning, or turned off. */
export function endedWord(endsOn: string, today: string): "ended" | "off" | null {
  const past = daysPast(endsOn, today);
  if (!(past > 0)) return null;
  return past > GRACE_DAYS ? "off" : "ended";
}

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
const TURNED_OFF = "the account is OFF for the doctor and their assistants until they pay or the date is changed. Nothing is deleted.";

// What an end date does to an account that is not Free.
function endEffect(endsOn: string | null, today: string): string {
  if (!endsOn) return "No end date is recorded: the doctor is not warned and the account is not turned off.";
  const past = daysPast(endsOn, today);
  const date = isoToDdmmyyyy(endsOn);
  if (past > GRACE_DAYS) return `The subscription ended on ${date}, more than ${GRACE_DAYS} days ago: ${TURNED_OFF}`;
  if (past > 0) return `The subscription ended on ${date}: the doctor is warned every day, and if they do not pay within ${days(GRACE_DAYS + 1 - past)} the account is turned off. Nothing is deleted.`;
  return `The subscription runs to the end of ${date}. After that the doctor is warned every day for ${GRACE_DAYS} days, then the account is turned off until they pay. Nothing is deleted.`;
}

const isOff = (endsOn: string | null, today: string) => !!endsOn && endedWord(endsOn, today) === "off";

/** Asked before a choice in the dropdown is saved. */
export function feeQuestion(name: string, now: SubscriptionFacts, fee: number | "free", today: string): SubscriptionQuestion {
  if (fee === "free") return freeQuestion(name);
  const price = "This is what the doctor pays for each month they renew on their Payment screen.";
  return {
    title: `Set ${name}'s monthly subscription to ${fee} taka?`,
    // Leaving Free brings back whatever the recorded end date does — which may be
    // to turn the account off at once.
    body: now.freeAccess ? `The account will no longer be free. ${price} ${endEffect(now.subscriptionEndsOn, today)}` : price,
    confirm: `Set to ${fee} taka`,
    danger: now.freeAccess && isOff(now.subscriptionEndsOn, today),
  };
}

/** Asked before an end date is saved; null = the date is cleared. */
export function endDateQuestion(name: string, now: SubscriptionFacts, endsOn: string | null, today: string): SubscriptionQuestion {
  const effect = now.freeAccess
    ? "This account is Free, so the date does nothing while it stays Free."
    : endEffect(endsOn, today);
  // Off with no fee: Renew cannot take a payment, so the doctor has no way back.
  const stuck = !now.freeAccess && now.monthlyFee == null && !!endsOn
    ? " No monthly subscription amount is set, so the doctor cannot renew until you set one."
    : "";
  return {
    title: endsOn ? `Set ${name}'s subscription to end on ${isoToDdmmyyyy(endsOn)}?` : `Clear ${name}'s subscription end date?`,
    body: effect + stuck,
    confirm: endsOn ? "Set end date" : "Clear date",
    danger: !now.freeAccess && isOff(endsOn, today),
  };
}

// ── Online payments (read only) ─────────────────────────────────────────────
export const paymentWhat = (p: { kind: string; months: number | null; sms: number | null }): string =>
  p.kind === "renew" ? `Renew · ${p.months ?? "—"} month${p.months === 1 ? "" : "s"}`
    : p.kind === "sms" ? `Buy SMS · ${p.sms ?? "—"} SMS`
      : p.kind;

const PAYMENT_STATUS: Record<string, string> = {
  paid: "Paid",
  pending: "Waiting for the gateway",
  failed: "Failed",
  cancelled: "Cancelled",
};
export const paymentStatus = (status: string): string => PAYMENT_STATUS[status] ?? status;
