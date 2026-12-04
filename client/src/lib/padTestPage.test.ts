import { describe, expect, it } from "vitest";
import { makePrescriptionDoc } from "@/test/fixtures";
import { bodyShares, buildPrescriptionHtml, type PrescriptionDoc } from "./prescriptionDoc";
import { buildPadTestHtml } from "./padTestPage";

// The alignment test page (Prescription settings → Page Setup → "Print test
// page"). The doctor prints it on their own pad and compares its dashed lines
// with the pad's printed lines, so it is only worth anything if its lines fall
// EXACTLY where the prescription's printing starts and ends. The first test is
// the one that holds that: the test page's @page rule is the prescription's,
// byte for byte, for every kind of page setting.

type Page = NonNullable<PrescriptionDoc["page"]>;

const A4_IN: Page = { unit: "in", width: "8.27", height: "11.69", marginLeft: "0.4", marginRight: "0.4", headerHeight: "1.7", footerHeight: "0.8" };
const PAD_CM: Page = { unit: "cm", width: "18.5", height: "27", marginLeft: "2", marginRight: "1", headerHeight: "4.5", footerHeight: "3" };
const BLANKS: Page = { unit: "cm", width: "", height: "", marginLeft: "", marginRight: "", headerHeight: "", footerHeight: "" };
const NARROW_IN: Page = { unit: "in", width: "3.5", height: "8", marginLeft: "0.25", marginRight: "0.25", headerHeight: "1", footerHeight: "0.5" };

const atPage = (html: string) => html.match(/@page \{[^}]*\}/)?.[0];
const rxSheet = (page?: Page) => buildPrescriptionHtml(makePrescriptionDoc([], { page }));

describe("pad alignment test page", () => {
  it("uses exactly the prescription's @page rule (size and margins)", () => {
    for (const page of [undefined, A4_IN, PAD_CM, BLANKS, NARROW_IN]) {
      const rule = atPage(rxSheet(page));
      expect(rule).toBeTruthy();
      expect(atPage(buildPadTestHtml(page))).toBe(rule);
    }
  });

  it("labels each edge with the value that prints, in the page's unit", () => {
    const html = buildPadTestHtml(PAD_CM);
    expect(html).toContain("Top margin: 4.5 cm");
    expect(html).toContain("Bottom margin: 3 cm");
    expect(html).toContain("Left margin: 2 cm");
    expect(html).toContain("Right margin: 1 cm");
    expect(html).toContain("Page: 18.5 × 27 cm");
  });

  it("a blank setting is labelled with the default the prescription falls back to", () => {
    const html = buildPadTestHtml(BLANKS);
    expect(html).toContain("Page: 8.27 × 11.69 cm");
    expect(html).toContain("Top margin: 0.5 cm");
    expect(html).toContain("Left margin: 0.4 cm");
  });

  it("draws the column line where the prescription splits its two columns", () => {
    for (const body of [undefined, { split: "" }, { split: "6" }, { split: "50" }]) {
      const left = bodyShares(PAD_CM, body).left;
      const html = buildPadTestHtml(PAD_CM, body);
      expect(html).toContain(`<div class="col-line" style="left: ${(left * 100).toFixed(4)}%"></div>`);
    }
  });

  it("draws a ruler in real units, never scaled: 10 cm on a cm page, 4 in on an inch page", () => {
    expect(buildPadTestHtml(PAD_CM)).toContain('<svg class="ruler-h" width="10cm"');
    expect(buildPadTestHtml(PAD_CM)).toContain('<svg class="ruler-v" height="10cm"');
    expect(buildPadTestHtml(A4_IN)).toContain('<svg class="ruler-h" width="4in"');
  });

  it("shortens the ruler to whole units that fit the printable area", () => {
    // 3.5 in wide less 0.5 in of margins = 3 in printable
    const html = buildPadTestHtml(NARROW_IN);
    expect(html).toContain('<svg class="ruler-h" width="3in"');
    expect(html).toContain('<svg class="ruler-v" height="4in"');
  });

  it("escapes whatever was typed into a field before printing it as a label", () => {
    const html = buildPadTestHtml({ ...PAD_CM, headerHeight: "4<b>x" });
    expect(html).toContain("Top margin: 4&lt;b&gt;x cm");
    expect(html).not.toContain("4<b>x cm");
  });
});
