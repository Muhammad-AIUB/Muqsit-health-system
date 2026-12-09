import { describe, expect, it } from "vitest";
import { buildPrescriptionHtml, type PrescriptionDoc } from "./prescriptionDoc";

// ⚕️ Two style rules that keep a prescription from taking a sheet of paper it
// does not need. What they DO can only be seen in a browser that cuts pages
// (e2e/tests/print-pages.spec.ts, which CI does not run), so the rules
// themselves are pinned here (docs/rules/printing.md).

const doc = (over: Partial<PrescriptionDoc> = {}): PrescriptionDoc => ({
  doctorName: "Dr Test",
  patient: { name: "Patient", age: "39", gender: "Male", address: "", weight: "", date: "10/12/2026", phone: "01500000000" },
  clinical: [], rx: [], advice: ["Advice line"], adviceTest: [], followUp: "",
  ...over,
});

const styleOf = (html: string) => /<style>([\s\S]*)<\/style>/.exec(html)![1];
const printRules = (html: string) => styleOf(html).slice(styleOf(html).indexOf("@media print {"));
const TRAILING = ".body > div > .block:last-child { margin-bottom: 0; }";

describe("a sheet takes no page it does not need", () => {
  it("measures the header's top margin as part of the content the fit script reads", () => {
    // Without a formatting context of its own, the first paragraph's top margin
    // collapses out of .pagecontent and the script's height is short by it.
    expect(styleOf(buildPrescriptionHtml(doc()))).toContain(".pagecontent { display: flow-root; }");
  });

  it("drops the blank space under each column's last block, on paper only", () => {
    const html = buildPrescriptionHtml(doc());
    expect(printRules(html)).toContain(TRAILING);
    // On screen it stays, so the fit script measures and grows as it did.
    expect(styleOf(html).split("@media print {")[0]).not.toContain(TRAILING);
  });

  it("keeps that space when the doctor asked for a line under the body", () => {
    // The space is what holds the line off the last words.
    const html = buildPrescriptionHtml(doc({ body: { split: "", leftTopMargin: "", rightTopMargin: "", bottomLine: true } }));
    expect(styleOf(html)).not.toContain(TRAILING);
  });
});
