import { describe, expect, it } from "vitest";
import {
  bodyShares,
  buildPrescriptionHtml,
  DEFAULT_LEFT_SHARE,
  CELL_PAD_PX,
  doseLineOf,
  DRUG_PX,
  glueUnits,
  LEAD_PX,
  glueWhereItFits,
  layoutRxColumns,
  MAX_SCALE,
  MID_PX,
  rxTableInnerPx,
  sheetContentPx,
  type PrescriptionDoc,
  type RxLine,
} from "./prescriptionDoc";

// ⚕️ The printed sheet is the legal record. These pin the rules a dispenser
// depends on: the whole sheet prints at ONE type size — 14px, the FLOOR since
// 2026-08-26, never scaled down to squeeze a long line onto one line — and
// where the row has the width, every cell still prints on ONE line. A medicine
// set smaller than its neighbour reads as emphasis nobody intended, and a
// medicine set smaller than 14px is simply harder to read at arm's length.
// Cross-checked against a real browser on 2026-08-16: an A4 sheet
// left 438px for the Rx data columns; 428px once RX_NO_PX widened to 32 so a
// two-digit serial fits beside its medicine at 14px (2026-08-23); 458px since
// the .body grid gave the Rx side 1.7fr of 2.4 and the cell padding came down
// to 8px, to stop the medicine names wrapping (physician's report, 2026-08-26).

// Stand-in for canvas metrics (vitest has no DOM). Linear in font size, like
// real text, near the ~0.47em/char DM Sans actually measures; bold a shade wider.
const fakeMeasure = (t: string, px: number, bold: boolean) => t.length * px * (bold ? 0.5 : 0.47);

// The non-breaking space `glueUnits` prints between a number and its unit. Spelled
// out: a literal one is invisible in source.
const NB = String.fromCharCode(0xa0);

const A4_INNER = 458;
const line = (drug: string, dose = "1+0+0", duration = "5 days", instruction = ""): RxLine =>
  ({ drug, dose, duration, instruction });

const REPORTED = [
  line("Tablet. Barcavir 0.5 mg", "1+0+0", "Continue"),
  line("Tablet. Napa 500 mg", "1+1+1", "5 days"),
  line("Oral Solution. Avolac 3.35 gm/5 ml", "2-4tsf at night if constipation", ""),
  line("Tablet. Bicozin N/A", "1+0+0", "Continue"),
  line("Capsule. Denvar 400 mg", "1+0+1", "7 days"),
];

describe("rxTableInnerPx", () => {
  it("matches the browser-measured A4 width", () => {
    expect(Math.round(rxTableInnerPx(undefined))).toBe(A4_INNER);
  });

  it("tracks a narrower page and wider margins", () => {
    const narrow = rxTableInnerPx({
      unit: "in", width: "6", height: "9",
      marginLeft: "0.75", marginRight: "0.75", headerHeight: "0.5", footerHeight: "0.5",
    });
    expect(narrow).toBeLessThan(A4_INNER);
    expect(narrow).toBeGreaterThan(160);
  });

  it("handles cm, and never returns an unusable width for junk settings", () => {
    expect(rxTableInnerPx({
      unit: "cm", width: "21", height: "29.7",
      marginLeft: "1", marginRight: "1", headerHeight: "1", footerHeight: "1",
    })).toBeGreaterThan(300);
    expect(rxTableInnerPx({
      unit: "in", width: "", height: "", marginLeft: "-3", marginRight: "abc",
      headerHeight: "", footerHeight: "",
    })).toBeGreaterThanOrEqual(160);
  });
});

