import { dhakaDayKey, dhakaDayStart } from '../opd/dhaka-day';

// The doctor's monthly subscription, from its END DAY (owner, 11/12/2026 sheet
// and 23/12/2026: "subscription end haoar por protidin warning dibe 5din er
// moddhe pay na korle off hoa jabe"). Pure: `now` is always passed in.
//
// - The end day is a Dhaka calendar day; the account works through all of it.
// - A Free account, and one with no end day recorded, is never warned and never
//   turned off — every account that existed on 23/12/2026 is one or the other.

/** Days after the end day on which the account still works, with a warning. */
export const GRACE_DAYS = 5;
export const MAX_RENEW_MONTHS = 12;

const DAY_MS = 24 * 60 * 60 * 1000;

export type SubscriptionStateName =
  | 'free'
  | 'none'
  | 'active'
  | 'grace'
  | 'off';

export interface SubscriptionFacts {
  freeAccess?: boolean | null;
  subscriptionEndsAt?: Date | null;
}

export interface SubscriptionState {
  state: SubscriptionStateName;
  /** `yyyy-mm-dd`, or null when none is recorded. */
  endsOn: string | null;
  /** Whole Dhaka days since the end day; 0 while it has not passed. */
  daysPast: number;
  /** Days left to pay, today included; 0 outside the grace days. */
  graceDaysLeft: number;
}

/** The end day as `yyyy-mm-dd`, or null. */
export function endsOnKey(endsAt: Date | null | undefined): string | null {
  return endsAt ? dhakaDayKey(endsAt) : null;
}

/** How an end day is stored: that Dhaka day's last instant. */
export function endOfDhakaDay(day: string): Date {
  return new Date(dhakaDayStart(day).getTime() + DAY_MS - 1);
}

function dayNumber(day: string): number {
  return Math.round(dhakaDayStart(day).getTime() / DAY_MS);
}

export function subscriptionState(
  facts: SubscriptionFacts,
  now: Date,
): SubscriptionState {
  const endsOn = endsOnKey(facts.subscriptionEndsAt);
  const plain = (state: SubscriptionStateName, daysPast = 0) => ({
    state,
    endsOn,
    daysPast,
    graceDaysLeft: 0,
  });
  if (facts.freeAccess) return plain('free');
  if (!endsOn) return plain('none');
  const daysPast = dayNumber(dhakaDayKey(now)) - dayNumber(endsOn);
  if (daysPast <= 0) return plain('active');
  if (daysPast > GRACE_DAYS) return plain('off', daysPast);
  return {
    state: 'grace',
    endsOn,
    daysPast,
    graceDaysLeft: GRACE_DAYS + 1 - daysPast,
  };
}

/** The same day `months` calendar months on; a day that month lacks is its last (31 Jan → 28 Feb). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay)))
    .toISOString()
    .slice(0, 10);
}

/** The new end after paying for `months`: counted from the later of today and the current end day. */
export function extendEnd(
  current: Date | null | undefined,
  months: number,
  now: Date,
): Date {
  const today = dhakaDayKey(now);
  const end = endsOnKey(current);
  return endOfDhakaDay(addMonths(end && end > today ? end : today, months));
}
