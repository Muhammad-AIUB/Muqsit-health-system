import { describe, expect, it } from "vitest";
import * as client from "./dateInput";
import * as admin from "../../../admin/src/lib/dateInput";
import {
  daysPast, endDateQuestion, endedWord, feeChoices, feePatch, feeQuestion, GRACE_DAYS, paymentStatus, paymentWhat, readFee,
} from "../../../admin/src/lib/subscription";

// The admin console has no test runner (see adminCopies.test.ts): its monthly
// subscription helpers (owner's sheet, 11/12/2026) and its copy of the typed-date
// reader are held here.

const TODAY = "2026-12-23";
const paid = { freeAccess: false, monthlyFee: 500, subscriptionEndsOn: null };

describe("admin copy of the typed-date reader", () => {
  it("reads every entry exactly as the doctor app does", () => {
    const now = new Date(2026, 11, 23);
    const typed = ["", " ", "310127", "31/01/2027", "31-1-27", "31.01.2027", "31012027", "31/02/2027", "31/04/2027", "01/13/2027", "03/03/998", "01/01/2200", "030398", "abc", "1/2", "231226", "241226", "010135"];
    for (const t of typed) for (const years of [undefined, 0, 5]) {
      expect(admin.parseDateInput(t, years, now)).toEqual(client.parseDateInput(t, years, now));
    }
    for (const s of ["2027-01-31", "", "junk"]) expect(admin.isoToDdmmyyyy(s)).toBe(client.isoToDdmmyyyy(s));
  });
});

describe("the monthly subscription dropdown", () => {
  const labels = (f: Parameters<typeof feeChoices>[0]) => feeChoices(f).options.map((o) => o.label);

  it("shows the account's current choice", () => {
    expect(feeChoices({ freeAccess: true, monthlyFee: 750 }).value).toBe("free");
    expect(feeChoices({ freeAccess: false, monthlyFee: 1000 }).value).toBe("1000");
    expect(labels({ freeAccess: false, monthlyFee: 500 })).toEqual(["Free", "500", "1000", "Other…"]);
    expect(feeChoices({ freeAccess: false, monthlyFee: 750 }).value).toBe("750");
    expect(labels({ freeAccess: false, monthlyFee: 750 })).toEqual(["Free", "500", "1000", "750 (other)", "Other…"]);
  });

  it("'Not set' is shown while it is true and cannot be chosen", () => {
    const c = feeChoices({ freeAccess: false, monthlyFee: null });
    expect(c.options.find((o) => o.value === c.value)).toEqual({ value: "", label: "Not set", disabled: true });
    expect(labels({ freeAccess: true, monthlyFee: null })).not.toContain("Not set");
  });

  it("sends what the contract says; Free does not touch the stored fee", () => {
    expect(feePatch("free")).toEqual({ freeAccess: true });
    expect(feePatch(750)).toEqual({ freeAccess: false, monthlyFee: 750 });
  });

  it.each([["750", 750], [" 750 ", 750], ["1,500", 1500], ["10,00,000", 1_000_000], ["1,000,000", 1_000_000], ["০৭৫০", 750], ["1", 1]])("%j is %d taka", (t, value) =>
    expect(readFee(t)).toEqual({ ok: true, value }));
  it.each([[""], ["0"], ["-5"], ["7.5"], ["7,5"], ["1000001"], ["500 taka"], ["1e3"], ["5 00"]])("%j is refused, not rounded", (t) =>
    expect(readFee(t).ok).toBe(false));
});

describe("the day the subscription ends", () => {
  it.each([
    ["2026-12-24", null], ["2026-12-23", null], ["2026-12-22", "ended"], ["2026-12-18", "ended"], ["2026-12-17", "off"], ["junk", null],
  ])("%s → %s", (endsOn, word) => expect(endedWord(endsOn, TODAY)).toBe(word));

  it("counts whole days over a month and a leap day", () => {
    expect(GRACE_DAYS).toBe(5);
    expect(daysPast("2028-02-28", "2028-03-01")).toBe(2);
  });

  it("a date more than 5 days past says the account goes OFF, in red", () => {
    const q = endDateQuestion("Dr A", paid, "2026-12-17", TODAY);
    expect(q.danger).toBe(true);
    expect(q.body).toMatch(/OFF for the doctor and their assistants/);
    expect(q.body).toMatch(/Nothing is deleted/);
  });
  it("a date 1–5 days past says how many days are left", () => {
    expect(endDateQuestion("Dr A", paid, "2026-12-22", TODAY).body).toMatch(/within 5 days/);
    const last = endDateQuestion("Dr A", paid, "2026-12-18", TODAY);
    expect(last.body).toMatch(/within 1 day /);
    expect(last.danger).toBe(false);
  });
  it("an account with no fee cannot renew, and the question says so", () => {
    expect(endDateQuestion("Dr A", { ...paid, monthlyFee: null }, "2026-12-17", TODAY).body).toMatch(/cannot renew until you set one/);
  });
  it("leaving Free with an old end date on record says the account goes OFF", () => {
    const free = { freeAccess: true, monthlyFee: null, subscriptionEndsOn: "2026-10-01" };
    const q = feeQuestion("Dr A", free, 500, TODAY);
    expect(q.title).toBe("Set Dr A's monthly subscription to 500 taka?");
    expect(q.danger).toBe(true);
    expect(q.body).toMatch(/OFF for the doctor/);
    expect(endDateQuestion("Dr A", free, "2026-10-01", TODAY).danger).toBe(false);
  });
});

describe("the online payments list in words", () => {
  it("what and status", () => {
    expect(paymentWhat({ kind: "renew", months: 1, sms: null })).toBe("Renew · 1 month");
    expect(paymentWhat({ kind: "renew", months: 3, sms: null })).toBe("Renew · 3 months");
    expect(paymentWhat({ kind: "sms", months: null, sms: 200 })).toBe("Buy SMS · 200 SMS");
    expect(["paid", "pending", "failed", "cancelled"].map(paymentStatus)).toEqual(["Paid", "Waiting for the gateway", "Failed", "Cancelled"]);
  });
});
