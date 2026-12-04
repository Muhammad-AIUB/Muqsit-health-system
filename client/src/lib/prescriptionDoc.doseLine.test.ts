import { describe, expect, it } from "vitest";
import {
  buildPrescriptionHtml,
  CELL_PAD_PX,
  DRUG_PX,
  layoutRxColumns,
  LEAD_PX,
  MID_PX,
  type PrescriptionDoc,
  type RxLine,
} from "./prescriptionDoc";
import { makePrescriptionDoc } from "@/test/fixtures";

// ⚕️ The dose line (physician's decision, 04/12/2026, from a printed sheet
// marked up by hand): "All durations need to be aligned straight vertically",
// dots from the dose to the duration "so they appear in the final print", and
// the dose "currently looks too small". Decided with the physician:
//   - the duration prints on the DOSE's line, at the end of a run of dots;
//   - the food value prints on that line too, after the dose, so the duration
//     column only ever carries durations (a "1m" typed in the food box printed
//     in a food column left of the durations and read as a misaligned one);
//   - dose, food and duration print at 12px (were 11); the name stays 13px.

const fakeMeasure = (t: string, px: number, bold: boolean) => t.length * px * (bold ? 0.5 : 0.47);
const line = (drug: string, dose = "1+0+0", duration = "5 days", instruction = ""): RxLine =>
  ({ drug, dose, duration, instruction });
const sheet = (rx: RxLine[], over: Partial<PrescriptionDoc> = {}) => buildPrescriptionHtml(makePrescriptionDoc(rx, over));
const rowsOf = (html: string) => html.match(/<tr[^>]*>\s*<td class="rx-no">[\s\S]*?<\/tr>/g) ?? [];

