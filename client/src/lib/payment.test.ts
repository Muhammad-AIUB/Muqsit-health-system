import { describe, expect, it } from "vitest";
import { MAX_TAKA, readTaka, takaProblem } from "./payment";

describe("an amount of taka, as typed", () => {
  it.each([["100", 100], [" 100 ", 100], ["১০০", 100], ["1000000", 1_000_000]])("%j is %d", (text, n) => {
    expect(readTaka(text)).toBe(n);
    expect(takaProblem(text)).toBeNull();
  });

  it.each(["100.50", "50 0", "1,000", "12abc", "-5", "1e3"])("⚕️ %j is not read in part, nor as other digits", (text) => {
    expect(readTaka(text)).toBeNull();
    expect(takaProblem(text)).toMatch(/whole number of taka/);
  });

  it("says what is wrong with an empty, a zero and a too large amount", () => {
    expect(takaProblem("  ")).toBe("Enter the amount you pay.");
    expect(takaProblem("0")).toMatch(/whole number of taka/);
    expect(takaProblem(String(MAX_TAKA + 1))).toMatch(/most that can be paid/);
  });
});
