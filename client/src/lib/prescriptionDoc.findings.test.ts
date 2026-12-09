// @vitest-environment jsdom
// ⚕️ Investigation findings on paper: a visit's date is written once, above its
// results (physician, 10/12/2026 — the date on every line cost the column its
// room). A red test here can mean a result printed under the wrong day.

import { describe, it, expect } from "vitest";
import { buildPrescriptionHtml } from "@/lib/prescriptionDoc";
import { makePrescriptionDoc } from "@/test/fixtures";

const sheetOf = (items: string[], label = "Investigation findings") => {
  const html = buildPrescriptionHtml(makePrescriptionDoc([], { clinical: [{ label, items }] }));
  return new DOMParser().parseFromString(html, "text/html");
};

const days = (doc: Document) =>
  [...doc.querySelectorAll("table.inv-day")].map((t) => ({
    date: t.querySelector("thead")?.textContent?.trim(),
    lines: [...t.querySelectorAll("tbody li")].map((li) => li.textContent),
  }));

const block = (doc: Document) => doc.querySelector(".left .block") as Element;

describe("printed investigation findings", () => {
  it("writes each visit's date once, with that day's results under it", () => {
    const doc = sheetOf([
      "15/11/2026:Echo:Type:2D,EF:55%",
      "02/12/2025:ALT/SGPT:73U/L",
      "02/12/2025:S. Albumin:4.2g/dL",
    ]);
    expect(days(doc)).toEqual([
      { date: "15/11/2026", lines: ["Echo:Type:2D,EF:55%"] },
      { date: "02/12/2025", lines: ["ALT/SGPT:73U/L", "S. Albumin:4.2g/dL"] },
    ]);
    expect(block(doc).textContent?.match(/02\/12\/2025/g)).toHaveLength(1);
  });

  // ⚕️ A result carried onto the next page must not arrive there dateless: the
  // date is the table's header, which the print engine repeats.
  it("holds the date in a header that repeats on the next page", () => {
    const head = sheetOf(["02/12/2025:ALT/SGPT:73U/L"]).querySelector("table.inv-day thead");
    expect(head?.getAttribute("style")).toContain("display:table-header-group");
    expect(head?.getAttribute("style")).toContain("break-inside:avoid");
  });

  // ⚕️ A line with no date must not read as the day above it.
  it("keeps an undated line out of every day, ruled off after them", () => {
    const doc = sheetOf(["02/12/2025:ALT/SGPT:73U/L", "Urine R/E normal"]);
    expect(days(doc)).toEqual([{ date: "02/12/2025", lines: ["ALT/SGPT:73U/L"] }]);
    const loose = block(doc).querySelector(":scope > ul");
    expect(loose?.textContent).toBe("Urine R/E normal");
    expect(loose?.getAttribute("style")).toContain("border-top");
  });

  it("draws no rule when nothing dated stands above an undated line", () => {
    const loose = block(sheetOf(["Urine R/E normal"])).querySelector(":scope > ul");
    expect(loose?.getAttribute("style")).toBeNull();
  });

  it("prints what was entered, escaped", () => {
    const doc = sheetOf(["02/12/2025:Note:<5 & rising"]);
    expect(days(doc)[0].lines).toEqual(["Note:<5 & rising"]);
  });

  it("leaves a dated line in any other section as it was", () => {
    const doc = sheetOf(["02/12/2025:one", "02/12/2025:two"], "Note");
    expect(doc.querySelector("table.inv-day")).toBeNull();
    expect([...block(doc).querySelectorAll("li")].map((li) => li.textContent))
      .toEqual(["02/12/2025:one", "02/12/2025:two"]);
  });
});
