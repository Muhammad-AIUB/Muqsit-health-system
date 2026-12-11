import { describe, it, expect } from "vitest";
import { followUpDate, followUpLine } from "./followUpDate";

describe("follow-up date", () => {
  it("1 month from 11/12/2026 is Sunday, January 10, 2027 (30 days)", () => {
    const d = followUpDate("2026-12-11", "1", "month")!;
    expect(followUpLine(d, "en")).toBe("Next follow up date : Sunday, January 10, 2027");
    expect(followUpLine(d, "bn")).toBe("পরবর্তী ফলো-আপের তারিখ: রবিবার, ১০ জানুয়ারি, ২০২৭");
  });
  it("+1 moves one day on, across a month end", () => {
    expect(followUpLine(followUpDate("2026-12-11", "1", "month", 1)!, "en")).toBe("Next follow up date : Monday, January 11, 2027");
    expect(followUpLine(followUpDate("2026-01-30", "1", "day", 2)!, "en")).toBe("Next follow up date : Monday, February 2, 2026");
  });
  it("days unit adds the number as it is", () => {
    expect(followUpLine(followUpDate("2026-12-11", "7", "day")!, "en")).toBe("Next follow up date : Friday, December 18, 2026");
  });
  it("gives nothing for an unreadable number or date", () => {
    expect(followUpDate("2026-12-11", "", "day")).toBeNull();
    expect(followUpDate("2026-12-11", "0", "day")).toBeNull();
    expect(followUpDate("2026-12-11", "1.5", "month")).toBeNull();
    expect(followUpDate("", "1", "month")).toBeNull();
    expect(followUpDate("2026-02-31", "1", "month")).toBeNull();
  });
});