describe("layoutRxColumns", () => {
  it("has two data columns, drug and duration, with or without food", () => {
    // The dose has no column of its own since 2026-09-12 (it prints under the
    // medicine name), and the food none since 04/12/2026 (it prints on the dose
    // line) — so a sheet with food is laid out in the same two columns.
    expect(layoutRxColumns(REPORTED, A4_INNER, fakeMeasure).cols).toHaveLength(2);
    const withFood = layoutRxColumns(
      [...REPORTED, line("Tablet. Napa 500 mg", "1+1+1", "5 days", "After food")],
      A4_INNER, fakeMeasure,
    );
    expect(withFood.cols).toHaveLength(2);
  });

  it("gives the reported prescription one size for every medicine, and it is 14px", () => {
    const lay = layoutRxColumns(REPORTED, A4_INNER, fakeMeasure);
    // Uniform by construction: one drugPx for the sheet, not one per row.
    expect(lay.drugPx).toBe(DRUG_PX);
    expect(lay.midPx).toBe(MID_PX);
  });

  // ⚕️ The dose prints UNDER the medicine name, in the same cell (physician's
  // decision, 2026-09-12). So the drug column must hold whichever of the two is
  // WIDER — and they are separate lines, so it is a max, never a sum.
  it("sizes the drug column for the dose when the dose is the wider of the two", () => {
    const longDose = "2-4tsf at night if constipation";
    const lay = layoutRxColumns([line("Tab. A", longDose, "Continue")], A4_INNER, fakeMeasure);
    expect(lay.cols).toHaveLength(2);
    // The name is six characters; the column is still sized for the dose beneath.
    expect(fakeMeasure(longDose, 14, false)).toBeLessThanOrEqual(lay.cols[0] - CELL_PAD_PX);
  });

  // A tapering (`>>>`) row has no name for its dose to sit under, so the dose
  // prints beside the ↳ — and that row has to be measured with the indent.
  it("measures a tapering row's dose beside the ↳, not under a name", () => {
    const cont: RxLine = { drug: "", dose: "0+0+2", duration: "Continue", instruction: "" };
    const lay = layoutRxColumns([line("Capsule. Lenva 4 mg", "0+0+1", "7 days"), cont], A4_INNER, fakeMeasure);
    expect(fakeMeasure("0+0+2", 14, false) + 24).toBeLessThanOrEqual(lay.cols[0] - CELL_PAD_PX);
    expect(lay.rowWrap).toEqual([false, false]);
  });

  it("never sets type larger than the base size when there is room to spare", () => {
    const lay = layoutRxColumns([line("Tab. A", "1", "1d")], A4_INNER, fakeMeasure);
    expect(lay.drugPx).toBe(DRUG_PX);
    expect(lay.midPx).toBe(MID_PX);
    // Widths still fill the row rather than leaving a ragged right edge.
    expect(lay.cols.reduce((a, b) => a + b, 0)).toBeGreaterThan(A4_INNER * 0.9);
  });

  // ⚕️ The over-full row WRAPS and keeps the sheet's own size (physician's
  // decision 2026-09-21, reversing the per-row shrink of 2026-08-28). A column
  // of medicine names in several sizes reads as several kinds of instruction;
  // a wrapped name is one medicine on two lines, which the numbered column
  // already makes unambiguous.
  it("wraps an over-full row instead of setting it smaller", () => {
    const lay = layoutRxColumns(
      [line("Tablet (Delayed Release). Mesacol Extended Release 400 mg XR forte", "2+2+2", "7 week")],
      A4_INNER, fakeMeasure,
    );
    expect(lay.drugPx).toBe(DRUG_PX);
    expect(lay.midPx).toBe(MID_PX);
    expect(lay.rowPx[0]).toBe(DRUG_PX);
    expect(lay.rowWrap[0]).toBe(true);
    expect(lay.wrap).toBe(true);
  });

  // However long the name, the type never gets smaller — that is the whole
  // point of the rule.
  it("keeps the base size even for a name far past the column", () => {
    const lay = layoutRxColumns(
      [line("Tablet. " + "Verylongmedicinename".repeat(6) + " 500 mg", "1+0+1", "Continue")],
      A4_INNER, fakeMeasure,
    );
    expect(lay.rowPx[0]).toBe(DRUG_PX);
    expect(lay.rowWrap[0]).toBe(true);
    expect(lay.wrap).toBe(true);
  });

  // ⚕️ The reported sheet (2026-09-21): eight medicines of very different
  // lengths printed at four different sizes. Every one of them is now the size
  // the physician picked out as right — `Tablet Amaryl 1mg`'s.
  it("prints every medicine name on a mixed sheet at ONE size", () => {
    const lay = layoutRxColumns([
      line("Capsule (Enteric Coated). Maxpro 40mg", "1+0+1", "Continue", "Before meal"),
      line("Tablet Indever 20 mg", "1+0+1", ""),
      line("Tablet Edeloss 20 mg+50 mg", "1.5+1.5+0", "Continue"),
      line("Tablet Amaryl 1mg", "1+0+0", "Continue"),
      line("Inj. Flexbumin 20% 100ml", "", "Continue", "once every two week"),
      line("Oral Solution Avolac 3.35 gm/5 ml", "2-4TSF at night if constipation", ""),
      line("Tablet Levoxin 500mg", "0+0+1", "10 days"),
      line("Capsule. Tycil 500mg", "2+0+2", "10 days"),
    ], A4_INNER, fakeMeasure);
    expect(new Set(lay.rowPx).size).toBe(1);
    expect(lay.rowPx[0]).toBe(DRUG_PX);
  });

  // A row that fits is left alone, at the sheet's own size.
  it("leaves a row that fits at the base size", () => {
    const lay = layoutRxColumns([line("Tablet. Napa 500 mg", "1+1+1", "5 days")], A4_INNER, fakeMeasure);
    expect(lay.rowPx).toEqual([DRUG_PX]);
    expect(lay.rowWrap).toEqual([false]);
  });

  // ⚕️ The width half of the page-fill bound. A sheet with room to spare may
  // grow; one whose widest line already fills its column may not, or the line
  // it was measured for would stop fitting.
  it("reports how far the sheet may grow, and never past the cap", () => {
    const roomy = layoutRxColumns([line("Tab. A", "1", "2d")], A4_INNER, fakeMeasure);
    expect(roomy.maxScale).toBe(MAX_SCALE);
    // A row that already fills the width it has may not be grown at all. It
    // takes a longer line to reach that than it did before 2026-09-12 — the
    // dose gave its column to the drug names, so there is genuinely more room.
    const full = layoutRxColumns(
      [line("Suspension. Amoxicillin + Clavulanic acid 457 mg/5 ml",
        "2-4 teaspoonful at night only if constipation persists", "Continue until reviewed")],
      A4_INNER, fakeMeasure,
    );
    expect(full.maxScale).toBe(1);
  });

  // ⚕️ The width the dose column used to hold went to the medicine names, and
  // this is the pair that proves it: both of these labels had to be SHRUNK to
  // stay on one line while the dose sat in a column of its own. At the same
  // sheet width they now print at the full 14px.
  it("spends the old dose column's width on the medicine names", () => {
    const rows = [
      line("Capsule (Enteric Coated). Esoral 20 mg", "1+0+1", "1 month", "Before meal"),
      line("Tablet (Delayed Release). Mesacol 400 mg", "2+2+2", "7 week", ""),
    ];
    const lay = layoutRxColumns(rows, A4_INNER, fakeMeasure);
    const room = (col: number) => lay.cols[col] - CELL_PAD_PX;
    expect(Math.max(...rows.map((r) => fakeMeasure(r.drug, 14, true)))).toBeLessThanOrEqual(room(0));
    expect(lay.rowPx).toEqual([DRUG_PX, DRUG_PX]);
    expect(lay.rowWrap).toEqual([false, false]);
  });

  // ⚕️ `1+0+1` broken over two lines is a dose a dispenser can misread, and the
  // dose no longer has a column of its own to protect it. It rides in the drug
  // column — the widest one on the sheet — so it still cannot break, even on a
  // row whose medicine name had to give width up.
  it("starves the drug names, never the dose line or the duration, when the row is over-full", () => {
    // Since 04/12/2026 the food has no column, which handed its width to the
    // names; these two are long enough to over-fill the row even so.
    const rows = [
      line("Suspension. Amoxicillin and Clavulanic acid 457 mg/5 ml (Paediatric Drops, Sugar Free)", "1+0+1", "1 month", "Before meal"),
      line("Tablet (Delayed Release). Mesacol Extended Release 400 mg Gastro-Resistant Coated", "2+2+2", "7 week", ""),
    ];
    const lay = layoutRxColumns(rows, A4_INNER, fakeMeasure);
    // Each cell is measured at the size IT prints at: the name at DRUG_PX, and
    // the dose / food / duration at the smaller MID_PX (2026-09-12).
    const fits = (pick: (r: RxLine) => string, col: number, px = MID_PX, bold = false) =>
      Math.max(...rows.map((r) => fakeMeasure(pick(r), px, bold))) <= lay.cols[col] - CELL_PAD_PX;
    expect(fits((r) => r.duration, 1)).toBe(true);
    // The dose line (dose · food, since 04/12/2026) shares the drug column with
    // its dots and still fits — it is short.
    expect(Math.max(...rows.map((r) => fakeMeasure(doseLineOf(r), MID_PX, false) + LEAD_PX)))
      .toBeLessThanOrEqual(lay.cols[0] - CELL_PAD_PX);
    // The names are what gave the width up. Since 2026-09-21 they keep the
    // sheet's own size and take a second line instead of being set smaller.
    expect(fits((r) => r.drug, 0, DRUG_PX, true)).toBe(false);
    expect(lay.rowPx.every((px) => px === DRUG_PX)).toBe(true);
    expect(lay.rowWrap).toEqual([true, true]);
  });

  // ⚕️ Reported from a printed sheet on 2026-08-26: seven of these eight
  // medicine names came off the printer broken across two and three lines.
  // The cause was not the type size — it was that ONE free-typed dose
  // ("2-4TSF at night if constipation") made the dose column look as needy as
  // the drug column, so max-min fair split the remainder evenly and handed the
  // dose 117px it could not use (it wrapped at that width anyway) while every
  // drug name was starved. An ordinary label must survive a sheet that also
  // carries one long dose.
  it("keeps ordinary medicine names on one line beside one long free-typed dose", () => {
    const rows = [
      line("Tablet. Xynovir 300 mg", "1+0+0", "Continue", "Before meal"),
      line("Tablet. Barcavir 0.5 mg", "0+0+1", "Continue", "Before meal"),
      line("Capsule. Lenva 4 mg", "0+0+2", "Continue", ""),
      line("Tablet. Carvista 3.125 mg", "1+0+1", "Continue", ""),
      line("Tablet. Bicozin", "0+0+1", "Continue", ""),
      line("Capsule (Enteric Coated). Sergel 40 mg", "1+0+1", "2 month", "Before meal"),
      line("Tablet. Deflux 10 mg", "1+0+1", "if needed", "Before meal"),
      line("Oral Solution. Avolac 3.35 gm/5 ml", "2-4TSF at night if constipation", "", ""),
    ];
    const lay = layoutRxColumns(rows, A4_INNER, fakeMeasure);
    const room = (col: number) => lay.cols[col] - CELL_PAD_PX;
    const fitsDrug = (label: string) => fakeMeasure(label, DRUG_PX, true) <= room(0);

    // The size never moves — the fix buys the line back with width, not type.
    expect(lay.drugPx).toBe(DRUG_PX);
    expect(lay.midPx).toBe(MID_PX);

    // Every ordinary label prints as one phrase.
    for (const label of [
      "Tablet. Xynovir 300 mg",
      "Tablet. Barcavir 0.5 mg",
      "Capsule. Lenva 4 mg",
      "Tablet. Carvista 3.125 mg",
      "Tablet. Bicozin",
      "Tablet. Deflux 10 mg",
    ]) {
      expect(fitsDrug(label), label).toBe(true);
    }

    // ⚕️ And not at the dose's expense: `1+0+1` must never break, nor may the
    // food and duration a dispenser reads beside it. The dose now prints under
    // the name, so it is column 0 that has to hold it.
    // Since 04/12/2026 the food prints on the dose line, which ends in dots to
    // the duration — so column 0 holds dose · food + the dots, column 1 the duration.
    expect(fakeMeasure("1+0+1 · Before meal", MID_PX, false) + LEAD_PX).toBeLessThanOrEqual(room(0));
    expect(fakeMeasure("if needed", MID_PX, false)).toBeLessThanOrEqual(room(1));

    // The long dose is capped, never chopped mid-word.
    expect(fakeMeasure("constipation", MID_PX, false)).toBeLessThanOrEqual(room(0));

    // ⚕️ And since 2026-09-12 the two longest labels fit too. They were the
    // honest exceptions here — "a label past ~34 characters will take a second
    // line, and no sane page split fixes that". Moving the dose under the name
    // was the page split that fixed it: the whole sheet is now one line per
    // medicine, at 14px.
    expect(fitsDrug("Capsule (Enteric Coated). Sergel 40 mg")).toBe(true);
    expect(fitsDrug("Oral Solution. Avolac 3.35 gm/5 ml")).toBe(true);
    expect(lay.wrap).toBe(false);
    expect(lay.rowPx.every((px) => px === DRUG_PX)).toBe(true);
  });

  it("still prints 14px for a line no sheet width could hold on one line", () => {
    const lay = layoutRxColumns(
      [line("Suspension. Amoxicillin + Clavulanic acid 457 mg/5 ml pediatric oral drops",
        "2-4 teaspoonful at night only if constipation persists after meals", "Continue until reviewed")],
      A4_INNER, fakeMeasure,
    );
    expect(lay.drugPx).toBe(DRUG_PX);
    expect(lay.midPx).toBe(MID_PX);
    expect(lay.wrap).toBe(true);
  });

  it("stays inside the row when canvas metrics are unavailable", () => {
    const lay = layoutRxColumns(REPORTED, A4_INNER, () => null);
    expect(lay.cols.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(A4_INNER);
    expect(lay.drugPx).toBe(DRUG_PX);
  });

  it("never lets the columns overflow the row, for any of these shapes", () => {
    for (const rows of [REPORTED, [line("A")], [...REPORTED, line("X", "1", "2d", "After food")]]) {
      const lay = layoutRxColumns(rows, A4_INNER, fakeMeasure);
      expect(lay.cols.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(A4_INNER);
    }
  });

  // The row fitting is not enough on its own: the cells print `white-space:
  // nowrap`, so a cell sized a fraction wider than the column it was given
  // bleeds over the next one on paper. Rounding the shares down while sizing
  // the type off the un-rounded share is how that happens, and it only shows
  // up at particular width/size combinations — so pin it for every column of
  // every shape, at several sheet widths.
  it("never lets a cell overflow its own column, at any sheet width", () => {
    const shapes = [
      REPORTED,
      [line("A")],
      [...REPORTED, line("X", "1", "2d", "After food")],
      [line("Tablet. Napa 500 mg", "1+1+1", "5 days", "After food")],
      [line("Oral Solution. Avolac 3.35 gm/5 ml", "2-4tsf at night if constipation", "Continue")],
    ];
    for (const rows of shapes) {
      for (const innerPx of [320, 380, 400, 417, A4_INNER, 460, 520]) {
        const lay = layoutRxColumns(rows, innerPx, fakeMeasure);
        // Every row is measured at the size IT prints at — a row set smaller to
        // keep its one line must still fit the column it is set inside.
        rows.filter((r) => !r.isNote).forEach((r, ri) => {
          if (lay.rowWrap[ri]) return; // below the floor the row may wrap
          const px = lay.rowPx[ri];
          // The name prints at the row's size; the dose, food and duration
          // print at the SMALLER size, scaled by the same ratio and floored to
          // a tenth exactly as the builder does. Measuring them at `px` would
          // over-state them and this pin would fail on rows that are fine.
          const midPx = Math.floor(MID_PX * (px / DRUG_PX) * 10) / 10;
          // Column 0 carries the name and, on the line under it, the dose line
          // (dose · food since 04/12/2026) — two lines, so the wider of the two
          // is what must fit; the last of them ends in dots when there is a
          // duration, and they are part of its width.
          const lead = r.duration.trim() ? LEAD_PX : 0;
          const dl = doseLineOf(r);
          const need = [
            dl
              ? Math.max(fakeMeasure(r.drug, px, true), fakeMeasure(dl, midPx, false) + lead)
              : fakeMeasure(r.drug, px, true) + lead,
            fakeMeasure(r.duration, midPx, false),
          ];
          need.forEach((w, i) => {
            expect(w, `row ${ri} col ${i} @ ${innerPx}px`).toBeLessThanOrEqual(lay.cols[i] - CELL_PAD_PX);
          });
        });
        const sheetNeed = [
          Math.max(...rows.map((r) => fakeMeasure(r.drug, lay.drugPx, true))),
        ];
        void sheetNeed;
      }
    }
  });
});

describe("printed Rx markup", () => {
  const doc = (rx: RxLine[]): PrescriptionDoc => ({
    doctorName: "Dr Test",
    patient: { name: "Patient", age: "39", gender: "Male", address: "", weight: "", date: "16/08/2026", phone: "01700000000" },
    clinical: [], rx, advice: [], adviceTest: [], followUp: "",
  });

  // A 10-medicine prescription is ordinary. "10." measures 19.5px in 14px DM
  // Sans, so a serial column narrower than that plus its cell padding drops the
  // number onto a second line beside the medicine it numbers. The column is a
  // SHARE of the table now (see below), so the share is what has to hold 32px.
  it("gives the serial column room for a two-digit number", () => {
    const html = buildPrescriptionHtml(doc(REPORTED));
    const first = html.match(/<colgroup><col style="width:(\d+(?:\.\d+)?)%"/);
    expect(first).not.toBeNull();
    const table = 32 + layoutRxColumns(REPORTED, rxTableInnerPx()).cols.reduce((a, b) => a + b, 0);
    expect((Number(first![1]) / 100) * table).toBeGreaterThanOrEqual(32);
  });

  // Physician's decision, 2026-08-23: on paper the eye should land on the
  // brand, not on "Tablet." or "500 mg".
  it("sets only the brand name in bold, leaving the label itself untouched", () => {
    const html = buildPrescriptionHtml(doc([line("Tablet. Napa 500 mg", "1+1+1", "5 days")]));
    // The space between a number and its unit prints as a non-breaking one
    // (`glueUnits`) — the same ink, so the label is still what was typed.
    expect(html).toContain(`Tablet. <b>Napa</b> 500${NB}mg`);
    const printed = /<span class="rx-name">(.*?)<\/span>/.exec(html)![1].replace(/<\/?b>/g, "");
    expect(printed.split(NB).join(" ")).toBe("Tablet. Napa 500 mg");
    // The cell carries no weight of its own — the <b> is the only emphasis.
    expect(html).toContain(".rx-drug { font-weight: 400; }");
    expect(html).toContain(".rx-drug b { font-weight: 600; }");
  });

  it("still emphasises a label whose name cannot be read, rather than none of it", () => {
    const html = buildPrescriptionHtml(doc([line("Tablet.", "1+1+1", "5 days")]));
    expect(html).toContain("<b>Tablet.</b>");
  });

  it("escapes the medicine label on both sides of the bold name", () => {
    const html = buildPrescriptionHtml(doc([line("Tablet. A<B 5 mg & more", "1", "1d")]));
    expect(html).toContain(`Tablet. <b>A&lt;B</b> 5${NB}mg &amp; more`);
    expect(html).not.toContain("A<B");
  });

  it("emits a measured colgroup instead of a stylesheet width per column", () => {
    const html = buildPrescriptionHtml(doc(REPORTED));
    expect(html).toContain("<colgroup>");
    expect(html).not.toContain(".rx-drug { width:");
  });

  it("prints one cell beside the drug — the duration — with or without food", () => {
    const withFood = [...REPORTED, line("Tablet. Napa 500 mg", "1+1+1", "5 days", "After food")];
    const html = buildPrescriptionHtml(doc(withFood));
    // 6 medicines x ONE mid cell (duration) — no food column since 04/12/2026
    // (the food prints on the dose line), and no dose column since 2026-09-12.
    expect(html.match(/<td class="rx-mid/g)).toHaveLength(6);
    expect(html.match(/<td class="rx-mid rx-dur"/g)).toHaveLength(6);
  });

  // ⚕️ The dose is the instruction for the medicine directly above it. It was a
  // column of its own until 2026-09-12, an inch away across white space.
  it("prints the dose on its own line under the medicine name", () => {
    const html = buildPrescriptionHtml(doc([line("Tablet. Napa 500 mg", "1+1+1", "5 days")]));
    // With a duration the dose line ends in dots (04/12/2026).
    expect(html).toContain(
      `<span class="rx-name">Tablet. <b>Napa</b> 500${NB}mg</span>` +
      `<span class="rx-dose rx-lead" style="font-size:calc(var(--k, 1) * ${MID_PX}px)"><span class="rx-line">1+1+1</span><span class="rx-dots"></span></span>`,
    );
    // Blocks, so each is its own line; the cell's nowrap is inherited by both.
    expect(html).toContain(".rx-name { display: block; }");
    expect(html).toContain(".rx-dose { display: block;");
    // And the dose is no longer one of the table's columns.
    expect(html).not.toMatch(/<td class="rx-mid[^"]*"[^>]*>1\+1\+1</);
    // ⚕️ The dose carries the SMALLER size itself — the cell's own font-size is
    // the medicine name's, and the name must be the bigger of the two.
    expect(MID_PX).toBeLessThan(DRUG_PX);
    expect(html).toContain(`<td class="rx-drug" style="font-size:calc(var(--k, 1) * ${DRUG_PX}px)`);
  });

  // A tapering row has no name for the dose to sit under, so it prints beside
  // the ↳ instead — never under an empty line.
  it("keeps a tapering row's dose beside the ↳", () => {
    const html = buildPrescriptionHtml(doc([
      line("Capsule. Lenva 4 mg", "0+0+1", "7 days"),
      { drug: "", dose: "0+0+2", duration: "Continue", instruction: "" },
    ]));
    expect(html).toContain(
      `<span class="rx-cont">↳</span>` +
      `<span class="rx-dose-inline" style="font-size:calc(var(--k, 1) * ${MID_PX}px)">0+0+2</span>`,
    );
  });

  // ⚕️ The ↳ is a SCREEN aid: on the print preview and in the gallery snapshot,
  // never on paper (physician's decision, 2026-09-12). On paper a tapering
  // row's dose starts on the same vertical line as every other dose
  // (physician's decision on a printed sheet, 04/12/2026 — it used to keep the
  // ↳'s indent). A print-only rule is invisible to every other check in this
  // suite, so it is pinned here.
  it("drops the ↳ on paper, so a tapering dose starts on the same line as every other dose", () => {
    const html = buildPrescriptionHtml(doc([
      line("Capsule. Lenva 4 mg", "0+0+1", "7 days"),
      { drug: "", dose: "0+0+2", duration: "Continue", instruction: "" },
    ]));
    // The marker is still in the markup — it is removed by the print stylesheet,
    // not dropped from the document, so the screen still shows it.
    expect(html).toContain('<span class="rx-cont">↳</span>');
    const print = html.match(/@media print \{[\s\S]*\}\s*<\/style>/)?.[0] ?? "";
    // display: none, not visibility: hidden — a hidden box still takes its room.
    expect(print).toContain(".rx-cont { display: none; }");
    expect(print).not.toMatch(/\.rx-cont \{[^}]*visibility/);
    // ...and the dose beside it loses the padding that kept it off the ↳.
    expect(print).toContain(".rx-dose-inline { padding-left: 0; }");
  });

  // An empty dose prints nothing at all — not a blank second line that would
  // space the medicine below it away from its own row.
  it("adds no dose line when the doctor typed no dose", () => {
    const html = buildPrescriptionHtml(doc([line("Tablet. Napa One 1000 mg", "", "")]));
    expect(html).toContain('<span class="rx-name">');
    expect(html).not.toContain('<span class="rx-dose">');
  });

  it("spans a free-typed note across both data columns, with or without food", () => {
    const note: RxLine = { drug: "Take plenty of water", dose: "", duration: "", instruction: "", isNote: true };
    expect(buildPrescriptionHtml(doc([...REPORTED, note]))).toContain('colspan="2"');
    const withFood = buildPrescriptionHtml(doc([...REPORTED, note, line("X", "1", "2d", "After food")]));
    expect(withFood).toContain('colspan="2"');
    expect(withFood).not.toContain('colspan="3"');
  });

  // ⚕️ One numbered list (physician's decision, 2026-09-24): a free-typed note
  // takes the next serial like a medicine, a taper row takes none, and the
  // note still prints as a note — one spanning cell, no dose.
  it("numbers notes and medicines in one sequence; a taper row gets no number", () => {
    const note = (drug: string): RxLine => ({ drug, dose: "", duration: "", instruction: "", isNote: true });
    const html = buildPrescriptionHtml(doc([
      note("bed rest"),
      line("Tablet. Napa 500 mg", "1+1+1", "5 days"),
      line("", "1+0+0", "3 days"), // taper of Napa
      note("advice : Hospitalization"),
      line("Capsule. Denvar 400 mg", "1+0+1", "7 days"),
    ]));
    const nos = [...html.matchAll(/<td class="rx-no">([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(nos).toEqual(["1.", "2.", "", "3.", "4."]);
    expect(html).toContain('<td class="rx-note" colspan="2">bed rest</td>');
  });

  it("pins every Rx cell against wrapping when the row has the width for it", () => {
    expect(
      buildPrescriptionHtml(doc([line("Tablet. Napa 500 mg", "1+1+1", "5 days")])),
    ).toContain("white-space:nowrap");
  });

  // ⚕️ The size on the paper, not just in the layout object. 14px is the FLOOR
  // since 2026-08-28: every TYPE size is written through the sheet's fit factor,
  // so the page-fill script can grow the whole document evenly.
  //
  // The column widths are NOT, and must not be. They were, until 2026-08-30, on
  // the reasoning that text and column can never outgrow each other if they
  // scale together — but the paper does not scale with them. At --k = 1.19 the
  // table measured 573px inside a 490px grid track, the .body grid handed it the
  // overflow, and the clinical column collapsed from 209px to 87px: a whole
  // diagnosis printed one word per line down the left edge. As shares of the
  // table the columns are always exactly the track, at every fill factor.
  it("writes every Rx size through the fit factor and every column width as a share", () => {
    const html = buildPrescriptionHtml(doc(REPORTED));
    expect(html).toContain('class="rx-drug" style="font-size:calc(var(--k, 1) * ');
    expect(html).toContain('class="rx-mid rx-dur" style="font-size:calc(var(--k, 1) * ');
    expect(html).not.toContain('<col style="width:calc(');
    const pcts = [...html.matchAll(/<col style="width:([\d.]+)%"/g)].map((m) => Number(m[1]));
    expect(pcts).toHaveLength(3); // serial + drug (dose lives under the name) + duration
    expect(pcts.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 1);
    // Nothing on the Rx table is left at a fixed px, which would not grow with
    // the rest of the sheet.
    expect(html).not.toMatch(/class="rx-(?:drug|mid rx-dur|dose|dose rx-lead|dose-inline)" style="font-size:\d/);
    // ⚕️ The whole table carries exactly TWO sizes, whatever is on it
    // (physician's decision, 2026-09-21): every medicine name at DRUG_PX and
    // every dose / food / duration at MID_PX. A third size on this sheet means
    // a row was set smaller than its neighbours again.
    const sizes = [...html.matchAll(/class="rx-(?:drug|mid rx-dur|dose|dose rx-lead|dose-inline)" style="font-size:calc\(var\(--k, 1\) \* ([\d.]+)px/g)]
      .map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(0);
    expect([...new Set(sizes)].sort((a, b) => a - b)).toEqual([MID_PX, DRUG_PX]);
    // A prescription with room to spare prints wholly at the sheet's sizes —
    // the name at DRUG_PX, the dose and duration beside it at MID_PX.
    const roomy = buildPrescriptionHtml(doc([line("Tablet. Napa 500 mg", "1+1+1", "5 days")]));
    const roomySizes = [...roomy.matchAll(/class="rx-(?:drug|mid rx-dur|dose|dose rx-lead|dose-inline)" style="font-size:calc\(var\(--k, 1\) \* ([\d.]+)px/g)]
      .map((m) => m[1]);
    expect([...new Set(roomySizes)].sort()).toEqual([`${DRUG_PX}`, `${MID_PX}`].sort());
  });

  // ⚕️ The page-fill rule, on the paper. The sheet carries the two numbers the
  // in-document script needs, and the script itself.
  it("carries the printable height and the width headroom, and the fitting script", () => {
    const html = buildPrescriptionHtml(doc(REPORTED));
    // A4 minus the 0.5in letterhead bands, in CSS px.
    expect(html).toContain(`data-avail-h="${sheetContentPx()}"`);
    expect(html).toMatch(/data-kmax="[\d.]+"/);
    expect(html).toContain("beforeprint");
    // It may never shrink the sheet below what it prints today.
    expect(html).toContain("sheet.style.setProperty('--k', '1')");
  });

  it("never lets the fill factor exceed what the widest Rx line can take", () => {
    // It takes a longer line to fill the row than it did before 2026-09-12:
    // the dose gave its column up to the medicine names, so an ordinary sheet
    // genuinely has width to spare now.
    const tight = buildPrescriptionHtml(
      doc([line("Suspension. Amoxicillin + Clavulanic acid 457 mg/5 ml",
        "2-4 teaspoonful at night only if constipation persists", "Continue until reviewed")]),
    );
    expect(tight).toContain('data-kmax="1.000"');
    const roomy = buildPrescriptionHtml(doc([line("Tab. A", "1", "2d")]));
    expect(roomy).toContain(`data-kmax="${MAX_SCALE.toFixed(3)}"`);
  });

  // ⚕️ Reported 2026-08-30: a whole diagnosis printed one word per line down the
  // left edge of the sheet, some words broken mid-word ("multifoc / al HCC").
  // The page-fill factor had a width bound for the Rx table and none for the
  // prose, and the Rx table's own columns were scaled px, so at --k > 1 the
  // table grew past its grid track and took the clinical column's width with
  // it. Three rules hold it shut; all three are pinned here.
  describe("the clinical column keeps its share of the page", () => {
    const withDiagnosis = (page?: PrescriptionDoc["page"]): PrescriptionDoc => ({
      ...doc([line("Off Clopedogrel", "", ""), line("Correction of electrolyte", "", "")]),
      clinical: [
        { label: "Note / Plan", items: ["ERCP with metalic stenting"] },
        { label: "Final diagnosis", items: ["Hilar Cholagiocracinoma with liver Mets", "D/D: multifocal HCC"] },
      ],
      page,
    });

    // 1. The grid tracks are content-independent. A bare `fr` floors at the
    //    track's min-content, so anything too wide on the Rx side used to STEAL
    //    the clinical column's width instead of wrapping inside its own.
    it("sizes the two columns from the page, never from what they carry", () => {
      const html = buildPrescriptionHtml(withDiagnosis());
      // The shares are written normalised since the Body Section was wired up
      // (2026-09-12); 0.291667 / 0.708333 is the same ratio the sheet has always
      // printed, 0.7 / 1.7. minmax(0, …) is the part that must not be lost.
      expect(html).toContain("grid-template-columns: minmax(0, 0.291667fr) 0.5px minmax(0, 0.708333fr)");
      const [l, r] = html.match(/minmax\(0, ([\d.]+)fr\) 0\.5px minmax\(0, ([\d.]+)fr\)/)!.slice(1).map(Number);
      expect(l / r).toBeCloseTo(0.7 / 1.7, 4);
    });

    // 2. The Rx cells' breaking rule is inherited — it used to reach the whole
    //    sheet through the page cell and split a diagnosis mid-word. Worse,
    //    `overflow-wrap: anywhere` drops an element's min-content to one
    //    character, which is what let the column be squeezed to nothing.
    it("keeps the Rx cells' word-breaking off the rest of the sheet", () => {
      const html = buildPrescriptionHtml(withDiagnosis());
      expect(html).toContain("td.pagebody { padding: 0; border: none; vertical-align: top; overflow-wrap: break-word; word-break: normal; }");
    });

    // 3. The fill factor stops before a word has to break. "Cholagiocracinoma"
    //    is the widest word here and the clinical column is 0.7/2.4 of the page,
    //    so the sheet may not be grown past the room that one word has.
    it("stops growing the sheet before a diagnosis word has to break", () => {
      // The column: 0.7/2.4 of A4's printable width, less .left and ul padding.
      const avail = (8.27 - 0.4 - 0.4) * 96 * (0.7 / 2.4) - 16 - 16;
      // Clinical lines print at PROSE_PX (12 since 2026-09-12), so that is the
      // size the bound has to be measured at — measuring it at the old 14 would
      // understate the room the word has and quietly cap the sheet too low.
      const wordPx = (w: string) => w.length * 12 * 0.58; // the module's own fallback metric
      const kOf = (d: PrescriptionDoc) =>
        Number(buildPrescriptionHtml(d).match(/data-kmax="([\d.]+)"/)![1]);

      expect(kOf(withDiagnosis())).toBeLessThanOrEqual(avail / wordPx("Cholagiocracinoma") + 0.001);
      expect(kOf(withDiagnosis())).toBeGreaterThan(1); // still allowed to fill the page

      // ⚕️ And the word bound must still BITE, not just sit above MAX_SCALE. A
      // long enough diagnosis word has to hold the sheet below the cap on its
      // own — otherwise this test would pass while measuring nothing.
      const long = withDiagnosis();
      long.clinical = [{ label: "Final diagnosis", items: ["Pancreaticoduodenectomy done"] }];
      const k = kOf(long);
      expect(k).toBeLessThan(MAX_SCALE);
      expect(k).toBeGreaterThan(1); // bitten by the word, not floored
      expect(k).toBeLessThanOrEqual(avail / wordPx("Pancreaticoduodenectomy") + 0.001);
    });

    // A narrow page has less room for the same word, so it must fill less.
    it("gives a narrow page a smaller fill factor than A4", () => {
      const narrow: PrescriptionDoc["page"] = {
        unit: "in", width: "5.8", height: "8.3", marginLeft: "0.4", marginRight: "0.4",
        headerHeight: "0.5", footerHeight: "0.5",
      };
      const k = (h: string) => Number(h.match(/data-kmax="([\d.]+)"/)![1]);
      expect(k(buildPrescriptionHtml(withDiagnosis(narrow))))
        .toBeLessThan(k(buildPrescriptionHtml(withDiagnosis())));
    });
  });

  // ⚕️ The patient header's right half — Date / Mobile / Address — starts PAST
  // the middle of the sheet (physician's ask, 2026-09-12). The offset is a
  // SHARE of the page, so it has to be the same fraction on every paper size
  // Prescription settings allow; a px indent would be a hair on A4 and a third
  // of the column on a narrow sheet.
  describe("the patient header's right half sits past the middle", () => {
    const withAddress = (page?: PrescriptionDoc["page"]): PrescriptionDoc => ({
      ...doc([line("Tablet. Napa 500 mg", "1+1+1", "5 days")]),
      patient: {
        name: "muhammad jubayer", age: "26", gender: "Male", weight: "",
        address: "south", date: "12/09/2026", phone: "01753710293",
      },
      page,
    });

    it("gives the left half the larger share, so the date starts right of centre", () => {
      const html = buildPrescriptionHtml(withAddress());
      expect(html).toContain("grid-template-columns: minmax(0, 0.56fr) minmax(0, 0.44fr)");
    });

    // minmax(0, …) for the same reason .body carries it: a bare fr track floors
    // at its content's min width, so one long name or address would shove the
    // date column to wherever it happened to fit — a different offset on every
    // patient, which is the opposite of "aligned for every paper size".
    it("holds the split whatever the two halves carry", () => {
      const long = withAddress();
      long.patient = {
        ...long.patient,
        name: "Mohammad Abdur Rahman Chowdhury Al-Mahmud",
        address: "House 12/B, Road 5, Dhanmondi Residential Area, Dhaka 1209",
      };
      expect(buildPrescriptionHtml(long))
        .toContain("grid-template-columns: minmax(0, 0.56fr) minmax(0, 0.44fr)");
    });

    // The gap is written from the same constant the width bound subtracts, so
    // the CSS and the maths cannot drift apart.
    it("uses one gap for both the CSS and the fill bound", () => {
      expect(buildPrescriptionHtml(withAddress())).toContain("gap: 4px 24px;");
    });

    // The right half is now the NARROWER one and carries the Address — the
    // longest value on that side. A bound averaged over both halves would let
    // the fill factor grow the type until an address word had to break.
    it("bounds the fill factor on the narrower right half", () => {
      const kOf = (address: string) => {
        const d = withAddress();
        const html = buildPrescriptionHtml({ ...d, patient: { ...d.patient, address } });
        return Number(html.match(/data-kmax="([\d.]+)"/)![1]);
      };
      // One unbroken 35-char token. It has to be long enough that the RIGHT
      // half's width — not MAX_SCALE — is what stops the sheet growing, or this
      // test would pass without measuring anything.
      const addr = "Chandanaish-Satkania-Lohagara-Ukhia";
      // A4 printable width, less the .pt gap, times the RIGHT half's share.
      const rightAvail = ((8.27 - 0.4 - 0.4) * 96 - 24) * 0.44;
      const word = addr.length * 14 * 0.58; // the module's own fallback metric
      expect(kOf(addr)).toBeLessThanOrEqual(rightAvail / word + 0.001);
      // …and the bound is a real one, not the 1.0 floor: a short address still
      // lets the sheet fill the page. If this ever stops holding, the right
      // half is being measured against more room than it has.
      expect(kOf(addr)).toBeGreaterThan(1);
      expect(kOf(addr)).toBeLessThan(kOf("south"));
    });

    // Same share, different paper: the date starts at the same fraction of the
    // sheet on a 5.8in page as it does on A4 — that is the whole point of
    // expressing the offset in fr rather than px.
    it("keeps the same split on every page size", () => {
      const narrow: PrescriptionDoc["page"] = {
        unit: "in", width: "5.8", height: "8.3", marginLeft: "0.4", marginRight: "0.4",
        headerHeight: "0.5", footerHeight: "0.5",
      };
      const wide: PrescriptionDoc["page"] = {
        unit: "cm", width: "21.6", height: "35.6", marginLeft: "1", marginRight: "1",
        headerHeight: "1", footerHeight: "1",
      };
      for (const page of [undefined, narrow, wide]) {
        expect(buildPrescriptionHtml(withAddress(page)))
          .toContain("grid-template-columns: minmax(0, 0.56fr) minmax(0, 0.44fr)");
      }
    });
  });

  it("prints no brand name in the header — the band is the practice's letterhead", () => {
    // Removed 2026-08-16 at the physician's request. Pinned so it cannot return.
    const html = buildPrescriptionHtml({ ...doc(REPORTED), extraPrivacyPage: true });
    expect(html).not.toContain("<h1>");
    // The rule that separates the letterhead band from the patient details stays.
    expect(html).toContain('<div class="head"></div>');
    // The footer brand bar is a separate thing and is unaffected.
    expect(html).toContain('class="bb-mhs"');
  });
});

// ⚕️ NO prescribing warning is printed.
//
// The "MHS is suggesting" advice is a live aid shown while the doctor writes.
// It was briefly printed as a red callout under the medicine, and the physician
// decided on 2026-08-17 that it must not survive onto the document: the printed
// sheet and the saved copy show what the doctor entered, not what the system
// inferred. These pin the absence in the printed HTML — the callout markup, its
// stylesheet and its only red — so it cannot return as a tidy-up. Bringing it
// back is a product decision, not a bug fix.
describe("prescribing warnings are NOT printed", () => {
  const doc2 = (rx: RxLine[]): PrescriptionDoc => ({
    doctorName: "Dr Test",
    patient: { name: "Patient", age: "39", gender: "Male", address: "", weight: "", date: "16/08/2026", phone: "01700000000" },
    clinical: [], rx, advice: [], adviceTest: [], followUp: "",
  });

  it("emits no callout markup for any medicine", () => {
    const html = buildPrescriptionHtml(doc2(REPORTED));
    expect(html).not.toContain("rx-alert");
  });

  it("carries no callout stylesheet, and no red", () => {
    const html = buildPrescriptionHtml(doc2(REPORTED));
    expect(html).not.toContain(".rx-alert-line");
    expect(html).not.toContain("#c0392b"); // was the only red on the sheet
  });

  it("prints nothing extra on the privacy copy either", () => {
    const html = buildPrescriptionHtml({ ...doc2(REPORTED), extraPrivacyPage: true });
    expect(html).not.toContain("rx-alert");
  });

  it("leaves one row per medicine — the callout row is gone", () => {
    const html = buildPrescriptionHtml(doc2(REPORTED));
    // Every ℞ row still opens with a number cell; five medicines, five rows.
    expect(html.match(/<td class="rx-no">/g)).toHaveLength(REPORTED.length);
  });
});

// ⚕️ The Body Section's separator — reported 2026-09-12: "eikhane barale komale
// seta apply hoy na, ami print kore dekhsi" (moving this changes nothing, I
// printed and checked). It was saved to the database from the day the settings
// wizard was built and read by NOTHING: the sheet's two columns were hard-coded
// at 0.7fr / 1.7fr. These pin both halves of the fix — that an untouched slider
// still prints exactly what it always did, and that a moved one actually moves
// every width on the sheet, not just the grid.
describe("body section — the separator actually reaches the paper", () => {
  const A4: PrescriptionDoc["page"] = {
    unit: "in", width: "8.27", height: "11.69", marginLeft: "0.4", marginRight: "0.4",
    headerHeight: "0.5", footerHeight: "0.5",
  };
  // A4 printable width in the page's own unit: 8.27 - 0.4 - 0.4 = 7.47in.
  const A4_UNITS = 8.27 - 0.4 - 0.4;

  const sheet = (body?: PrescriptionDoc["body"], page = A4): PrescriptionDoc => ({
    doctorName: "Dr Test",
    patient: { name: "Patient", age: "39", gender: "Male", address: "", weight: "", date: "12/09/2026", phone: "01700000000" },
    clinical: [{ label: "Final diagnosis", items: ["Chronic hepatitis B"] }],
    rx: [{ drug: "Tablet. Napa 500 mg", dose: "1+1+1", duration: "5 days", instruction: "" }],
    advice: [], adviceTest: [], followUp: "", page, body,
  });

  // ⚕️ THE SAFETY RULE. Every prescription printed before this change must go on
  // printing identically — a doctor who never opens the Body Section must not
  // discover a new layout on the sheet they hand to a patient.
  it("prints byte-identical output when the slider was never moved", () => {
    const before = buildPrescriptionHtml(sheet(undefined));
    for (const body of [
      {},
      { split: "" },
      { split: "0" },
      { split: "abc" },
      { split: "-3" },
      { leftTopMargin: "", rightTopMargin: "", bottomLine: false },
    ]) {
      expect(buildPrescriptionHtml(sheet(body)), JSON.stringify(body)).toBe(before);
    }
    expect(bodyShares(A4, undefined)).toEqual(bodyShares(A4, { split: "" }));
  });

  it("puts the separator exactly where the slider says", () => {
    // Half the printable width -> a 50/50 sheet.
    const half = bodyShares(A4, { split: String(A4_UNITS / 2) });
    expect(half.left).toBeCloseTo(0.5, 4);
    expect(half.rx).toBeCloseTo(0.5, 4);
    // And a quarter -> 25/75.
    expect(bodyShares(A4, { split: String(A4_UNITS / 4) }).left).toBeCloseTo(0.25, 4);
    // The two always account for the whole width — no width goes missing.
    for (const s of ["1", "2", "3", "4", "5"]) {
      const { left, rx } = bodyShares(A4, { split: s });
      expect(left + rx).toBeCloseTo(1, 10);
    }
  });

  it("writes that split into the grid the browser lays out", () => {
    const html = buildPrescriptionHtml(sheet({ split: String(A4_UNITS / 2) }));
    expect(html).toContain("grid-template-columns: minmax(0, 0.500000fr) 0.5px minmax(0, 0.500000fr)");
  });

  // ⚕️ The whole reason this needed care. The ℞ table is sized from the split
  // too — if only the grid moved, the table would be measured for a track it no
  // longer has, which is the 2026-08-30 overflow (clinical column 209px -> 87px,
  // diagnosis one word per line).
  it("moves the Rx table's own width with the separator", () => {
    const narrowRx = rxTableInnerPx(A4, { split: String(A4_UNITS * 0.6) }); // big clinical column
    const wideRx = rxTableInnerPx(A4, { split: String(A4_UNITS * 0.2) });   // small clinical column
    expect(wideRx).toBeGreaterThan(narrowRx);
    // Untouched keeps the browser-measured A4 number this suite is built on.
    expect(Math.round(rxTableInnerPx(A4, { split: "" }))).toBe(A4_INNER);
  });

  // ⚕️ THE invariant, and the one a flat percentage cap got wrong. Measured on
  // the reported 18.5cm page: a 0.70 cap left the ℞ side 169px of track while
  // rxTableInnerPx's 160px FLOOR made the table 192px — the table wider than
  // the column holding it, which is the 2026-08-30 overflow all over again. The
  // ceiling has to come from the actual paper, so it is checked against real
  // page sizes here rather than against a constant.
  it("never lets the Rx table outgrow its own track, at any split on any paper", () => {
    const pages: PrescriptionDoc["page"][] = [
      A4,
      { unit: "cm", width: "18.5", height: "27", marginLeft: "2", marginRight: "0", headerHeight: "4.5", footerHeight: "3" },
      { unit: "in", width: "8.5", height: "11", marginLeft: "0.5", marginRight: "0.5", headerHeight: "0.5", footerHeight: "0.5" },
      { unit: "in", width: "5.8", height: "8.3", marginLeft: "0.4", marginRight: "0.4", headerHeight: "0.5", footerHeight: "0.5" },
      { unit: "cm", width: "14.8", height: "21", marginLeft: "1", marginRight: "1", headerHeight: "1.5", footerHeight: "1.5" },
    ];
    const RIGHT_PAD = 18, RX_NO = 32;
    for (const page of pages) {
      const perUnit = page!.unit === "cm" ? 37.8 : 96;
      const contentPx = (Number(page!.width) - Number(page!.marginLeft) - Number(page!.marginRight)) * perUnit;
      // Sweep the slider across the whole sheet, past both ends.
      for (let pct = -20; pct <= 130; pct += 5) {
        const split = String((contentPx / perUnit) * (pct / 100));
        const { left, rx } = bodyShares(page, { split });
        const label = `${page!.width}${page!.unit} @ ${pct}%`;

        expect(left + rx, label).toBeCloseTo(1, 10);
        // The ℞ table, serial column included, inside the track it is given.
        const track = contentPx * rx - RIGHT_PAD;
        expect(rxTableInnerPx(page, { split }) + RX_NO, label).toBeLessThanOrEqual(track + 0.001);
        // And the clinical column keeps a column, not a sliver.
        expect(contentPx * left, label).toBeGreaterThanOrEqual(Math.min(120, contentPx * DEFAULT_LEFT_SHARE) - 0.001);
      }
    }
  });

  // The top margins are distances on paper, so they carry the page's unit and
  // must NOT be written through SCALE_PX — they would then grow with the type.
  it("prints the per-column top margins in the page unit, unscaled", () => {
    const html = buildPrescriptionHtml(sheet({ leftTopMargin: "1.5", rightTopMargin: "0.25" }));
    expect(html).toContain("padding-top: 1.5in;");
    expect(html).toContain("padding-top: 0.25in;");
    expect(html).not.toMatch(/padding-top: calc\(var\(--k/);
  });

  it("keeps the unit the doctor chose", () => {
    const cm: PrescriptionDoc["page"] = { ...A4, unit: "cm", width: "18.5", height: "27", marginLeft: "2", marginRight: "0" };
    expect(buildPrescriptionHtml(sheet({ leftTopMargin: "2" }, cm))).toContain("padding-top: 2cm;");
  });

  it("draws the bottom rule only when it is asked for", () => {
    expect(buildPrescriptionHtml(sheet({ bottomLine: true }))).toMatch(/\.body \{[^}]*border-bottom: 1px solid #444;/);
    expect(buildPrescriptionHtml(sheet({ bottomLine: false }))).not.toMatch(/\.body \{[^}]*border-bottom/);
  });
});

// ⚕️ Header Section — what the doctor designs in Prescription settings prints
// at the top of the PRINTABLE area (physician's decision, 2026-10-07: "header a
// ja likhbo oita printable area a print hobe"). Until then the editor's output
// reached no paper at all; the top band above it is the Top margin and stays
// blank for a pre-printed pad. The HTML arrives already sanitised — the builder
// runs without a DOM and must not be trusted to clean it.
const signedDoc = (over: Partial<PrescriptionDoc> = {}): PrescriptionDoc => ({
  doctorName: "Dr Test",
  patient: { name: "Patient", age: "39", gender: "Male", address: "", weight: "", date: "07/10/2026", phone: "01700000000" },
  clinical: [], rx: REPORTED, advice: [], adviceTest: [], followUp: "", ...over,
});

describe("header section — what the doctor designed prints at the top of the printable area", () => {
  const base = (): PrescriptionDoc => signedDoc({ extraPrivacyPage: true });
  const header = (over: Partial<NonNullable<PrescriptionDoc["header"]>>): NonNullable<PrescriptionDoc["header"]> =>
    ({ split: false, align: "left", html: "", leftHtml: "", rightHtml: "", ...over });

  it("prints byte-identical output when no header was written", () => {
    const before = buildPrescriptionHtml(base());
    for (const h of [
      header({}),
      header({ html: "<div><br></div>" }),
      header({ html: "<p>&nbsp;</p><div>  </div>" }),
      header({ split: true, leftHtml: "<div><br></div>", rightHtml: "" }),
      // Only the half the doctor is NOT using carries text — the split wins.
      header({ split: true, html: "<b>Dr X</b>" }),
      header({ split: false, leftHtml: "<b>Dr X</b>", rightHtml: "<b>Y</b>" }),
    ]) {
      expect(buildPrescriptionHtml({ ...base(), header: h })).toBe(before);
    }
    expect(before).toContain('<div class="head"></div>');
  });

  it("prints the header inside the sheet, above the rule, on both pages", () => {
    const html = buildPrescriptionHtml({ ...base(), header: header({ html: "<h3>Dr. A Zubayer Khan</h3><div>MBBS (DMC), FCPS (Hematology)</div>", align: "center" }) });
    const heads = html.match(/<div class="head">([\s\S]*?)<\/div>\s*<div class="pt">/g) ?? [];
    expect(heads, "one header per printed page").toHaveLength(2);
    for (const h of heads) {
      expect(h).toContain('<div class="head-body" style="text-align: center">');
      expect(h).toContain("<h3>Dr. A Zubayer Khan</h3><div>MBBS (DMC), FCPS (Hematology)</div>");
    }
    // Inside the printable box: the header is part of the page content the
    // fitting script measures, never a page margin.
    expect(html.indexOf('<div class="pagecontent">')).toBeLessThan(html.indexOf('<div class="head-body"'));
    expect(html).not.toContain('<div class="head"></div>');
  });

  it("prints the two halves of a split header side by side, in their own boxes", () => {
    const html = buildPrescriptionHtml({ ...base(), header: header({ split: true, leftHtml: "<b>Left clinic</b>", rightHtml: "<i>Right hours</i>" }) });
    expect(html).toContain('<div class="head-split"><div class="head-half">');
    expect(html).toContain('<div class="head-half"><b>Left clinic</b></div><div class="head-half"><i>Right hours</i></div>');
    // One empty half still prints the other.
    const oneSide = buildPrescriptionHtml({ ...base(), header: header({ split: true, leftHtml: "", rightHtml: "<i>Right hours</i>" }) });
    expect(oneSide).toContain('<div class="head-half"></div><div class="head-half"><i>Right hours</i></div>');
    // The grid is two minmax(0, …) tracks, so a long word in one half can never
    // push the other off the page (the same rule .body and .pt carry).
    expect(oneSide).toMatch(/\.head-split \{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  });

  it("keeps a header that is only a logo", () => {
    const html = buildPrescriptionHtml({ ...base(), header: header({ html: '<img src="https://muqsithealthsystem.com/uploads/logo.png" width="120">' }) });
    expect(html).toContain('<img src="https://muqsithealthsystem.com/uploads/logo.png" width="120">');
    // …and never lets it run past the printable width.
    expect(html).toMatch(/\.head img \{[^}]*max-width: 100%/);
  });

  it("falls back to left alignment for an alignment it does not know", () => {
    const html = buildPrescriptionHtml({ ...base(), header: header({ html: "<b>Dr X</b>", align: "middle" as unknown as "left" }) });
    expect(html).toContain('<div class="head-body" style="text-align: left">');
  });

  it("does not grow the header's type with the page-fill factor", () => {
    // The sizes in the header are the doctor's own (set in the editor) and
    // must print as designed, so no --k reaches .head.
    const html = buildPrescriptionHtml({ ...base(), header: header({ html: "<b>Dr X</b>" }) });
    const headRules = html.match(/\.head[^{]*\{[^}]*\}/g) ?? [];
    expect(headRules.length).toBeGreaterThan(0);
    for (const r of headRules) expect(r).not.toContain("var(--k");
  });
});

// ⚕️ Footer Section — the same rule as the header, at the other end of the
// printable area (physician's decision, 2026-10-07: "footer o print hbe"). It
// prints in the repeating page foot UNDER the signature row, so the signature
// stays where it was fixed and the doctor's own strip (chamber, hours,
// contact) is the last thing on every page.
describe("footer section — what the doctor designed prints at the foot of the printable area", () => {
  const base = (): PrescriptionDoc => signedDoc({ extraPrivacyPage: true });

  it("prints byte-identical output when no footer was written", () => {
    const before = buildPrescriptionHtml(base());
    for (const f of ["", "<div><br></div>", "<p>&nbsp;</p>", "  "]) {
      expect(buildPrescriptionHtml({ ...base(), footerHtml: f })).toBe(before);
    }
    expect(before).not.toContain('class="foot-body"');
  });

  it("prints the footer in the page foot, under the signature row, on both pages", () => {
    const html = buildPrescriptionHtml({ ...base(), footerHtml: "<div><b>Chamber:</b> Popular Diagnostic, Dhanmondi · Sat–Thu 5–9 pm</div>" });
    const foots = html.match(/<td class="pagefoot">([\s\S]*?)<\/td>/g) ?? [];
    expect(foots, "one foot per printed page").toHaveLength(2);
    for (const f of foots) {
      const sign = f.indexOf('class="sign"');
      const footer = f.indexOf('<div class="foot-body"><div><b>Chamber:</b> Popular Diagnostic, Dhanmondi · Sat–Thu 5–9 pm</div></div>');
      expect(sign).toBeGreaterThan(-1);
      expect(footer).toBeGreaterThan(sign);
    }
  });

  it("keeps a footer that is only a picture, bounded to the printable width", () => {
    const html = buildPrescriptionHtml({ ...base(), footerHtml: '<img src="https://muqsithealthsystem.com/uploads/strip.png">' });
    expect(html).toContain('<div class="foot-body"><img src="https://muqsithealthsystem.com/uploads/strip.png"></div>');
    expect(html).toMatch(/\.foot-body img \{[^}]*max-width: 100%/);
  });

  it("does not grow the footer's type with the page-fill factor", () => {
    const html = buildPrescriptionHtml({ ...base(), footerHtml: "<b>x</b>" });
    const rules = html.match(/\.foot-body[^{]*\{[^}]*\}/g) ?? [];
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) expect(r).not.toContain("var(--k");
  });
});

// ⚕️ The signature is FIXED at the foot of the page (physician's decision,
// 2026-10-07: "name sob somoi nicha fixed thakbe"). It used to hang under the
// last ℞ line, so on a short prescription the doctor signed in the middle of
// the sheet and the space below stayed blank. It now lives in the same
// repeating <tfoot> as the brand bar, and in print the page grid is stretched
// to the printable height so that foot sits at the bottom of the paper.
describe("the signature is fixed at the foot of the page", () => {
  it("prints the signature in the page foot beside the brand bar, not under the ℞ list", () => {
    const html = buildPrescriptionHtml(signedDoc({ extraPrivacyPage: true }));
    const foots = html.match(/<td class="pagefoot">([\s\S]*?)<\/td>/g) ?? [];
    expect(foots, "one foot per printed page").toHaveLength(2);
    for (const f of foots) {
      expect(f).toContain('<div class="foot">');
      expect(f).toContain('class="bb-mhs"');
      expect(f).toContain('<div class="sign"><span class="line">Dr Test</span></div>');
    }
    // Nothing of it is left on the ℞ side.
    const rights = html.match(/<div class="right">([\s\S]*?)<\/div>\s*<\/div>\s*<\/div><\/td>/g) ?? [];
    expect(rights).toHaveLength(2);
    for (const r of rights) expect(r).not.toContain('class="sign"');
  });

  it("still prints a line to sign on when the doctor has no name on record", () => {
    const html = buildPrescriptionHtml(signedDoc({ doctorName: "" }));
    expect(html).toContain('<div class="sign"><span class="line">Signature</span></div>');
  });

  it("reserves room above the line to sign in, and lays the foot out brand-left, signature-right", () => {
    const html = buildPrescriptionHtml(signedDoc());
    expect(html).toMatch(/\.foot \{[^}]*display: flex;[^}]*align-items: flex-end;[^}]*justify-content: space-between;/);
    expect(html).toMatch(/\.sign \{[^}]*margin-top: 56px;/);
  });

  it("stretches the page grid to the printable height in print, less a hair so it can never spill", () => {
    // A4 with 0.5in bands: 11.69in − 0.5in − 0.5in.
    const html = buildPrescriptionHtml(signedDoc());
    expect(html).toMatch(/@media print \{[\s\S]*\.pagegrid \{ height: calc\(11\.69in - 0\.5in - 0\.5in - 4px\); \}/);
    // …in the doctor's own unit when they chose cm.
    const cm = buildPrescriptionHtml({
      ...signedDoc(),
      page: { unit: "cm", width: "18.5", height: "27", marginLeft: "2", marginRight: "1", headerHeight: "4.5", footerHeight: "3" },
    });
    expect(cm).toMatch(/@media print \{[\s\S]*\.pagegrid \{ height: calc\(27cm - 4\.5cm - 3cm - 4px\); \}/);
  });
});

// ⚕️ A clinical line prints exactly as the doctor wrote it. A leading "Past:"
// used to be stripped from EVERY field (a leftover from legacy drug-history
// entries), so "Past: TB, treated" printed as "TB, treated" — a past illness
// read as a current one on the legal document.
describe("clinical lines print verbatim", () => {
  const withClinical = (clinical: PrescriptionDoc["clinical"]): PrescriptionDoc => ({
    doctorName: "Dr Test",
    patient: { name: "Patient", age: "39", gender: "Male", address: "", weight: "", date: "29/09/2026", phone: "01700000000" },
    clinical, rx: [], advice: [], adviceTest: [], followUp: "",
  });

  it("keeps a leading Past: / Current: on a History line", () => {
    const html = buildPrescriptionHtml(withClinical([{ label: "History", items: ["Past: TB, treated", "Current: smoker"] }]));
    expect(html).toContain("<li>Past: TB, treated</li>");
    expect(html).toContain("<li>Current: smoker</li>");
  });

  it("still prints legacy Current:/Past: drug-history entries as the drug name only", () => {
    const html = buildPrescriptionHtml(withClinical([
      { label: "Drug history", items: ["Past: Losartan 50mg — 1+0+1 — after food — continuing", "Current(cont): 0+0+1 —  — 7 days"] },
    ]));
    expect(html).toContain("<li>Losartan 50mg</li>");
    expect(html).not.toContain("Past: Losartan");
    expect(html).not.toContain("0+0+1");
  });

  // ⚕️ A drug-history NOTE is free text, not a medicine: printing it through the
  // name-only cut dropped everything after the first " — ".
  it("prints a drug-history (note) entry whole, never cut at ' — '", () => {
    const html = buildPrescriptionHtml(withClinical([
      { label: "Drug history", items: ["05/03/2026(note): Stopped warfarin — GI bleed", "Past(note): allergic to penicillin — rash"] },
    ]));
    expect(html).toContain("<li>Stopped warfarin — GI bleed</li>");
    expect(html).toContain("<li>allergic to penicillin — rash</li>");
    expect(html).not.toContain("<li>Stopped warfarin</li>");
  });
});

// ⚕️ A line too long for the ℞ pad wraps CLEANLY, and a sheet that runs onto a
// second page never cuts a medicine in two (physician's report, 2026-11-15:
// "after printing, the lines come out misaligned and messy").
//
// Measured in Chromium's own PDF (Playwright `page.pdf`, read back through its
// viewer) on A5, 6x9in and 15x21cm pages before the change: medicine 8 stood at
// the foot of page 1 with its name and the start of its description, and the
// rest of it — "prefilled pen" and the DOSE "20 units subcutaneous at bedtime" —
// began page 2 with no name above it. A tapering line could be parted from its
// medicine the same way. A number was parted from its unit ("Napa Extra 500 /
// mg+65 mg"), and the serial (14px), name (13px) and food/duration (11px) hung
// from the top of the row, each on its own baseline, up to 2px apart.
//
// Most of what fixes it is print-only CSS, which no other check in this suite can
// see, so the rules are pinned here as markup; the page breaks themselves can
// only be seen in a browser (docs/rules/printing.md names how it was checked).
describe("a long ℞ line wraps cleanly", () => {
  const sheet = (rx: RxLine[]): PrescriptionDoc => ({
    doctorName: "Dr Test",
    patient: { name: "Patient", age: "39", gender: "Male", address: "", weight: "", date: "15/11/2026", phone: "01700000000" },
    clinical: [], rx, advice: [], adviceTest: [], followUp: "",
  });
  const taper = (dose: string): RxLine => ({ drug: "", dose, duration: "Continue", instruction: "" });

  describe("glueUnits keeps a number with its unit", () => {
    it.each([
      ["500 mg", `500${NB}mg`],
      ["Napa Extra 500 mg+65 mg", `Napa Extra 500${NB}mg+65${NB}mg`],
      ["3.35 gm/5 ml", `3.35${NB}gm/5${NB}ml`],
      ["100 IU/ml", `100${NB}IU/ml`],
      ["20 units subcutaneous at bedtime", `20${NB}units subcutaneous at bedtime`],
      ["5 days", `5${NB}days`],
      ["1 month", `1${NB}month`],
      ["30 min before meal", `30${NB}min before meal`],
      ["৫ দিন", `৫${NB}দিন`],
      ["১ চামচ", `১${NB}চামচ`],
      // A whole number and its half (`parseDose`'s `2.5 0 0`, physician
      // 07/12/2026): broken at the space, "2" over "½+0+0" reads as two doses.
      ["2 ½+0+0", `2${NB}½+0+0`],
      ["1 ½+1 ½+0", `1${NB}½+1${NB}½+0`],
    ])("%j", (typed, glued) => {
      expect(glueUnits(typed)).toBe(glued);
    });

    it("leaves everything that is not a number and its unit alone", () => {
      for (const typed of [
        "1+0+1 before meal", "2-4TSF at night if constipation", "Continue", "Before meal",
        "12 hourly", "5 mgx", "2 tablespoon", "Tablet. Napa", "Take 1 or 2",
      ]) {
        expect(glueUnits(typed), typed).toBe(typed);
      }
    });

    // The printed text is the typed text: a non-breaking space is the same ink as
    // a space, so nothing may be added, lost or reordered.
    it("never adds, loses or reorders a character", () => {
      for (const typed of [
        "Capsule (Enteric Coated). Sergel 40 mg", "Oral Solution. Avolac 3.35 gm/5 ml", "2-4tsf at night",
        "10 mg + 5 mg", "500   mg", "1 month", "১+০+১", "Inj. 5-FU 500 mg in 250 ml", "after 2 hours",
      ]) {
        const back = glueUnits(typed).split(NB).join(" ");
        expect(back.replace(/\s+/g, " ")).toBe(typed.replace(/\s+/g, " "));
      }
    });

    it("is the same when applied twice", () => {
      const once = glueUnits("Tablet. Napa 500 mg, 5 days, 20 units");
      expect(glueUnits(once)).toBe(once);
    });

    it("reaches the dose, the food and the duration as well as the name", () => {
      const html = buildPrescriptionHtml(sheet([line("Inj. Lantus 100 IU/ml", "20 units at bedtime", "2 weeks", "30 min before meal")]));
      expect(html).toContain(`Inj. <b>Lantus</b> 100${NB}IU/ml`);
      // The food prints on the dose line since 04/12/2026, glued as one line.
      expect(html).toContain(`>20${NB}units at bedtime · 30${NB}min before meal</span>`);
      const half = buildPrescriptionHtml(sheet([line("Tablet. Mave 135 mg", "2 ½+0+0", "7 days", "")]));
      expect(half).toContain(`>2${NB}½+0+0</span>`);
      expect(html).toContain(`>2${NB}weeks</td>`);
    });

    // The word a column has to fit is the GLUED pair. Measured as "months" alone,
    // a column squeezed to its fair share was set narrower than "12 months" and
    // the pair broke after all.
    it("is what a squeezed column is measured against", () => {
      const rows = [line("Capsule (Enteric Coated). Esomeprazole Magnesium Trihydrate 40 mg", "1+0+1", "12 months")];
      const fake = (t: string, px: number, bold: boolean) => t.length * px * (bold ? 0.5 : 0.47);
      const lay = layoutRxColumns(rows, 100, fake);
      expect(lay.cols[1] - CELL_PAD_PX).toBeGreaterThanOrEqual(fake("12 months", MID_PX, false));
    });
  });

  // ⚕️ A glued pair cannot break at its space, so in a cell too narrow for it the
  // browser breaks it between DIGITS: on an A6 sheet "500 mg+65 mg" printed as
  // "500 mg+6" over "5 mg" — a 65 mg strength read as 6 and 5 (found in review,
  // 2026-11-15). The glue is therefore applied only where the glued pair fits.
  describe("glue only where the glued pair fits its cell", () => {
    const fake = (t: string, px: number, bold: boolean) => t.length * px * (bold ? 0.5 : 0.47);
    const label = "Tablet. Napa Extra 500 mg+65 mg";
    const gluedLabel = glueUnits(label);
    const word = fake(`500${NB}mg+65${NB}mg`, DRUG_PX, true);

    it("glues when the widest glued word fits, and prints the text untouched when it does not", () => {
      expect(glueWhereItFits(label, DRUG_PX, true, word + 1, fake)).toBe(gluedLabel);
      expect(glueWhereItFits(label, DRUG_PX, true, word, fake)).toBe(gluedLabel);
      // Narrower than the glued word: exactly what was typed, breakable at its spaces.
      expect(glueWhereItFits(label, DRUG_PX, true, word - 1, fake)).toBe(label);
      expect(glueWhereItFits(label, DRUG_PX, true, 10, fake)).toBe(label);
    });

    it("has nothing to decide when there is nothing to glue", () => {
      expect(glueWhereItFits("1+0+1", MID_PX, false, 1, fake)).toBe("1+0+1");
      expect(glueWhereItFits("", MID_PX, false, 1, fake)).toBe("");
    });

    const page = (widthIn: number): PrescriptionDoc["page"] => ({
      unit: "in", width: String(widthIn), height: "11", marginLeft: "0.4", marginRight: "0.4", headerHeight: "0.5", footerHeight: "0.5",
    });
    const rows = [
      line("Tablet. Napa Extra 500 mg+65 mg", "1+1+1", "12 months", "30 min before meal"),
      line("Oral Solution. Avolac 3.35 gm/5 ml", "2-4TSF at night if constipation", "Continue", "Before meal"),
      line("Injection. Insulin Glargine 100 IU/ml (Lantus SoloStar)", "20 units subcutaneous at bedtime", "2 weeks"),
      { drug: "", dose: "0+0+2 for 10 days", duration: "7 days", instruction: "" },
      line("Tablet. Napa 500 mg", "1+0+1", "1000 months", "1000000 minutes before meal"),
      // No dose line: the dots end the NAME's line, so the name has their room
      // less (independent review, 04/12/2026).
      line("Tablet. Napa Extra 500 mg+65 mg", "", "5 days"),
    ];
    // The builder's estimate when no canvas exists (EM_PER_CHAR) — what vitest runs on.
    const EM = 0.58;
    const wide = (token: string, px: number) => token.length * px * EM;

    // ⚕️ The columns are modelled on a table that is never narrower than 160px; on
    // a page whose ℞ side is narrower than that the real table is smaller than the
    // one the glue was checked against (second review, 2026-11-15). Nothing is
    // glued there: the sheet prints as it did before the glue.
    it("glues nothing on a page whose ℞ side is under the table's 160px floor", () => {
      const narrow = buildPrescriptionHtml({ ...sheet(rows), page: page(3) });
      expect(narrow.includes(NB)).toBe(false);
      // …and the same rows on an ordinary page do glue (the test is not vacuous).
      expect(buildPrescriptionHtml({ ...sheet(rows), page: page(6) }).includes(NB)).toBe(true);
    });

    // A tapering dose sits beside the ↳, whose width is only estimated.
    it("never glues the dose of a tapering row", () => {
      const html = buildPrescriptionHtml(sheet([
        line("Capsule. Lenva 4 mg", "0+0+1", "7 days"),
        { drug: "", dose: "20 units at bedtime", duration: "Continue", instruction: "" },
      ]));
      const taperDose = /<span class="rx-dose-inline"[^>]*>([^<]*)<\/span>/.exec(html)![1];
      expect(taperDose).toBe("20 units at bedtime");
    });

    // The invariant itself, over every page width a doctor could set: no word the
    // printed sheet glues is wider than the cell it sits in.
    it("never prints a glued word wider than its cell, at any page width", () => {
      let glued = 0;
      let withheld = 0;
      for (let w = 2.5; w <= 9.01; w += 0.125) {
        const pg = page(w);
        const html = buildPrescriptionHtml({ ...sheet(rows), page: pg });
        const lay = layoutRxColumns(rows, rxTableInnerPx(pg));
        const room = (i: number) => lay.cols[i] - CELL_PAD_PX;
        const cells = [...html.matchAll(/<tr[^>]*>\s*<td class="rx-no">[^<]*<\/td>\s*<td class="rx-drug"[^>]*>([\s\S]*?)<\/td>\s*<td class="rx-mid rx-dur"[^>]*>([\s\S]*?)<\/td>/g)];
        expect(cells.length, `width ${w}`).toBe(rows.length);
        cells.forEach((m, r) => {
          const parts: [string, number, number][] = [];
          // name block, dose line (dose · food since 04/12/2026, or the inline
          // dose of a taper), duration. A dose line of a row with a duration
          // shares its line with the dots, so its room is what they leave.
          const name = /<span class="rx-name(?: rx-lead)?">(?:<span class="rx-line">)?([\s\S]*?)<\/span>/.exec(m[1]);
          const dose = /<span class="rx-dose(?:-inline| rx-lead)?"[^>]*>(?:<span class="rx-line">)?([\s\S]*?)<\/span>/.exec(m[1]);
          const lead = m[2].trim() ? LEAD_PX : 0;
          if (name) parts.push([name[1].replace(/<\/?b>/g, ""), DRUG_PX, room(0) - (dose ? 0 : lead)]);
          if (dose) parts.push([dose[1], MID_PX, room(0) - lead]);
          parts.push([m[2], MID_PX, room(1)]);
          for (const [text, px, cell] of parts) {
            for (const token of text.split(/[ \t\r\n]+/)) {
              if (!token.includes(NB)) continue;
              glued += 1;
              expect(wide(token, px), `${JSON.stringify(token)} in a ${cell}px cell at ${w} in`).toBeLessThanOrEqual(cell + 0.0001);
            }
          }
          // The widest label is withheld at the narrow end, glued at the wide end.
          if (r === 0 && name && !name[1].includes(NB)) withheld += 1;
        });
      }
      // Not vacuous: the sweep saw pairs glued AND pairs left alone.
      expect(glued).toBeGreaterThan(0);
      expect(withheld).toBeGreaterThan(0);
    });
  });

  describe("a medicine is never cut across two pages", () => {
    it("stops a ℞ row from splitting at a page break", () => {
      const html = buildPrescriptionHtml(sheet(REPORTED));
      expect(html).toContain(".right table tr { break-inside: avoid; page-break-inside: avoid; }");
    });

    it("keeps a tapering line on the page of the medicine it continues — and nothing else", () => {
      const html = buildPrescriptionHtml(sheet([
        line("Capsule. Lenva 4 mg", "0+0+1", "7 days"),   // 1. keeps the next
        taper("0+0+2"),                                   //    keeps the next
        taper("0+0+3"),                                   //    last of the chain
        line("Tablet. Napa 500 mg", "1+1+1", "5 days"),   // 2. followed by a note, not a taper
        { drug: "Bed rest", dose: "", duration: "", instruction: "", isNote: true },
        line("Tablet. Seclo 20 mg", "1+0+0", "5 days"),   // 3. last row
      ]));
      const rows = [...html.matchAll(/<tr( class="([^"]*)")?>\s*<td class="rx-no"/g)].map((m) => m[2] ?? "");
      expect(rows).toEqual(["rx-keep-next", "rx-keep-next", "", "", "", ""]);
      expect(html).toContain(".right table tr.rx-keep-next { break-after: avoid; page-break-after: avoid; }");
    });

    it("keeps a heading with the lines under it, and a line whole", () => {
      const html = buildPrescriptionHtml(sheet(REPORTED));
      expect(html).toMatch(/\.block-title \{ break-after: avoid; page-break-after: avoid; break-inside: avoid;/);
      expect(html).toContain(".rx-symbol { break-after: avoid; page-break-after: avoid; }");
      expect(html).toContain("li, .followup { break-inside: avoid; page-break-inside: avoid; }");
    });
  });

  it("sets the serial, the name and the food / duration on ONE baseline", () => {
    const html = buildPrescriptionHtml(sheet(REPORTED));
    expect(html).toContain(".rx-no, .rx-drug, .rx-mid, .rx-note { vertical-align: baseline; }");
  });

  it("gives a block after the ℞ table room above it", () => {
    const html = buildPrescriptionHtml(sheet(REPORTED));
    expect(html).toContain(".right table + .block { margin-top: 12px; }");
  });

  // The foot is a repeating <tfoot>: it prints under every page ONLY if it is
  // short enough, and a foot that wrapped onto a second line (flex-wrap, tried on
  // 2026-11-15 to stop the brand bar being squeezed on a narrow page) was taller
  // than Chromium repeats — pages 1 to 3 of a four-page sheet then printed with
  // no signature at all. So the foot stays ONE row, and gives way inside it.
  it("keeps the foot one row, so the signature repeats under every page", () => {
    const html = buildPrescriptionHtml(sheet(REPORTED));
    const foot = /\.foot \{([^}]*)\}/.exec(html)![1];
    expect(foot).not.toMatch(/flex-wrap/);
    // The brand bar never shrinks below its own content; the signature gives way.
    expect(html).toMatch(/\.brandbar \{[^}]*flex: 1 0 auto;/);
    expect(html).toMatch(/\.sign \{[^}]*flex: 0 1 auto; min-width: 0;/);
    expect(html).toContain("min-width: min(200px, 100%);");
  });
});