describe("the ℞ dose line", () => {
  it("prints the dose at 12px, still smaller than the medicine name", () => {
    expect(MID_PX).toBe(12);
    expect(DRUG_PX).toBe(13);
    expect(MID_PX).toBeLessThan(DRUG_PX);
  });

  it("has no food column: two data columns, drug and duration, with or without food", () => {
    const lay = layoutRxColumns([line("Tablet. Napa 500 mg", "1+1+1", "5 days", "After meal")], 458, fakeMeasure);
    expect(lay.cols).toHaveLength(2);
    expect(lay).not.toHaveProperty("hasFood");
  });

  it("prints the food on the dose line, after the dose, and in no cell of its own", () => {
    const html = sheet([line("Tablet. Deflux 10 mg", "1+0+1", "", "1m")]);
    const [row = ""] = rowsOf(html);
    expect(row).toContain(`<span class="rx-dose" style="font-size:calc(var(--k, 1) * ${MID_PX}px)">1+0+1 · 1m</span>`);
    // the one cell after the drug is the duration, and it is empty
    expect(row.match(/<td class="rx-mid/g)).toHaveLength(1);
    expect(row).toMatch(/<td class="rx-mid rx-dur"[^>]*><\/td>/);
  });

  it("food alone (no dose) prints on the second line by itself", () => {
    const [row = ""] = rowsOf(sheet([line("Tablet. A", "", "", "Before meal")]));
    expect(row).toContain(">Before meal</span>");
  });

  it("a row with a duration: the dose line ends in dots, and the duration cell sits on that line", () => {
    const html = sheet([line("Tablet. Carva 75 mg", "0+1+0", "Continue")]);
    const [row = ""] = rowsOf(html);
    expect(row).toContain(
      `<span class="rx-dose rx-lead" style="font-size:calc(var(--k, 1) * ${MID_PX}px)"><span class="rx-line">0+1+0</span><span class="rx-dots"></span></span>`,
    );
    expect(row).toMatch(/<td class="rx-mid rx-dur"[^>]*>Continue<\/td>/);
    // the duration is aligned to the BOTTOM line of the row — the dose line — and the dots are dots
    expect(html).toContain(".rx-dur { vertical-align: bottom; }");
    expect(html).toMatch(/\.rx-dots \{[^}]*border-bottom: 1px dotted/);
    // LAST baseline: when the dose line (or the name) wraps, the dots go on its
    // last line, where the duration is — `baseline` put them on the first
    // (independent review, 04/12/2026; measured in Chromium print media).
    expect(html).toMatch(/\.rx-lead \{ display: flex; align-items: last baseline; \}/);
  });

  it("a row with no duration has no dots, and prints the dose exactly as before", () => {
    const [row = ""] = rowsOf(sheet([line("Tablet. Napa 500 mg", "1+1+1", "")]));
    expect(row).not.toContain("rx-dots");
    expect(row).toContain(`<span class="rx-dose" style="font-size:calc(var(--k, 1) * ${MID_PX}px)">1+1+1</span>`);
  });

  it("a row with a duration but no dose or food runs the dots from the end of the name", () => {
    const [row = ""] = rowsOf(sheet([line("Tablet. Ace 500 mg", "", "Continue")]));
    expect(row).toMatch(/<span class="rx-name rx-lead"><span class="rx-line">Tablet\. <b>Ace<\/b> 500(?:&nbsp;| | )mg<\/span><span class="rx-dots"><\/span><\/span>/);
    expect(row).not.toContain('class="rx-dose');
  });

  it("a >>> taper row: ↳ dose · food, then dots, then its duration", () => {
    const html = sheet([line("Capsule. Lenva 4 mg", "0+0+1", "7 days"), line("", "0+0+2", "Continue", "after meal")]);
    const rows = rowsOf(html);
    expect(rows[1]).toContain(
      `<span class="rx-lead"><span class="rx-cont">↳</span><span class="rx-dose-inline" style="font-size:calc(var(--k, 1) * ${MID_PX}px)">0+0+2 · after meal</span><span class="rx-dots"></span></span>`,
    );
    expect(rows[1]).toMatch(/<td class="rx-mid rx-dur"[^>]*>Continue<\/td>/);
  });

  it("a note line spans the two data columns, whatever the food", () => {
    const html = sheet([line("Tablet. A", "1+0+1", "5 days", "After meal"), { drug: "bed rest", dose: "", duration: "", instruction: "", isNote: true }]);
    expect(html).toContain('<td class="rx-note" colspan="2">bed rest</td>');
  });

  it("sizes the drug column for dose + food + the shortest run of dots, when the row has room", () => {
    const r = line("Tab. A", "1+0+1", "Continue", "after meal, with plenty of water");
    const lay = layoutRxColumns([r], 458, fakeMeasure);
    const need = fakeMeasure("1+0+1 · after meal, with plenty of water", MID_PX, false) + LEAD_PX;
    expect(lay.cols[0] - CELL_PAD_PX).toBeGreaterThanOrEqual(need);
    expect(lay.rowWrap[0]).toBe(false);
  });

  // The sheet grows to fill the page (`maxScale`); the dots are part of the
  // dose line, so growing it must never leave them less than their shortest run.
  it("never grows the sheet past the point where the dose line and its dots still fit", () => {
    const dose = "1+0+1 · after meal with water at night"; // the widest thing on the row
    const r = line("Tab. A", "1+0+1", "5 days", "after meal with water at night");
    const lay = layoutRxColumns([r], 320, fakeMeasure);
    const need = fakeMeasure(dose, MID_PX, false) + LEAD_PX;
    expect(lay.maxScale).toBeGreaterThan(1); // the case is one where the sheet can grow
    expect(lay.maxScale * need).toBeLessThanOrEqual(lay.cols[0] - CELL_PAD_PX + 0.01);
  });

  it("loses nothing: every dose, food and duration typed is on the sheet, in order", () => {
    const rx = [
      line("Tablet. Carva 75 mg", "0+1+0", "Continue", "after lunch"),
      line("Tablet. Deflux 10 mg", "1+0+1", "1 month", "1m"),
      line("", "0+0+2", "Continue"),
    ];
    const text = sheet(rx).replace(/<[^>]+>/g, "").replace(/ /g, " ");
    for (const s of ["0+1+0 · after lunch", "Continue", "1+0+1 · 1m", "1 month", "0+0+2"]) expect(text).toContain(s);
    expect(text.indexOf("0+1+0")).toBeLessThan(text.indexOf("1+0+1"));
  });
});
