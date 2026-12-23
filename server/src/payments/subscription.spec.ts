import {
  addMonths,
  endOfDhakaDay,
  endsOnKey,
  extendEnd,
  GRACE_DAYS,
  subscriptionState,
} from './subscription';

const at = (iso: string) => new Date(iso);
const END = endOfDhakaDay('2027-01-31');
const state = (now: string, freeAccess = false) =>
  subscriptionState({ freeAccess, subscriptionEndsAt: END }, at(now));

describe('subscriptionState', () => {
  it('an end day is stored as the last instant of that Dhaka day', () => {
    expect(END.toISOString()).toBe('2027-01-31T17:59:59.999Z');
    expect(endsOnKey(END)).toBe('2027-01-31');
    expect(endsOnKey(null)).toBeNull();
  });

  it.each([
    ['long before', '2027-01-01T12:00:00+06:00', 'active', 0, 0],
    ['the end day, noon', '2027-01-31T12:00:00+06:00', 'active', 0, 0],
    ['the end day, last ms', '2027-01-31T23:59:59.999+06:00', 'active', 0, 0],
    ['one ms later', '2027-02-01T00:00:00+06:00', 'grace', 1, 5],
    ['day 1, last ms', '2027-02-01T23:59:59.999+06:00', 'grace', 1, 5],
    ['day 2', '2027-02-02T00:00:00+06:00', 'grace', 2, 4],
    ['day 5, last ms', '2027-02-05T23:59:59.999+06:00', 'grace', 5, 1],
    ['day 6, first ms', '2027-02-06T00:00:00+06:00', 'off', 6, 0],
    ['months later', '2027-06-01T12:00:00+06:00', 'off', 121, 0],
  ])('%s', (_l, now, name, daysPast, graceDaysLeft) => {
    expect(state(now)).toEqual({
      state: name,
      endsOn: '2027-01-31',
      daysPast,
      graceDaysLeft,
    });
  });

  it('the grace is five days', () => expect(GRACE_DAYS).toBe(5));

  it('⚕️ a Free account is never warned or turned off, however old its end day', () => {
    expect(state('2030-01-01T00:00:00Z', true)).toEqual({
      state: 'free',
      endsOn: '2027-01-31',
      daysPast: 0,
      graceDaysLeft: 0,
    });
  });

  it.each([[null], [undefined]])(
    '⚕️ an account with no end day (%s) is never warned or turned off',
    (subscriptionEndsAt) => {
      expect(
        subscriptionState(
          { freeAccess: false, subscriptionEndsAt },
          at('2030-01-01T00:00:00Z'),
        ),
      ).toEqual({ state: 'none', endsOn: null, daysPast: 0, graceDaysLeft: 0 });
    },
  );
});

describe('extending it', () => {
  it.each([
    ['2027-01-15', 1, '2027-02-15'],
    ['2027-01-31', 1, '2027-02-28'],
    ['2028-01-31', 1, '2028-02-29'],
    ['2027-08-31', 1, '2027-09-30'],
    ['2027-01-31', 2, '2027-03-31'],
    ['2026-12-23', 1, '2027-01-23'],
    ['2026-12-31', 12, '2027-12-31'],
    ['2028-02-29', 12, '2029-02-28'],
  ])('%s + %i month(s) = %s', (day, months, expected) => {
    expect(addMonths(day, months)).toBe(expected);
  });

  const now = at('2026-12-23T10:00:00+06:00');
  const extended = (end: string | null, months: number, when = now) =>
    endsOnKey(extendEnd(end ? endOfDhakaDay(end) : null, months, when));

  it('an end still to come is extended from itself: no paid day is lost', () => {
    expect(extended('2027-01-10', 3)).toBe('2027-04-10');
  });
  it('an end that has passed, or none, is extended from today', () => {
    expect(extended('2026-12-20', 1)).toBe('2027-01-23');
    expect(extended('2025-01-01', 1)).toBe('2027-01-23');
    expect(extended(null, 12)).toBe('2027-12-23');
  });
  it('an end that is today counts from today', () => {
    expect(extended('2026-12-23', 1)).toBe('2027-01-23');
  });
  it("today is Dhaka's, not UTC's", () => {
    // 19:00 UTC on the 23rd is 01:00 on the 24th in Dhaka.
    expect(extended(null, 1, at('2026-12-23T17:59:59.999Z'))).toBe(
      '2027-01-23',
    );
    expect(extended(null, 1, at('2026-12-23T18:00:00Z'))).toBe('2027-01-24');
  });
  it('is stored as the last instant of the new end day', () => {
    expect(extendEnd(null, 1, now).toISOString()).toBe(
      '2027-01-23T17:59:59.999Z',
    );
  });
});
