// Builds a clean, printable A4 prescription as an HTML string. Opened in a new
// window so the doctor can review and "Save as PDF" / print from the browser.

import { groupFindingsByDate } from "./investigationOrder";
import { maskMobile, maskName } from "./rxPrivacy";
import { splitDrugLabel } from "./rxShorthand";

export interface RxLine {
  drug: string;
  dose: string;
  duration: string;
  instruction: string;
  // A free-typed instruction line — printed across the full width, no number.
  isNote?: boolean;
}

// ⚕️ NO prescribing warning is printed. The "MHS is suggesting" advice is a
// live aid to the doctor while they write, and the physician's decision
// (2026-08-17) is that it must not survive onto the document: the printed
// prescription and the saved copy show exactly what the doctor entered and
// nothing the system inferred. A red callout under the medicine WAS printed
// earlier the same day; `prescriptionDoc.test.ts` pins its absence so it cannot
// come back as a tidy-up. Restoring it is a product decision.

export interface PrescriptionDoc {
  doctorName: string;
  patient: {
    name: string;
    age: string;
    gender: string;
    address: string;
    weight: string;
    date: string;
    phone: string;
  };
  clinical: { label: string; items: string[] }[];
  /**
   * ⚕️ "H/O drug hypersensitivity and High-Alert Medication" (physician's
   * sheet, 31/10/2026), one printed line each, already worded
   * (`lib/drugSafety.ts#printLines`). Printed in the clinical column directly
   * after Drug history, marked in red, whenever there is a line — it has no
   * ⊘ Hide. Absent or empty ⇒ the sheet is exactly as before (pinned by the
   * whole-document snapshots). Not on the privacy copy, which carries no
   * clinical column at all.
   */
  drugSafety?: string[];
  rx: RxLine[];
  advice: string[];
  adviceTest: string[];
  followUp: string;
  // The words before `followUp`; "Follow-up:" unless the text is already a full sentence (the dated line).
  followUpLabel?: string;
  // OPD only: print a second "privacy" page after the full one. On that page the
  // patient's identity (name + mobile) is masked and the clinical assessment is
  // hidden, so it can be handed to a pharmacy/lab without exposing who/what.
  extraPrivacyPage?: boolean;
  // Page size + margins from Prescription settings (in/cm). When omitted the
  // sheet falls back to A4. headerHeight/footerHeight are the TOP and BOTTOM
  // margins (the settings screen calls them that since 2026-10-07; the field
  // names are the stored ones) — blank bands outside the printable area, for a
  // pre-printed pad.
  page?: {
    unit: "in" | "cm";
    width: string;
    height: string;
    marginLeft: string;
    marginRight: string;
    headerHeight: string;
    footerHeight: string;
  };
  // Body section from Prescription settings. Absent — and a blank `split` —
  // print exactly as the sheet always has, so a doctor who never opens that
  // step sees no change whatsoever.
  body?: PrescriptionBody;
  // Header Section from Prescription settings. Absent — or with nothing
  // visible in it — prints exactly as the sheet always has.
  header?: PrescriptionHeader;
  // Footer Section from Prescription settings, the header's twin at the foot
  // of the printable area (physician's decision, 2026-10-07: "footer o print
  // hbe"). Sanitised by the caller, like the header. Absent or blank ⇒ nothing.
  footerHtml?: string;
  /**
   * ⚕️ Admin → Profile settings → "Remove MHS logo" (physician's sheet,
   * 16/11/2026: "even prescription theke muqsit er logo chola jabe, print hobe
   * na"): the PRACTICE's setting, so the doctor's own sheet leaves the MHS mark
   * off the foot of every page. "By EXHORT" stays ("developed by exhort
   * thakbe"). Only `true` removes it: absent, false — or anything else — prints
   * exactly as the sheet always has (pinned by the whole-document snapshots).
   */
  hideMhsLogo?: boolean;
}

/**
 * The Header Section of Prescription settings, as it reaches the printed sheet.
 *
 * ⚕️ Wired up 2026-10-07 (physician's decision: "header a ja likhbo oita
 * printable area a print hobe"). The editor's output had been saved since the
 * wizard was built and printed by nothing; `.head` was deliberately empty
 * because the band above it was thought of as a pre-printed letterhead. The
 * physician's call is that the band is a MARGIN (Top margin, blank) and the
 * header they design prints INSIDE the printable area, above the rule and the
 * patient details, on every page.
 *
 * The HTML arrives ALREADY SANITISED (`sanitizeHtml(…, { images: true })` in
 * the caller). The builder runs without a DOM — the snapshot tests pin it in
 * node — so it cannot clean markup itself and must never be handed raw editor
 * output.
 */
export interface PrescriptionHeader {
  /** Two side-by-side boxes (`leftHtml` / `rightHtml`) instead of one. */
  split: boolean;
  /** Alignment of the single box. Anything unknown prints left. */
  align: "left" | "center" | "right";
  html: string;
  leftHtml: string;
  rightHtml: string;
}

/**
 * The Body Section of Prescription settings, as it reaches the printed sheet.
 *
 * ⚕️ Wired up 2026-09-12. These four values were saved to the database from the
 * day the settings wizard was built and read by NOTHING — the sheet's two
 * columns were hard-coded at 0.7fr / 1.7fr — so moving the separator slider
 * changed the on-screen preview and never the paper (physician's report).
 *
 * All measurements are in the PAGE's unit (in/cm), and `split` is measured from
 * the left edge of the PRINTABLE box (page minus left/right margin) — the same
 * origin `BodySection` in the settings screen measures from, so the number
 * under the slider is the number that prints.
 */
export interface PrescriptionBody {
  /** Separator position. "" / absent ⇒ the sheet's historic 0.7 / 1.7 split. */
  split?: string;
  /** Top padding on the clinical (left) column. */
  leftTopMargin?: string;
  /** Top padding on the ℞ (right) column. */
  rightTopMargin?: string;
  /** Draw a rule under the whole body. */
  bottomLine?: boolean;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ⚕️ A number is never parted from its unit by a line break.
//
// When an ℞ cell is too narrow for its text the browser wraps at the spaces, and
// it did so between "500" and "mg" — "Napa Extra 500 / mg+65 mg", "Esoral 20 /
// mg" — which leaves a figure alone at the end of one line and its unit at the
// start of the next. A non-breaking space between the number and a UNIT keeps
// the pair on one line. Only the listed units: gluing every word after a digit
// would make long unbreakable runs ("1+0+1 before") for no reason.
//
// It is the same character on paper as a space and changes no stored text; only
// the printed ℞ cells go through it. The words of a cell are measured AFTER it
// (`widestWordIn`), so a glued pair is the word a column has to fit.
const UNIT_WORDS = [
  "mg", "mcg", "µg", "μg", "g", "gm", "kg", "ml", "l", "iu", "u", "unit", "units",
  "tsf", "tsp", "tbsp", "cc", "mmol", "meq", "%", "day", "days", "week", "weeks", "month",
  "months", "year", "years", "hour", "hours", "hr", "hrs", "min", "mins", "minute", "minutes",
  "tab", "tabs", "tablet", "tablets", "cap", "caps", "capsule", "capsules", "drop", "drops",
  "puff", "puffs", "time", "times",
  // Not a unit: the half of a dose `parseDose` writes as `2 ½` (`2.5 0 0`,
  // physician 07/12/2026). Broken at its space, "2" over "½+0+0" reads as two
  // doses, so it is kept with its number like a unit, where it fits.
  "½",
  // Bangla: day, week, month, year, minute, spoon.
  "দিন", "সপ্তাহ", "মাস", "বছর", "মিনিট", "চামচ",
];
// "µg" is listed twice on purpose: U+00B5 (micro sign) and U+03BC (Greek mu) are
// both typed for it, and they look the same.
const NUMBER_THEN_UNIT = new RegExp(
  "([0-9\\u09E6-\\u09EF])[ \\t]+(?=(?:" + UNIT_WORDS.join("|") + ")(?![A-Za-z\\u0980-\\u09FF]))",
  "gi",
);
// U+00A0, spelled out: a literal one is invisible in source and gets "tidied" into a plain space.
const NBSP = String.fromCharCode(0xa0);
export const glueUnits = (s: string): string => s.replace(NUMBER_THEN_UNIT, "$1" + NBSP);

// ── Rx table: every cell on ONE line ────────────────────────────────────────
// ⚠️ This block said "one type size for the whole sheet" until 2026-09-12. It
// is no longer one size: the medicine NAME prints at `DRUG_PX` and everything
// else in the table — the dose line under it, food, duration, a note row — at
// the smaller `MID_PX`. The "14px" this comment refers to below is history;
// read the constants.
// A doctor reads "Tablet. Barcavir 0.5 mg" as a single phrase and a dispenser
// reads the printed sheet the same way; broken across three lines it reads as
// three separate things, which on a legal medical document is a misread risk,
// not a cosmetic one. The same is true of a dose like "2-4tsf at night if
// constipation".
//
// So the columns are not fixed percentages. Each one is measured against the
// widest thing it actually has to carry and given exactly that share of the
// row, which is what stops an empty "food" column from holding width the dose
// column needs. When the four together do not fit, the dose / food / duration
// columns are capped at an equal share of the row (never below their own
// longest word) and every remaining pixel goes to the drug names — see
// `fitColumns`.
//
// THE SHEET IS SIZED TO FILL THE PAGE (physician's decision, 2026-08-28,
// superseding the fixed-14px rule of 2026-08-26). A prescription with six
// medicines printed at 14px on A4 left two thirds of the page blank and came
// back "so small it is not readable". So 14px is now the FLOOR, not the size:
// the whole sheet is scaled up by one factor `--k` until it fills the printable
// page, and `--k` is chosen inside the document itself, where the browser can
// measure what it actually rendered rather than a builder guessing at it.
//
// Two things bound `--k`, and both are hard bounds:
//   · the page height — the sheet must never spill onto a second page it did
//     not need, and
//   · this table's own width — every ℞ cell stays on ONE line, so `--k` can
//     never exceed the room the widest line has left over (`maxScale` below).
//
// A row that cannot be held to one line at the base size WRAPS. It used to be
// set SMALLER on its own instead (`rowPx`, 2026-08-28, with a `ROW_MIN_PX`
// floor); the physician reversed that on 2026-09-21, because it printed a
// column of medicine names in several different sizes and a size difference on
// a prescription reads as a meaning difference. Every name is now one size and
// nothing is ever truncated or allowed past the printable width.
// ⚕️ The body's two columns. Until 2026-09-12 these were CONSTANTS — the sheet
// was always 0.7fr / 0.5px / 1.7fr — and the Body Section's separator slider
// was saved but never read. They are now derived from it (`bodyShares`), and
// these two are what a blank slider still resolves to, so nothing a doctor has
// already printed changes.
//
// EVERY width on the sheet hangs off this split: the ℞ table's own columns
// (`rxTableInnerPx`), the clinical column's word bound and the ℞ side's prose
// bound. They must be derived from ONE answer — see the 2026-08-30 entry in
// client/CLAUDE.md for what a table measured against a width it did not have
// actually prints (the diagnosis went one word per line, split mid-word).
export const DEFAULT_LEFT_SHARE = 0.7 / 2.4;
const DEFAULT_RX_SHARE = 1.7 / 2.4;
// How far the separator may actually be moved.
//
// ⚕️ The ceiling is NOT a fixed percentage, and a fixed one is a bug: measured
// on the reported 18.5cm page, a flat 0.70 cap left the ℞ side 169px of track
// while `rxTableInnerPx`'s 160px FLOOR made the table 192px — the table wider
// than the column it sits in, which is precisely the overflow this file exists
// to prevent. The cap has to be derived from the actual paper.
//
// So the ℞ side must keep at least the width at which that floor stops binding
// (160 + its own padding + the serial column), and the clinical column keeps
// enough to set a long diagnosis word without breaking it. On paper too narrow
// to satisfy both, the slider is ignored entirely and the sheet prints at its
// historic split — a cramped sheet the doctor recognises beats a broken one.
// The narrowest the ℞ data columns are ever modelled at (`rxTableInnerPx`).
const RX_INNER_FLOOR_PX = 160;
const RX_MIN_TRACK_PX = RX_INNER_FLOOR_PX + 18 + 32;   // the floor + RIGHT_PAD_PX + RX_NO_PX
const CLINICAL_MIN_TRACK_PX = 120;
// Belt and braces, so a very wide page cannot hand either column the whole sheet.
const BODY_MIN_LEFT = 0.12;
const BODY_MAX_LEFT = 0.80;
const RIGHT_PAD_PX = 18;          // .right padding-left
// .rx-no fixed width. Wide enough for a TWO-digit serial: a 10-medicine
// prescription is ordinary, and "10." measures 19.5px in 14px DM Sans
// (Chrome, 2026-08-23) against a content box of RX_NO_PX - CELL_PAD_PX.
// Too narrow and the number breaks onto its own second line beside the
// medicine it belongs to.
const RX_NO_PX = 32;
export const CELL_PAD_PX = 8;     // td padding, both sides
// ⚕️ The ℞ table's two sizes. They were BOTH 14 until 2026-09-12, so a
// medicine name and its dose printed identically and the table read as one flat
// block. The physician's decision that day: the medicine name is the bigger of
// the two, and the dose / food / duration under and beside it are smaller —
// "medicine er name ektu boro thakbe, er nicher dose r ja likha thake segulo tar
// theke choto thakbe".
//
// `MID_PX` covers every non-name cell: the dose line under the name (with the
// food beside the dose since 04/12/2026), the duration and a free-typed note
// row. It is the SMALLEST type on the sheet and a dispenser reads the dose off
// it, so treat it as a floor to defend rather than a number to trim — the whole
// sheet can be brought down with MAX_SCALE instead, which moves everything
// together.
//
// ⚕️ 12, up from 11 (physician's report, 04/12/2026, on a printed sheet: the
// dose "currently looks too small"). Chosen with the physician over 13: the
// name stays the larger of the two, so the 2026-09-12 rule above still holds.
export const DRUG_PX = 13;
export const MID_PX = 12;
// ⚕️ The dots from the dose to the duration (physician's decision, 04/12/2026).
// The shortest run a row is measured for: a 4px gap before the dots and at
// least 16px of them, so a dose that fills its line still ends in visible dots
// rather than running straight into the duration.
export const LEAD_PX = 20;
const fuLabel = (d: { followUpLabel?: string }) => (d.followUpLabel ?? "Follow-up: ");

// The follow-up line and the signature. Kept level with the medicine name so
// nothing on the ℞ side outranks it — at 14 they were the largest text on a
// sheet whose medicines print at 13.
const FOOT_PX = 13;
// How far the whole sheet may be scaled up to fill the page.
//
// ⚕️ 1.25, down from 1.6 (physician's report, 2026-09-12: "when I print the
// prescription all characters shows very big, it does not look good"). At 1.6
// the ℞ printed at 22.4px, and a SPARSE prescription — four short clinical
// lines and two medicines — hit the cap every time, because there was nothing
// on the page to stop it: the fill script grows until the sheet is full or the
// cap bites, and on a short sheet it is always the cap. The comment here used
// to say 22.4px "is already large print; past that it reads as a poster". The
// physician's answer is that it already did. 1.25 puts the ceiling at 17.5px,
// still well above the 14px floor the fill was introduced to lift (2026-08-28,
// when a six-medicine sheet at a flat 14px left two thirds of the page blank).
//
// This is the ONE number that sets how big a printed sheet can get. Lower it
// again if the print still reads large; it can never print below the base
// sizes, because the script starts at 1 and only grows.
//
// 1.25 → 1.15 later the same day, with the second "reduce the size from what
// exists now". At 1.15 the ceiling is 14.95px for a medicine name and 12.65px
// for a dose.
export const MAX_SCALE = 1.15;
// Leave a sliver for the printer's own rounding and font hinting.
const FIT_SAFETY = 0.98;
// Fallback only, for when canvas text metrics are unavailable: mean advance per
// character of DM Sans / Arial, in em. Deliberately generous — overestimating
// costs a slightly smaller sheet, underestimating costs an overflow off the
// edge of the page.
const EM_PER_CHAR = 0.58;

// Real text metrics beat counting characters: "Tablet. Illlll 1 mg" and
// "Tablet. Wmmmmm 1 mg" are the same length and nowhere near the same width, and
// guessing wide shrinks a name that would have fitted. The sheet is built in the
// doctor's browser, so a canvas is there to ask. Cached — this runs per line on
// every rebuild of the preview.
// The sheet's one font stack, shared by the stylesheet and the width measure so
// the two can never resolve different fonts. The Bangla faces come AFTER Arial
// on purpose: neither DM Sans nor Arial carries Bangla glyphs, so Bangla text
// (BAN typing, 2026-09-23) falls through to a real Bangla font, while an English
// line still resolves exactly as it did before — Nirmala UI has Latin letters
// too, and ahead of Arial it would have changed every English width on the page.
export const PRINT_FONT = `"DM Sans", Arial, "Nirmala UI", "Noto Sans Bengali", "Kohinoor Bangla", Vrinda, sans-serif`;

let measureCtx: CanvasRenderingContext2D | null | undefined;
export function measureRxText(text: string, px: number, bold: boolean): number | null {
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document === "undefined"
        ? null
        : document.createElement("canvas").getContext("2d");
    } catch {
      measureCtx = null;
    }
  }
  if (!measureCtx) return null;
  measureCtx.font = `${bold ? 600 : 400} ${px}px ${PRINT_FONT}`;
  const w = measureCtx.measureText(text).width;
  return Number.isFinite(w) && w > 0 ? w : null;
}

/**
 * `glueUnits`, but only where the glued text FITS the cell it is printed in.
 *
 * ⚕️ A glued pair cannot break at its space, so a run such as "500 mg+65 mg" is
 * ONE unbreakable word. In a cell narrower than that word the browser has no
 * space to wrap at and breaks it at any character (`td` carries
 * `overflow-wrap: anywhere`) — on an A6 sheet it printed "500 mg+6" over "5 mg":
 * a 65 mg strength read as 6 and 5. Before the glue, the same cell broke at the
 * spaces and every number stayed whole. So the glue is applied only when every
 * glued word fits `room` (the cell's content width, in px — the column, which
 * already carries `FIT_SAFETY`, less its padding); otherwise the text is printed
 * exactly as it was typed, breaking at its spaces, as it always did.
 */
export function glueWhereItFits(
  text: string,
  px: number,
  bold: boolean,
  room: number,
  measure: (text: string, px: number, bold: boolean) => number | null = measureRxText,
): string {
  const glued = glueUnits(text);
  if (glued === text) return text;
  const widest = glued
    .split(/[ \t\r\n]+/)
    .reduce((m, w) => (w ? Math.max(m, measure(w, px, bold) ?? w.length * px * EM_PER_CHAR) : m), 0);
  return widest <= room ? glued : text;
}

const pageNum = (v: string | undefined, fallback: number) => {
  const n = parseFloat(v ?? "");
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** The printable width of the sheet, in the PAGE's own unit (in/cm). */
function contentWidthUnits(page?: PrescriptionDoc["page"]): number {
  return pageNum(page?.width, 8.27) - pageNum(page?.marginLeft, 0.4) - pageNum(page?.marginRight, 0.4);
}

/** The printable width of the sheet, in CSS px. */
function contentWidthPx(page?: PrescriptionDoc["page"]): number {
  const perUnit = (page?.unit ?? "in") === "cm" ? 37.8 : 96;
  return contentWidthUnits(page) * perUnit;
}

/**
 * How the printable width is split between the clinical column and the ℞ side.
 *
 * ⚕️ ONE answer, used by every width on the sheet — the `.body` grid, the ℞
 * table's own columns, and both halves of the page-fill word bound. A second,
 * independently-derived answer is exactly how a table ends up measured against
 * a width it does not have.
 *
 * `body.split` is a distance from the left edge of the printable box, in the
 * page's unit — the same origin the settings screen's slider uses, so the
 * number printed under that slider is the number that prints on paper. Blank,
 * absent, unparseable or zero all fall back to the historic 0.7 / 1.7, so a
 * doctor who never touches the Body Section sees no change at all.
 */
export function bodyShares(
  page?: PrescriptionDoc["page"],
  body?: PrescriptionBody,
): { left: number; rx: number } {
  const fallback = { left: DEFAULT_LEFT_SHARE, rx: DEFAULT_RX_SHARE };
  const split = parseFloat(body?.split ?? "");
  const total = contentWidthUnits(page);
  if (!Number.isFinite(split) || split <= 0 || !(total > 0)) return fallback;

  // The window the split may actually land in, derived from THIS paper — see
  // the constants above for why a fixed percentage is not enough.
  const px = contentWidthPx(page);
  if (!(px > 0)) return fallback;
  const lo = Math.max(BODY_MIN_LEFT, CLINICAL_MIN_TRACK_PX / px);
  const hi = Math.min(BODY_MAX_LEFT, 1 - RX_MIN_TRACK_PX / px);
  // Paper too narrow to give both columns a usable track: keep the split the
  // sheet has always printed rather than obey the slider into an overflow.
  if (!(hi > lo)) return fallback;

  const left = Math.min(hi, Math.max(lo, split / total));
  return { left, rx: 1 - left };
}

/** Width available to the Rx data columns (everything right of the number). */
export function rxTableInnerPx(page?: PrescriptionDoc["page"], body?: PrescriptionBody): number {
  return Math.max(RX_INNER_FLOOR_PX, contentWidthPx(page) * bodyShares(page, body).rx - RIGHT_PAD_PX - RX_NO_PX);
}

/**
 * Height of the printable area, in CSS px — the page minus the letterhead
 * bands reserved top and bottom. The fitting script grows the sheet up to this
 * and not a pixel further: a prescription that spills onto a second page it did
 * not need is worse than one with white space at the foot.
 */
export function sheetContentPx(page?: PrescriptionDoc["page"]): number {
  const perUnit = (page?.unit ?? "in") === "cm" ? 37.8 : 96;
  const num = (v: string | undefined, fallback: number) => {
    const n = parseFloat(v ?? "");
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  const h = num(page?.height, 11.69) - num(page?.headerHeight, 0.5) - num(page?.footerHeight, 0.5);
  return Math.round(Math.max(200, h * perUnit));
}

// The ↳ that marks a tapering row: 14px indent plus the glyph and the space
// after it. That row has no medicine name, so its dose prints BESIDE the ↳
// rather than under nothing — and the drug column has to be measured for it.
const CONT_INDENT_PX = 24;

export interface RxColumnLayout {
  /**
   * Column widths in px, in render order: drug, duration.
   *
   * ⚕️ There is no dose column. Since 2026-09-12 the dose prints on its own
   * line UNDER the medicine name, inside the drug column (physician's
   * decision) — so `cols[0]` is sized for whichever of name/dose is wider.
   * ⚕️ There is no food column either (04/12/2026): the food prints on the
   * dose line, after the dose, and the line ends in dots to the duration.
   */
  cols: number[];
  /** One drug size for the whole sheet. */
  drugPx: number;
  /** One size for dose / food / duration. */
  midPx: number;
  /** True when any row has to wrap — it did not fit its columns at `drugPx`. */
  wrap: boolean;
  /** Per non-note row, in order: the size that row prints at. Always `drugPx`
   *  since 2026-09-21 — every medicine name on the sheet is one size. */
  rowPx: number[];
  /** Per non-note row: that row takes a second line, because it did not fit. */
  rowWrap: boolean[];
  /**
   * The most the sheet may be scaled up before this table's widest line stops
   * fitting on one row. 1 when there is no room to grow. The fitting script in
   * the document never goes past it.
   */
  maxScale: number;
}

/**
 * Give each column what it needs, and hand every spare pixel to `priority`
 * (the drug names).
 *
 * When it all fits, every column is stretched by the same factor — a ragged
 * right edge on a prescription reads as an unfinished sheet.
 *
 * When it does not fit, the old rule here was max-min fair on the NATURAL
 * widths, and that is what printed the reported sheet with seven of its eight
 * medicine names broken (2026-08-26). Max-min fair reads a column's longest
 * value as a requirement, but a column that is going to wrap anyway cannot USE
 * the width it is handed: one free-typed dose ("2-4TSF at night if
 * constipation", 197px) made the dose column look as needy as the drug column,
 * so the two split the remainder evenly at 117px each — the dose still wrapped
 * at 117px, and the drug column, where all eight rows needed 134-266px, was
 * starved for nothing.
 *
 * So the shortfall is taken by need, not by rank:
 *   - Every column keeps its whole value on one line if that fits inside an
 *     equal share of the row. That is what protects `1+0+1`, `Before meal` and
 *     `Continue` absolutely — the cells a dispenser cannot afford to misread.
 *   - A column asking for more than an equal share is capped there, but never
 *     below its own longest WORD, so a value is never chopped mid-word.
 *   - Everything left over goes to the drug names, the one column where a
 *     second line reads as two medicines rather than one value on two lines.
 */
function fitColumns(nat: number[], floor: number[], avail: number, priority: number): number[] {
  const sum = nat.reduce((a, b) => a + b, 0);
  // Whole pixels: a column asked for 71.2px and given 71 wraps its widest line
  // for want of a fifth of a pixel, which is not a trade anyone would make.
  const want = nat.map((w) => Math.ceil(w));
  let out: number[];

  if (sum <= avail) {
    out = nat.map((w, i) => Math.max(want[i], Math.floor((w / sum) * avail)));
  } else {
    const fair = avail / nat.length;
    out = nat.map((w, i) =>
      i === priority ? 0 : Math.max(1, Math.min(want[i], Math.ceil(Math.max(floor[i], fair)))),
    );
    const rest = avail - out.reduce((a, b) => a + b, 0);
    out[priority] = Math.max(1, Math.min(want[priority], Math.floor(rest)));

    // The drug column can need less than the row had spare (a sheet of short
    // names beside one very long dose). Hand what is left back to whichever
    // columns are still short of their own value, rather than printing a
    // ragged right edge.
    let spare = Math.floor(avail) - out.reduce((a, b) => a + b, 0);
    while (spare > 0) {
      const short = out.map((_, i) => i).filter((i) => out[i] < want[i]);
      if (!short.length) break;
      const each = Math.max(1, Math.floor(spare / short.length));
      let moved = false;
      for (const i of short) {
        const add = Math.min(each, want[i] - out[i], spare);
        if (add > 0) {
          out[i] += add;
          spare -= add;
          moved = true;
        }
      }
      if (!moved) break;
    }
  }

  // Rounding up to whole pixels can push the row a hair past the width it has.
  // The widest column pays it back — it is the one already carrying the wrap.
  const over = out.reduce((a, b) => a + b, 0) - Math.floor(avail);
  if (over > 0) {
    const i = out.indexOf(Math.max(...out));
    out[i] = Math.max(1, out[i] - over);
  }
  return out;
}

/**
 * ⚕️ The second line of a medicine as printed: the dose, then the food after
 * " · " (the ℞ pad's own separator), either alone if the other is blank, "" if
 * both are. Plain text — measured and printed from this one answer, so the
 * width a row was sized for is the width of what prints.
 */
export function doseLineOf(r: Pick<RxLine, "dose" | "instruction">): string {
  return [r.dose.trim(), r.instruction.trim()].filter(Boolean).join(" · ");
}

/**
 * Share the Rx row out by what each column actually has to carry.
 * `measure` is injectable so this stays testable without a DOM.
 */
export function layoutRxColumns(
  rows: RxLine[],
  innerPx: number,
  measure: (text: string, px: number, bold: boolean) => number | null = measureRxText,
): RxColumnLayout {
  const lines = rows.filter((r) => !r.isNote);
  // Two columns: drug and duration. The dose gave its column up to print under
  // the medicine name (2026-09-12), and the food gave up its own to print on
  // the dose line (04/12/2026) — so the duration column carries durations and
  // nothing else, and every duration starts on one straight vertical line.
  const nCols = 2;
  const avail = Math.max(60, innerPx - CELL_PAD_PX * nCols) * FIT_SAFETY;

  const width = (text: string, base: number, bold: boolean) => {
    const t = text.trim();
    if (!t) return 0;
    return measure(t, base, bold) ?? t.length * base * EM_PER_CHAR;
  };
  const widest = (pick: (r: RxLine) => string, base: number, bold: boolean) =>
    lines.reduce((mx, r) => Math.max(mx, width(pick(r), base, bold)), 0);
  // The narrowest a column can be set and still break only between words.
  // `td` carries `word-break: break-word`, so a narrower column does not spill
  // off the page — it splits a word in two, and "consti / pation" on a dose
  // line is not something a prescription should ever print.
  const widestWordIn = (text: string, base: number, bold: boolean) =>
    glueUnits(text.trim()).split(/[ \t\r\n]+/).reduce((m, w) => Math.max(m, width(w, base, bold)), 0);
  const widestWord = (pick: (r: RxLine) => string, base: number, bold: boolean) =>
    lines.reduce((mx, r) => Math.max(mx, widestWordIn(pick(r), base, bold)), 0);

  // ⚕️ What the DRUG column has to carry on one line.
  //
  // The name and the dose are two separate LINES in the same cell, so the
  // column needs the WIDER of the two — never their sum. A tapering (`>>>`)
  // row is the exception: it has no name, so its dose prints beside the ↳
  // instead of under nothing, and that row needs the indent plus the dose.
  //
  // The dose line is the dose and the food (`doseLineOf`), and on a row with a
  // duration it ends in a run of dots at least `LEAD_PX` long — on the dose
  // line, or on the name line when there is no dose line. The dots are part of
  // the line, so the line is measured with them.
  const isContRow = (r: RxLine) => !r.drug.trim();
  const lead = (r: RxLine) => (r.duration.trim() ? LEAD_PX : 0);
  const drugLineNeed = (r: RxLine) => {
    const dl = doseLineOf(r);
    if (isContRow(r)) return CONT_INDENT_PX + width(dl, MID_PX, false) + lead(r);
    const name = width(r.drug, DRUG_PX, true);
    return dl ? Math.max(name, width(dl, MID_PX, false) + lead(r)) : name + lead(r);
  };
  // A wrapped line still ends in dots, so the word that may end it is measured
  // with them: conservative, never short.
  const drugWordNeed = (r: RxLine) => {
    const dl = doseLineOf(r);
    if (isContRow(r)) return CONT_INDENT_PX + widestWordIn(dl, MID_PX, false) + lead(r);
    const name = widestWordIn(r.drug, DRUG_PX, true);
    return dl ? Math.max(name, widestWordIn(dl, MID_PX, false) + lead(r)) : name + lead(r);
  };

  // What the widest line in each column actually needs, at the base size.
  const raw = [
    lines.reduce((mx, r) => Math.max(mx, drugLineNeed(r)), 0),
    widest((r) => r.duration, MID_PX, false),
  ];
  const words = [
    lines.reduce((mx, r) => Math.max(mx, drugWordNeed(r)), 0),
    widestWord((r) => r.duration, MID_PX, false),
  ];
  // A column with no content still needs a sliver, or the header row collapses
  // and the remaining columns jump around between prescriptions.
  const MIN = 24;
  const nat = raw.map((w) => Math.max(MIN, w));

  // Widths are whole px and never total more than the row. The drug column
  // (index 0) takes whatever the other columns genuinely cannot use — see
  // `fitColumns` for why an equal share, not the longest value, is what a
  // wrapping column is capped at.
  const inner = fitColumns(nat, words, avail, 0);

  // How much bigger the whole sheet could be set before the widest line in any
  // column stops fitting the width it was given. This is the width half of the
  // page-fill bound; the height half is measured in the document.
  const headroom = raw.map((w, i) => (w > 0 ? inner[i] / w : Infinity));
  const maxScale = Math.max(1, Math.min(MAX_SCALE, ...headroom));

  // ⚕️ EVERY medicine name on the sheet prints at ONE size — `DRUG_PX`
  // (physician's decision, 2026-09-21, reversing the per-row shrink of
  // 2026-08-26). A row that does not fit its columns at that size WRAPS; it is
  // never set smaller.
  //
  // What the shrink bought was one line per medicine. What it cost was a column
  // of drug names in four different sizes on one sheet — `Capsule (Enteric
  // Coated). Maxpro 40mg` at 11px directly above `Tablet Amaryl 1mg` at 13px —
  // and the physician's judgement is that a reader scanning a prescription
  // takes a size difference for a meaning difference. A wrapped name is one
  // medicine on two lines, which the numbered column already makes unambiguous;
  // a smaller name looks like a lesser instruction.
  //
  // `rowPx` is kept in the shape rather than removed: the row markup reads it,
  // and a future decision to size a row differently has somewhere to land.
  const rowPx: number[] = [];
  const rowWrap: boolean[] = [];
  for (const r of lines) {
    const need = [
      drugLineNeed(r) / inner[0],
      width(r.duration, MID_PX, false) / inner[1],
    ].filter((n) => Number.isFinite(n) && n > 0);
    const tightest = need.length ? Math.max(...need) : 0;
    rowPx.push(DRUG_PX);
    rowWrap.push(tightest > 1);
  }

  return {
    cols: inner.map((w) => w + CELL_PAD_PX),
    drugPx: DRUG_PX,
    midPx: MID_PX,
    wrap: rowWrap.some(Boolean),
    rowPx,
    rowWrap,
    maxScale,
  };
}

// Only the brand NAME is set in bold on the printed sheet (physician's
// decision, 2026-08-23): in `Tablet. Napa 500 mg` the reader's eye should land
// on `Napa`, not on the dosage form or the strength. `splitDrugLabel` returns
// index ranges of the label, so the three escaped pieces reassemble into
// exactly the text the doctor entered. A label whose name cannot be read
// (a bare dosage form, say) keeps the whole line bold — a medicine with no
// emphasis at all would be worse than one with too much.
// `glue` is decided for the WHOLE label (`glueWhereItFits`), so the three pieces
// are glued together or not at all — the bold name included ("Tab 5 mg" reads its
// name as "5 mg").
const drugCell = (label: string, glue: boolean): string => {
  const g = glue ? glueUnits : (s: string) => s;
  const { before, name, after } = splitDrugLabel(label);
  return name
    ? `${esc(g(before))}<b>${esc(g(name))}</b>${esc(g(after))}`
    : `<b>${esc(g(label))}</b>`;
};

// A clinical line, as printed. Plain text, not HTML: the fitting bound below
// has to MEASURE what is printed, and an escaped "&amp;" is not the width of
// the "&" the doctor sees.
//
// ⚕️ A leading "Current:" / "Past:" is the doctor's own words here and prints
// verbatim — "Past: smoker, quit 2019" stripped to "smoker, quit 2019" reads as
// a current habit. That strip existed for legacy drug-history entries, which
// never come through here: Drug history prints through `drugNameOnly` below.
const cleanItem = (s: string) => s.replace(/\s+—\s+/g, "  ·  ");

// Drug history on the printout: show only the medicine name (no date/dose/food/
// duration). Entries are date-stamped ("dd/mm/yyyy: Drug — …") — legacy
// "Current:/Past:" entries are handled too. Tapering continuation lines carry no
// name and are dropped.
//
// ⚕️ A "(note)" entry is free text, not a medicine: it prints its whole body
// verbatim, as the Drug-history modal shows it. Cutting it at the first " — "
// printed "Stopped warfarin — GI bleed" as "Stopped warfarin" — typed text lost
// from the legal document.
const drugNameOnly = (s: string): string => {
  if (/^(\d{2}\/\d{2}\/\d{4}|Current|Past)\(cont\):/.test(s)) return "";
  const note = /^(\d{2}\/\d{2}\/\d{4}|Current|Past)\(note\):\s*([\s\S]*)$/.exec(s);
  if (note) return note[2].trim();
  const body = s.replace(/^(\d{2}\/\d{2}\/\d{4}|Current|Past)(\(note\)|\(cont\))?:\s*/, "");
  return body.split(" — ")[0].trim();
};

/**
 * A length that scales with the sheet's page-fill factor. Every font size, cell
 * padding and column width on the sheet is written this way, so ONE number set
 * by the fitting script grows the whole document evenly — and a column can
 * never be outgrown by the text inside it, because both scale together.
 */
export const SCALE_PX = (n: number) => `calc(var(--k, 1) * ${n}px)`;

// The sheet's OTHER fixed widths, matching the CSS below. The Rx table has had
// its own bound (`maxScale`) since the page-fill script was written; these are
// the prose columns, which had none — so the fill factor grew the type until a
// diagnosis was hyphen-less-broken down the left edge as "multifoc / al HCC"
// (reported 2026-08-30). Paper does not stretch: every column on this sheet is
// a fixed share of the page, so every column needs a bound.
// (The two column shares now come from `bodyShares(page, body)` — the Body
// Section's separator, or the historic 0.7/1.7 when it is untouched.)
const LEFT_PAD_PX = 16;           // .left padding-right
const UL_PAD_PX = 16;             // ul padding-left — the bullet lives in it
const PT_GAP_PX = 24;             // .pt column-gap, split between the two halves
// The patient header's two halves. The right one (Date / Mobile / Address)
// starts PAST the middle of the sheet — the physician's ask, 2026-09-12.
//
// ⚕️ They are SHARES of the page, never a px indent, so the offset is the same
// on every page size Prescription settings allow: the date starts at the same
// fraction of the paper on a 5.8in sheet as it does on A4. A fixed px nudge
// would be a hair on A4 and a third of the column on a narrow page — which is
// exactly what "keep it aligned for every paper size" rules out.
//
// Raise PT_LEFT_FR (and lower PT_RIGHT_FR by the same amount) to push the date
// further right. Keeping the two summing to 1 is only a convention — the maths
// below normalises by their total — but it keeps the numbers readable as
// percentages of the sheet.
const PT_LEFT_FR = 0.56;
const PT_RIGHT_FR = 0.44;
const PT_FR_TOTAL = PT_LEFT_FR + PT_RIGHT_FR;
// ⚕️ The clinical blocks: the green heading and the lines under it
// (physician's decision, 2026-09-12 — "the title should stay a bit bigger, but
// smaller than it is now, and what is added under the title a bit smaller than
// that"). The heading was 11px under 14px items, so the HEADING was the
// smaller of the two and only its weight, colour and tracking made it read as
// one. It is now the larger: 13px over 12px.
//
// Both are below the ℞ table's 14px on purpose — the medicines stay the most
// prominent thing on the sheet, which is the one part a dispenser must not
// misread. The 14px floor documented for this sheet is the ℞ table's; it has
// never applied to the clinical prose.
const BLOCK_TITLE_PX = 13;        // .block-title
const PROSE_PX = 12;              // li — the lines under a block title
// .block-title is uppercase with letter-spacing: .04em — measured on the
// uppercased text, then widened by the tracking the canvas does not apply.
const TITLE_TRACKING = 1.04;
// The drug-safety block's horizontal insets, in px and NOT through --k (like
// a td's horizontal padding): a 3px left rule + 6px padding each side + a 1px
// right rule. Written into its inline style from here, so the width bound
// and the printed box cannot drift apart.
const SAFETY_RULE_L_PX = 3;
const SAFETY_RULE_R_PX = 1;
const SAFETY_PAD_PX = 6;
const SAFETY_INSET_PX = SAFETY_RULE_L_PX + SAFETY_RULE_R_PX + 2 * SAFETY_PAD_PX;
// Red, written out like every colour on the sheet (this file imports no theme).
const SAFETY_INK = "#b42318";

/**
 * How far the sheet may be scaled up before a WORD has to be broken.
 *
 * Wrapping between words is normal typesetting; splitting a word is not
 * something a prescription should print, and on a diagnosis it is what a reader
 * notices first. So each block of prose is measured against the column it is
 * actually printed in, at the base size, and the tightest single word decides.
 * Returns Infinity when there is nothing to measure.
 */
function wordHeadroom(
  parts: { texts: string[]; px: number; bold?: boolean; avail: number }[],
  measure: (text: string, px: number, bold: boolean) => number | null,
): number {
  let head = Infinity;
  for (const part of parts) {
    if (part.avail <= 0) continue;
    for (const text of part.texts) {
      for (const word of text.trim().split(/\s+/)) {
        if (!word) continue;
        const w = measure(word, part.px, !!part.bold) ?? word.length * part.px * EM_PER_CHAR;
        if (w > 0) head = Math.min(head, part.avail / w);
      }
    }
  }
  return head;
}

// Investigation findings: a visit's date once, its results under it (physician,
// 10/12/2026 — the date on every line cost the column its room).
//
// ⚕️ The date is a table HEADER so that it is printed again above whatever is
// carried onto the next page: a result must never arrive there without its day.
// ⚕️ A line with no date is ruled off, so it cannot read as the day above it.
// Every style is inline, so a sheet with no findings is byte-for-byte unchanged.
function findingDaysHtml(days: ReturnType<typeof groupFindingsByDate>): string {
  return days
    .map(({ date, lines }, i) => {
      if (!date) {
        const rule = i ? ` style="border-top:0.5px solid #999;margin-top:4px;padding-top:3px"` : "";
        return `<ul${rule}>${lines.map((it) => `<li>${esc(it)}</li>`).join("")}</ul>`;
      }
      const rows = lines
        .map((it) => `<tr><td style="padding:0;border:0;overflow-wrap:break-word;word-break:normal"><ul><li>${esc(it)}</li></ul></td></tr>`)
        .join("");
      return `<table class="inv-day"${i ? ` style="margin-top:3px"` : ""}><thead style="display:table-header-group;break-inside:avoid"><tr><th style="padding:0;text-align:left;font-size:${SCALE_PX(PROSE_PX)};line-height:1.5">${esc(date)}</th></tr></thead><tbody>${rows}</tbody></table>`;
    })
    .join("");
}

// One A4 sheet. `privacyCopy` produces the public-safe copy: masked identity,
// no clinical assessment, no personal advice — only the medicines + tests the
// patient needs to act on.
function buildSheet(d: PrescriptionDoc, privacyCopy: boolean): string {
  const p = d.patient;
  const ptName = privacyCopy ? maskName(p.name) : p.name;
  const ptPhone = privacyCopy ? maskMobile(p.phone) : p.phone;

  // Plain text first, HTML second: the fill bound below measures exactly the
  // strings that are printed.
  const clinicalText = privacyCopy
    ? []
    : d.clinical
        .filter((c) => c.items.length > 0)
        .map((c) => {
          const days =
            c.label === "Investigation findings"
              ? groupFindingsByDate(c.items).map((g) => ({ date: g.date, lines: g.lines.map(cleanItem) }))
              : null;
          const items = days
            ? days.flatMap((g) => (g.date ? [g.date, ...g.lines] : g.lines))
            : c.label === "Drug history"
              ? [...new Set(c.items.map(drugNameOnly).filter(Boolean))]
              : c.items.map(cleanItem);
          return { label: c.label, items, days };
        });
  const clinicalHtml = clinicalText.map(
    (c) => `
        <div class="block">
          <div class="block-title">${esc(c.label)}</div>
          ${c.days ? findingDaysHtml(c.days) : `<ul>${c.items.map((it) => `<li>${esc(it)}</li>`).join("")}</ul>`}
        </div>`,
  );
  // ⚕️ H/O drug hypersensitivity and High-Alert Medication — directly after
  // Drug history's place in the column (whether or not Drug history itself
  // prints: it is ⊘ hidden by default, this never is). Every style is inline,
  // so a sheet without the block is byte-for-byte the sheet as it was. Nothing
  // in it is cut: lines wrap inside the box (`overflow-wrap: anywhere`), and
  // the fill bound below measures every word of it against the box.
  const safetyLines = privacyCopy ? [] : (d.drugSafety ?? []).filter((l) => l.trim());
  const safetyTitle = "H/O drug hypersensitivity and High-Alert Medication";
  if (safetyLines.length) {
    const dh = d.clinical.findIndex((c) => c.label === "Drug history");
    const at = dh < 0 ? 0 : d.clinical.slice(0, dh + 1).filter((c) => c.items.length > 0).length;
    clinicalHtml.splice(
      at,
      0,
      `
        <div class="block" data-block="drug-safety" style="border:1px solid ${SAFETY_INK};border-left-width:${SAFETY_RULE_L_PX}px;border-right-width:${SAFETY_RULE_R_PX}px;border-radius:4px;padding:${SCALE_PX(4)} ${SAFETY_PAD_PX}px;break-inside:avoid">
          <div class="block-title" style="color:${SAFETY_INK}">${esc(safetyTitle)}</div>
          <ul>${safetyLines.map((it) => `<li style="color:${SAFETY_INK};font-weight:700;overflow-wrap:anywhere">${esc(it)}</li>`).join("")}</ul>
        </div>`,
    );
  }
  const clinicalBlocks = clinicalHtml.join("");

  let rxNo = 0;
  const rxLines = d.rx.filter((r) => r.drug.trim() || r.dose.trim() || r.duration.trim() || r.instruction.trim());
  // ONE split, read once and handed to everything that measures a width.
  const share = bodyShares(d.page, d.body);
  const lay = layoutRxColumns(rxLines, rxTableInnerPx(d.page, d.body));
  // drug + duration: the food prints on the dose line (04/12/2026)
  const noteSpan = 2;
  // What each ℞ cell can hold on one line, in px: its column less its padding.
  // A number is glued to its unit only if the glued pair fits this
  // (`glueWhereItFits`).
  //
  // ⚕️ Those columns are modelled on `rxTableInnerPx`, which never returns less
  // than RX_INNER_FLOOR_PX. When the ℞ side of the real page is narrower than
  // that floor the real table is NARROWER than the one the columns were sized
  // for, every real cell is narrower than its modelled width, and a glued pair
  // that "fits" the model can still be broken between its digits. So on such a
  // page nothing is glued (room 0): the sheet prints as it did before the glue.
  const floorBinds =
    contentWidthPx(d.page) * share.rx - RIGHT_PAD_PX - RX_NO_PX < RX_INNER_FLOOR_PX;
  const room = (col: number) => (floorBinds ? 0 : lay.cols[col] - CELL_PAD_PX);
  const roomDrug = room(0);
  const roomDur = room(1);
  // ⚕️ Column widths are a SHARE of the table, never a scaled px width.
  //
  // They used to be `calc(var(--k) * Npx)`, on the reasoning that a column can
  // never be outgrown by its text if both grow together. The paper does not
  // grow with them: at --k = 1.19 this table measured 573px inside a 490px
  // grid track, the `.body` grid handed the overflow its width, and the
  // clinical column collapsed from 209px to 87px — a whole diagnosis printed
  // one word per line down the left edge (reported 2026-08-30).
  //
  // As percentages the table is always exactly its track, whatever --k is, so
  // the two columns of the sheet keep their proportions and only the TYPE
  // grows. The width bound on --k is `maxScale` (inner / natural width), which
  // is exactly right now that `inner` no longer moves.
  const rxTotalPx = RX_NO_PX + lay.cols.reduce((a, b) => a + b, 0);
  const colPct = (w: number) => `${((w / rxTotalPx) * 100).toFixed(3)}%`;
  const rxCols = `<colgroup><col style="width:${colPct(RX_NO_PX)}" />${lay.cols
    .map((w) => `<col style="width:${colPct(w)}" />`)
    .join("")}</colgroup>`;
  // The per-row size is a RATIO of the base, not a fixed px, so it still grows
  // when the sheet is scaled to fill the page.
  let rxRowNo = -1;
  const rxRows = rxLines
    .map((r, at) => {
      // Free-typed instruction line — span the whole width, italic.
      // ⚕️ It takes the NEXT SERIAL like a medicine does (physician's decision,
      // 2026-09-24: "bed rest", "insulin as before" and the medicines are one
      // numbered list). It is still a note — no dose/food/duration cells — and
      // it is not in `lay.rowPx`, so it advances `rxNo` but never `rxRowNo`,
      // or every medicine row after it would read the wrong size.
      if (r.isNote) {
        rxNo += 1;
        return `
        <tr>
          <td class="rx-no">${rxNo}.</td>
          <td class="rx-note" colspan="${noteSpan}">${esc(r.drug)}</td>
        </tr>`;
      }
      const isCont = !r.drug.trim();
      if (!isCont) rxNo += 1;
      rxRowNo += 1;
      // ⚕️ Every medicine name on the sheet is the SAME size (physician's
      // decision, 2026-09-21). `rowPx` is `drugPx` for every row; the row that
      // does not fit takes a second line instead of a smaller type. Read from
      // the layout rather than hard-coded, so this markup does not have to be
      // revisited if a row is ever given its own size again.
      const size = lay.rowPx[rxRowNo] ?? lay.drugPx;
      // The dose, food and duration print SMALLER than the medicine name
      // (2026-09-12), in the same proportion on every row. Rounded DOWN: a size
      // rounded up is a size that does not fit, and every width guarantee on
      // this table is an inequality a fraction of a pixel can break.
      const midSize = Math.floor(lay.midPx * (size / lay.drugPx) * 10) / 10;
      const nowrap = lay.rowWrap[rxRowNo] ? "" : "white-space:nowrap;";
      const mid = ` style="font-size:${SCALE_PX(midSize)};${nowrap}"`;
      // ⚕️ The dose prints on its own line UNDER the medicine name, in the same
      // cell (physician's decision, 2026-09-12) — it is the instruction for the
      // medicine directly above it, and a column of its own put it an inch away
      // across white space. `white-space: nowrap` stays on the CELL and is
      // inherited by both block lines, so neither wraps.
      //
      // A tapering (`>>>`) row has no name to sit under, so its dose goes
      // BESIDE the ↳ — `drugLineNeed` measures that row the same way.
      // ⚕️ The second line is the dose AND the food (04/12/2026, physician's
      // decision): the food prints after the dose, not in a column of its own,
      // so the duration column carries durations only.
      const dose = doseLineOf(r);
      // ⚕️ A row with a duration ends its last line in dots, and the duration
      // prints at the end of them, on the same line (`.rx-dur` is aligned to the
      // bottom of the row — the dose line). The physician drew these by hand on
      // a printed sheet: "the duration should align straight along these dots".
      const hasDur = !!r.duration.trim();
      const dots = hasDur ? `<span class="rx-dots"></span>` : "";
      // The dose sits INSIDE the drug cell, so it has to carry the smaller size
      // itself — the cell's own font-size is the medicine name's.
      const doseStyle = ` style="font-size:${SCALE_PX(midSize)}"`;
      // A number is kept with its unit only where the pair fits its cell
      // (`glueWhereItFits`): a pair that cannot break at its space is broken
      // between its DIGITS in a cell that is too narrow for it. The dots take
      // part of the dose line, so the room for a glued pair is what they leave.
      // A tapering row's dose is not glued at all: it sits beside the ↳, whose
      // real width (a symbol font's glyph plus two paddings) is only estimated by
      // CONT_INDENT_PX, and a glued pair has no margin to give.
      const doseRoom = Math.max(0, roomDrug - (hasDur ? LEAD_PX : 0));
      const doseShown = isCont ? dose : glueWhereItFits(dose, midSize, false, doseRoom);
      // With no dose line the dots end the NAME's line, so the name has the
      // same room less LEAD_PX (independent review, 04/12/2026).
      const nameRoom = Math.max(0, roomDrug - (hasDur && !dose ? LEAD_PX : 0));
      const labelGlued = !isCont && glueWhereItFits(r.drug, lay.drugPx, true, nameRoom) !== r.drug;
      const name = drugCell(r.drug, labelGlued);
      let body: string;
      if (isCont) {
        const inner = `<span class="rx-cont">↳</span>${dose ? `<span class="rx-dose-inline"${doseStyle}>${esc(doseShown)}</span>` : ""}`;
        body = hasDur ? `<span class="rx-lead">${inner}${dots}</span>` : inner;
      } else if (dose) {
        body = `<span class="rx-name">${name}</span>${hasDur
          ? `<span class="rx-dose rx-lead"${doseStyle}><span class="rx-line">${esc(doseShown)}</span>${dots}</span>`
          : `<span class="rx-dose"${doseStyle}>${esc(doseShown)}</span>`}`;
      } else {
        // No dose line: the dots run from the end of the name.
        body = hasDur
          ? `<span class="rx-name rx-lead"><span class="rx-line">${name}</span>${dots}</span>`
          : `<span class="rx-name">${name}</span>`;
      }
      // The row after this one continues it (a `>>>` taper): keep the two on
      // one page.
      const after = rxLines[at + 1];
      const keepNext = !!after && !after.isNote && !after.drug.trim();
      return `
        <tr${keepNext ? ' class="rx-keep-next"' : ""}>
          <td class="rx-no">${isCont ? "" : rxNo + "."}</td>
          <td class="rx-drug" style="font-size:${SCALE_PX(size)};${nowrap}">${body}</td>
          <td class="rx-mid rx-dur"${mid}>${esc(glueWhereItFits(r.duration, midSize, false, roomDur))}</td>
        </tr>`;
    })
    .join("");

  const listBlock = (title: string, items: string[]) =>
    items.length
      ? `<div class="block"><div class="block-title">${esc(title)}</div><ul>${items
          .map((it) => `<li>${esc(it)}</li>`)
          .join("")}</ul></div>`
      : "";

  // On the privacy copy we drop personal advice; advised tests stay (the patient
  // needs them to get investigations done).
  const adviceBlock = privacyCopy ? "" : listBlock("Advice", d.advice);

  // ⚕️ The width bound on the page-fill factor, over the WHOLE sheet.
  //
  // `lay.maxScale` covers the Rx table. These are the three other fixed columns
  // the type has to live inside — the clinical column, the Rx side's prose, and
  // the two halves of the patient header — each measured against the widest
  // single word it carries. The smallest wins, and the fitting script never
  // goes past it.
  const content = contentWidthPx(d.page);
  const leftAvail = content * share.left - LEFT_PAD_PX - UL_PAD_PX;
  const rightAvail = content * share.rx - RIGHT_PAD_PX - UL_PAD_PX;
  // The header's halves are measured SEPARATELY, because they are no longer
  // equal. The right one is the narrower of the two and carries the Address —
  // the longest value on that side — so a single averaged bound would let the
  // fill factor grow the type until an address word was broken.
  const ptTrack = content - PT_GAP_PX;
  const headLeftAvail = (ptTrack * PT_LEFT_FR) / PT_FR_TOTAL;
  const headRightAvail = (ptTrack * PT_RIGHT_FR) / PT_FR_TOTAL;
  const rightItems = [...(privacyCopy ? [] : d.advice), ...d.adviceTest];
  const rightTitles = [
    ...(privacyCopy || !d.advice.length ? [] : ["Advice"]),
    ...(d.adviceTest.length ? ["Advised tests / investigation"] : []),
  ];
  const proseScale = wordHeadroom(
    [
      { texts: clinicalText.flatMap((c) => c.items), px: PROSE_PX, avail: leftAvail },
      // The drug-safety box: bold lines and its title, inside its insets.
      { texts: safetyLines, px: PROSE_PX, bold: true, avail: leftAvail - SAFETY_INSET_PX },
      {
        texts: safetyLines.length ? [safetyTitle.toUpperCase()] : [],
        px: BLOCK_TITLE_PX,
        bold: true,
        avail: (leftAvail - SAFETY_INSET_PX) / TITLE_TRACKING,
      },
      {
        texts: clinicalText.map((c) => c.label.toUpperCase()),
        px: BLOCK_TITLE_PX,
        bold: true,
        avail: leftAvail / TITLE_TRACKING,
      },
      { texts: rightItems, px: PROSE_PX, avail: rightAvail },
      { texts: rightTitles.map((t) => t.toUpperCase()), px: BLOCK_TITLE_PX, bold: true, avail: rightAvail / TITLE_TRACKING },
      // The Rx side's own prose: free-typed note rows, the follow-up line and
      // the signature, none of which sit in a measured column. Two entries, not
      // one, because they no longer print at the same size — measuring a note
      // at FOOT_PX would over-state its width and cap the sheet too low. The
      // signature prints in the page foot since 2026-10-07, which is wider than
      // the ℞ side; it is still measured against the ℞ side, a bound that can
      // only hand it more room than it needs.
      {
        texts: rxLines.filter((r) => r.isNote).map((r) => r.drug),
        px: MID_PX,
        bold: true,
        avail: content * share.rx - RIGHT_PAD_PX,
      },
      {
        texts: [
          ...(d.followUp ? [`${fuLabel(d)}${d.followUp}`] : []),
          d.doctorName || "Signature",
        ],
        px: FOOT_PX,
        bold: true,
        avail: content * share.rx - RIGHT_PAD_PX,
      },
      // The patient header's LEFT half — the grid fills row-wise, so this is
      // the first cell of each row.
      {
        texts: [
          `Name: ${ptName || "—"}`,
          `Age / Sex: ${p.age || "—"} / ${p.gender || "—"}`,
          `Weight: ${p.weight || "—"} kg`,
        ],
        px: 14,
        bold: true,
        avail: headLeftAvail,
      },
      // …and its RIGHT half, the narrower one.
      {
        texts: [
          `Date: ${p.date || "—"}`,
          `Mobile: ${ptPhone || "—"}`,
          `Address: ${p.address || "—"}`,
        ],
        px: 14,
        bold: true,
        avail: headRightAvail,
      },
    ],
    measureRxText,
  );
  const kMax = Math.max(1, Math.min(lay.maxScale, proseScale));

  // The sheet is a single-cell table so the brand bar AND the signature can
  // live in <tfoot>: a tfoot repeats at the bottom of EVERY printed page and the
  // browser reserves its height in the flow, so it can never overprint a
  // medicine row. A `position: fixed` bar would sit lower but is free to
  // overlay content on a full page — not acceptable on a prescription.
  //
  // ⚕️ The signature is in the foot since 2026-10-07 (physician's decision:
  // "name sob somoi nicha fixed thakbe"). It used to close the ℞ column, so on
  // a short prescription the doctor signed halfway down the sheet.
  return `
  <div class="sheet" data-avail-h="${sheetContentPx(d.page)}" data-kmax="${kMax.toFixed(3)}">
    <table class="pagegrid"><tbody><tr><td class="pagebody"><div class="pagecontent">
    <!-- The Header Section the doctor designed in Prescription settings, inside
         the printable area (2026-10-07). No brand name of the app's own here
         (2026-08-16). The rule under it separates the header from the patient
         details and prints whether or not a header was written. -->
    <div class="head">${headerMarkup(d.header)}</div>

    <div class="pt">
      <div><span>Name:</span> <b>${esc(ptName || "—")}</b></div>
      <div><span>Date:</span> ${esc(p.date || "—")}</div>
      <div><span>Age / Sex:</span> ${esc(p.age || "—")} / ${esc(p.gender || "—")}</div>
      <div><span>Mobile:</span> ${esc(ptPhone || "—")}</div>
      <div><span>Weight:</span> ${esc(p.weight || "—")} kg</div>
      <div><span>Address:</span> ${esc(p.address || "—")}</div>
    </div>

    <div class="body">
      <div class="left">${privacyCopy ? "" : clinicalBlocks || '<div class="block"><div class="block-title">Clinical</div><ul><li>—</li></ul></div>'}</div>
      <div class="divider"></div>
      <div class="right">
        <div class="rx-symbol">℞</div>
        ${rxRows ? `<table>${rxCols}${rxRows}</table>` : `<p style="font-size:${SCALE_PX(14)};color:#999">No medicines added.</p>`}
        ${adviceBlock}
        ${listBlock("Advised tests / investigation", d.adviceTest)}
        ${d.followUp ? `<div class="followup">${esc(fuLabel(d))}<b>${esc(d.followUp)}</b></div>` : ""}
      </div>
    </div>
    </div></td></tr></tbody>
    <tfoot><tr><td class="pagefoot">
      <div class="foot">
        <div class="brandbar">${d.hideMhsLogo === true ? "" : `
          <span class="bb-mhs">MHS</span>`}
          <span class="bb-by">By <img class="bb-exhort" src="exort-logo.png" alt="EXHORT" /></span>
        </div>
        <div class="sign"><span class="line">${esc(d.doctorName || "Signature")}</span></div>
      </div>${visibleHtml(d.footerHtml) ? `
      <div class="foot-body">${d.footerHtml}</div>` : ""}
    </td></tr></tfoot></table>
  </div>`;
}

/**
 * The Header Section as markup for `.head`, or "" when there is nothing
 * visible to print — so a doctor who never wrote a header gets the sheet
 * exactly as it always printed (`<div class="head"></div>`, pinned).
 *
 * "Visible" is text or an image. The editor leaves `<div><br></div>` and
 * `&nbsp;` behind when emptied, and neither is a header. A regex strip is
 * enough here because the input is already sanitised (no attributes can carry
 * a `>`, no scripts, no comments).
 */
function headerMarkup(h: PrescriptionHeader | undefined): string {
  if (!h) return "";
  if (h.split) {
    const l = visibleHtml(h.leftHtml) ? h.leftHtml : "";
    const r = visibleHtml(h.rightHtml) ? h.rightHtml : "";
    if (!l && !r) return "";
    return `<div class="head-split"><div class="head-half">${l}</div><div class="head-half">${r}</div></div>`;
  }
  if (!visibleHtml(h.html)) return "";
  const align = h.align === "center" || h.align === "right" ? h.align : "left";
  return `<div class="head-body" style="text-align: ${align}">${h.html}</div>`;
}

function visibleHtml(html: string | undefined): boolean {
  if (!html) return false;
  if (/<img\b/i.test(html)) return true;
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;|​/g, "").trim() !== "";
}

// ⚕️ Page fill, decided inside the document.
//
// A builder cannot know how tall a sheet came out — how many lines a diagnosis
// wrapped to, how tall the fonts that actually loaded are — so the sheet is
// written at its floor size and this script, running in the print document
// itself, finds the largest scale at which it still fits ONE page. Every length
// on the sheet is `calc(var(--k) * Npx)`, so setting `--k` grows the type, the
// cell padding and the column widths together.
//
// Three rules it must not break, in this order:
//   1. never shrink — `--k` starts at 1, which is the sheet exactly as it
//      printed before this existed;
//   2. never spill onto a page the prescription did not need;
//   3. never let an ℞ cell run past its own column — checked by measuring the
//      table AND every cell, so it holds even if the printer resolves a
//      different font from the one the widths were measured against.
//
// ⚕️ That third rule used to look at the TABLE only. A row the builder printed on
// one line (white-space: nowrap, because it measured as fitting) whose text came
// out wider in the print frame ran INTO the next column — "Before meal" 4–7px
// into the duration — and the table, still inside its own box, reported
// nothing. Measured by widening the glyphs of a built sheet after the fact
// (2026-11-15). Now a cell like that is found and its row is let go: it wraps at
// its spaces instead (`letWrap`), which is the one thing the physician asked of a
// line too long for the pad. Letting a row wrap changes nothing when it fits —
// `normal` only wraps where it must — so the page never loses by it.
// If anything here throws, `--k` stays unset and the sheet prints at its floor.
const FIT_SCRIPT = `(function(){
  // The text of a cell held on one line, against the cell's CONTENT box. Not
  // scrollWidth: that ignores text that spills into the cell's own empty right
  // padding, which is how a column ends up with its words touching the next.
  function held(c){
    if (c.style.whiteSpace !== 'nowrap') return false;
    var range = document.createRange();
    range.selectNodeContents(c);
    var rects = range.getClientRects(), right = 0;
    for (var i = 0; i < rects.length; i++) if (rects[i].right > right) right = rects[i].right;
    var pad = parseFloat(window.getComputedStyle(c).paddingRight) || 0;
    return right > c.getBoundingClientRect().right - pad + 1;
  }
  function cellsOf(sheet){
    return sheet.querySelectorAll('.right table td.rx-drug, .right table td.rx-mid');
  }
  function spills(sheet){
    var cells = cellsOf(sheet);
    for (var i = 0; i < cells.length; i++) if (held(cells[i])) return true;
    return false;
  }
  // Only a cell of SEVERAL words is let go, and only that cell: a single word
  // ("Continue", "1+0+1") has no space to wrap at and would be split mid-word,
  // which is worse than the few pixels it spills — for those the search below
  // backs the type off instead. Letting the whole ROW go turned on word-splitting
  // in its other cells ("Continu / e").
  function letWrap(sheet){
    var cells = cellsOf(sheet);
    for (var i = 0; i < cells.length; i++) {
      if (held(cells[i]) && /[ \\t]/.test((cells[i].textContent || '').trim())) {
        cells[i].style.whiteSpace = 'normal';
      }
    }
  }
  function fits(sheet, availH){
    var c = sheet.querySelector('.pagecontent');
    var f = sheet.querySelector('.pagefoot');
    if (!c) return false;
    var h = c.getBoundingClientRect().height + (f ? f.getBoundingClientRect().height : 0);
    if (h > availH) return false;
    var tables = sheet.querySelectorAll('.pagecontent table');
    for (var i = 0; i < tables.length; i++) {
      if (tables[i].scrollWidth > tables[i].clientWidth + 1) return false;
    }
    if (spills(sheet)) return false;
    return true;
  }
  function fit(sheet){
    var availH = parseFloat(sheet.getAttribute('data-avail-h'));
    var kMax = parseFloat(sheet.getAttribute('data-kmax'));
    sheet.style.setProperty('--k', '1');
    letWrap(sheet);
    if (!(availH > 0) || !(kMax > 1)) return;
    if (!fits(sheet, availH)) return;
    var lo = 1, hi = kMax;
    for (var i = 0; i < 9; i++) {
      var mid = (lo + hi) / 2;
      sheet.style.setProperty('--k', String(mid));
      if (fits(sheet, availH)) lo = mid; else hi = mid;
    }
    sheet.style.setProperty('--k', String(lo));
  }
  function run(){
    try {
      var sheets = document.querySelectorAll('.sheet');
      for (var i = 0; i < sheets.length; i++) fit(sheets[i]);
    } catch (e) { /* the sheet prints at its floor size */ }
  }
  run();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(run);
  window.addEventListener('load', run);
  window.addEventListener('beforeprint', run);
})();`;

/**
 * The page and its four margins exactly as they go into the printed `@page`
 * rule: each value as typed, or its default when blank (A4, 0.5 top/bottom,
 * 0.4 left/right). ONE answer, shared with the pad alignment test page
 * (`lib/padTestPage.ts`), whose dashed lines are only worth anything if they
 * fall where this sheet's printing starts and ends.
 */
export function pageBox(pg?: PrescriptionDoc["page"]) {
  return {
    unit: pg?.unit ?? "in",
    width: pg?.width || "8.27",
    height: pg?.height || "11.69",
    top: pg?.headerHeight || "0.5",
    right: pg?.marginRight || "0.4",
    bottom: pg?.footerHeight || "0.5",
    left: pg?.marginLeft || "0.4",
  };
}

// The sheet carries NO toolbar of its own. It is displayed inside the app's own
// print modal (`PrintSheetModal`), which owns the Print / Close buttons — the
// document is the medical page and nothing else, which is also what the gallery
// snapshot captures and what the printer receives.
export function buildPrescriptionHtml(d: PrescriptionDoc): string {
  // Page 1 is always the full prescription (real name, full clinical). When the
  // OPD "extra page" option is on, append a masked privacy copy as page 2.
  const fullPage = buildSheet(d, false);
  const privacyPage = d.extraPrivacyPage ? buildSheet(d, true) : "";

  // Page size + margins from Prescription settings, applied to the sheet and the
  // printed @page. Falls back to A4 with sensible margins.
  const box = pageBox(d.page);
  const u = box.unit;
  const pageW = `${box.width}${u}`;
  const pageH = `${box.height}${u}`;
  const padT = `${box.top}${u}`;
  const padR = `${box.right}${u}`;
  const padB = `${box.bottom}${u}`;
  const padL = `${box.left}${u}`;

  // ── Body Section (Prescription settings) ──────────────────────────────────
  // The same `bodyShares` call `buildSheet` measured its columns against, so
  // the grid the browser lays out and the widths the ℞ table was sized for can
  // never be two different answers.
  const share = bodyShares(d.page, d.body);
  // A top margin is a distance on paper, so it keeps the page's unit. Anything
  // unreadable or non-positive means "none" — a settings value must never be
  // guessed at on a printed medical document.
  const bodyTop = (v: string | undefined) => {
    const n = parseFloat(v ?? "");
    return Number.isFinite(n) && n > 0 ? `${n}${u}` : "0";
  };
  const leftTop = bodyTop(d.body?.leftTopMargin);
  const rightTop = bodyTop(d.body?.rightTopMargin);
  const bodyRule = d.body?.bottomLine ? " border-bottom: 1px solid #444;" : "";

  // The document is written into an about:blank window / off-screen iframe, so a
  // relative image src has no reliable base to resolve against. Pin one.
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  return `<!doctype html>
<html><head><meta charset="utf-8" />
<base href="${origin}/" />
<title>Prescription — ${esc(d.patient.name || "Patient")}</title>
<style>
  * { box-sizing: border-box; }
  /* Reserve the pre-printed letterhead header/footer band as a PAGE margin, so
     it is kept clear on every physical page of a multi-page prescription — not
     just page 1 (a one-time .sheet padding would be overprinted on overflow
     pages). The on-screen preview keeps the padding for WYSIWYG. */
  @page { size: ${pageW} ${pageH}; margin: ${padT} ${padR} ${padB} ${padL}; }
  body { font-family: ${PRINT_FONT}; color: #1a1a1a; margin: 0; background: #f0f0f0; }
  .sheet { background: #fff; width: ${pageW}; min-height: ${pageH}; margin: 16px auto; padding: ${padT} ${padR} ${padB} ${padL}; box-shadow: 0 2px 12px rgba(0,0,0,.15); }
  /* ACCENT. Five rules carry the app's brand colour and nothing else does: this
     rule, .rx-symbol, .block-title, .followup b and .bb-mhs. #1a73e8 / #185abc
     are theme C.pri[400] / C.pri[600], written out because this file imports
     no theme (the sheet must not change when the app's palette is edited).
     Green (#1d9e75 / #0f6e56) until 2026-10-05, when the physician moved the
     brand to blue and asked for the paper to match. Colour only — no size,
     spacing or text changed. */
  /* The Header Section the doctor designed, then the rule under it. The sizes
     inside are the doctor's own (set in the settings editor) and are NOT
     written through --k: the header prints as designed whatever the fill
     factor does to the prescription under it. The base size and line height
     are the editor surface's (RichTextEditor: 13px / 1.6), so a header looks
     on paper as it looked while it was typed. */
  .head { border-bottom: 2px solid #1a73e8; }
  .head-body, .head-split { font-size: 13px; line-height: 1.6; padding-bottom: 6px; overflow-wrap: break-word; word-break: normal; }
  /* Two UNEQUAL-proof halves: minmax(0, …) for the same reason .body and .pt
     carry it — a bare fr track floors at its content's min width, so one long
     word in one half would push the other off the sheet. */
  .head-split { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }
  .head img { max-width: 100%; }
  /* Two UNEQUAL halves: the right one (Date / Mobile / Address) starts past the
     middle of the sheet. minmax(0, …) for the same reason .body carries it — a
     bare fr track floors at its content's min width, so one long name or
     address would push the date column back to wherever it happened to fit and
     the offset would change from patient to patient. With minmax(0, …) the
     halves hold their share whatever they carry and long values wrap inside
     their own column. The gap is written from PT_GAP_PX so the CSS and the
     width bound above cannot drift apart. */
  .pt { display: grid; grid-template-columns: minmax(0, ${PT_LEFT_FR}fr) minmax(0, ${PT_RIGHT_FR}fr); gap: 4px ${PT_GAP_PX}px; font-size: ${SCALE_PX(14)}; margin: 14px 0 6px; }
  .pt span { color: #6b6b6b; }
  /* minmax(0, …): an fr track floors at its content's min width, so anything
     too wide on the ℞ side (a table, a long word) used to STEAL the clinical
     column's share and print a diagnosis one word per line. The two columns now
     hold their proportions whatever they carry, and content that does not fit
     wraps inside its own column. */
  /* The two fr values are the Body Section's separator (bodyShares), or the
     historic 0.7 / 1.7 when the slider has never been moved. They are written
     from the SAME call that sized the ℞ table and bounded the fill factor —
     a second answer here is how a table ends up wider than its own track. */
  .body { display: grid; grid-template-columns: minmax(0, ${share.left.toFixed(6)}fr) 0.5px minmax(0, ${share.rx.toFixed(6)}fr); gap: 0; margin-top: 10px;${bodyRule} }
  /* Per-column top margins from the Body Section. In the PAGE's unit, not
     through SCALE_PX: this is a distance the doctor measured on paper, like the
     page margins, and it must not grow when the type does. */
  .left { padding-right: 16px; padding-top: ${leftTop}; }
  .divider { background: #e5e5e3; }
  .right { padding-left: 18px; padding-top: ${rightTop}; }
  .rx-symbol { font-size: ${SCALE_PX(26)}; font-style: italic; color: #1a73e8; font-weight: 600; margin-bottom: 6px; }
  .block { margin-bottom: 12px; }
  /* The block that follows the ℞ table (Advice, Advised tests) sat directly on
     the last row's rule; give it the room every other block has. */
  .right table + .block { margin-top: 12px; }
  /* Written from the constants, so the sizes the width bound measures against
     and the sizes that print can never drift apart. */
  .block-title { font-size: ${SCALE_PX(BLOCK_TITLE_PX)}; font-weight: 700; color: #185abc; text-transform: uppercase; letter-spacing: .04em; margin-bottom: 3px; }
  ul { margin: 0; padding-left: 16px; }
  li { font-size: ${SCALE_PX(PROSE_PX)}; line-height: 1.5; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  /* Vertical padding scales with the sheet (it is height, which the fitting
     script measures). Horizontal padding does NOT: the column widths are shares
     of a fixed table now, so a padding that grew with the fit factor would eat the content
     box the widths were measured against. CELL_PAD_PX must stay 2 x this. */
  td { padding: ${SCALE_PX(7)} 4px; border-bottom: 0.5px solid #eee; vertical-align: top; overflow-wrap: anywhere; word-break: break-word; }
  /* Width comes from the colgroup (a share of the table) — not from here, or a
     px width would fight the percentage under table-layout: fixed. */
  .rx-no { color: #999; font-size: ${SCALE_PX(14)}; }
  /* ⚕️ ONE baseline per medicine row. The serial (14px), the name (13px) and the
     food / duration cells (11px) used to hang from the TOP of the row, so each
     size sat on its own baseline — up to 2px apart on every line. */
  .rx-no, .rx-drug, .rx-mid, .rx-note { vertical-align: baseline; }
  /* ⚕️ A medicine is never cut across two pages. A row that does not fit the
     rest of a page moves, whole, to the next one: a dose line that starts a
     page without its medicine name above it is a misread, not a tidy break.
     A tapering (>>>) row stays with the medicine it continues. */
  .right table tr { break-inside: avoid; page-break-inside: avoid; }
  .right table tr.rx-keep-next { break-after: avoid; page-break-after: avoid; }
  .rx-symbol { break-after: avoid; page-break-after: avoid; }
  .block-title { break-after: avoid; page-break-after: avoid; break-inside: avoid; page-break-inside: avoid; }
  li, .followup { break-inside: avoid; page-break-inside: avoid; }
  /* Column widths and the two font sizes are computed per sheet and emitted as
     a <colgroup> plus inline styles (see layoutRxColumns) — measured against
     what each column actually carries, so an empty "food" column holds no width
     the dose column needs. Do not put percentage widths back here. */
  /* The cell is regular; only the brand name inside it is bold. Note that
     layoutRxColumns still MEASURES the whole label as bold — an
     over-estimate by a couple of percent, which can only ever hand the
     column more room than it needs. Measuring the parts separately
     would print a shade larger and is not worth risking the one
     guarantee this table has: no cell past its own column. */
  .rx-drug { font-weight: 400; }
  .rx-drug b { font-weight: 600; }
  /* The medicine name and, under it, its dose — two block lines in ONE cell
     (2026-09-12). They are blocks so each is its own line; the cell's own
     white-space: nowrap is inherited, so neither wraps. The small top margin
     keeps the dose visibly attached to the name above it rather than floating
     midway between two medicines. A tapering row has no name, so its dose sits
     inline beside the ↳ instead. */
  .rx-name { display: block; }
  .rx-dose { display: block; color: #333; margin-top: ${SCALE_PX(2)}; }
  .rx-cont { color: #999; padding-left: 14px; }
  .rx-dose-inline { color: #333; padding-left: 6px; }
  .rx-mid { color: #333; }
  /* The duration cell sits on the BOTTOM line of its row (the dose line, or
     the name when there is none) at the dose's size, so the two share a
     baseline; the dots are a dotted rule on the baseline of an empty flex
     item, filling the rest of the line. */
  .rx-dur { vertical-align: bottom; }
  .rx-lead { display: flex; align-items: last baseline; }
  .rx-dots { flex: 1 1 auto; min-width: 16px; margin-left: 4px; border-bottom: 1px dotted #666; }
  /* A free-typed note is one of the ℞ table's own rows, so it takes the table's
     smaller size — at 14 it printed LARGER than the medicine names above it. */
  .rx-note { font-size: ${SCALE_PX(MID_PX)}; color: #444; font-style: italic; }
  .followup { margin-top: 18px; font-size: ${SCALE_PX(FOOT_PX)}; }
  .followup b { color: #185abc; }
  /* ⚕️ The page foot: brand bar at the left, signature at the right, both on
     the bottom edge of the printable area (2026-10-07). The 56px above the
     signature line is room to sign in; it is part of the foot's height, so the
     fitting script reserves it and the ℞ list can never run into it. */
  .foot { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; margin-top: 14px; }
  .sign { margin-top: 56px; text-align: right; font-size: ${SCALE_PX(FOOT_PX)}; color: #333; flex: 0 1 auto; min-width: 0; overflow-wrap: break-word; }
  .sign .line { display: inline-block; border-top: 1px solid #333; padding-top: 4px; min-width: min(200px, 100%); }
  /* The Footer Section the doctor designed, under the signature row — the
     last thing on every page. Like .head-body: the editor's base size, never
     written through --k, and part of the foot the fitting script measures. */
  .foot-body { margin-top: 8px; padding-top: 6px; border-top: 0.5px solid #e5e5e3; font-size: 13px; line-height: 1.6; overflow-wrap: break-word; word-break: normal; }
  .foot-body img { max-width: 100%; }
  /* Sheet-as-table so the brand bar can live in <tfoot>. Scoped resets: the
     global table/td rules above belong to the Rx table and must not leak in
     (the child combinators keep them off the nested Rx table too). */
  .pagegrid { width: 100%; border-collapse: collapse; table-layout: auto; }
  /* overflow-wrap / word-break are INHERITED, so the ℞-cell rule above used to
     reach the clinical column through this cell and break "multifocal" as
     "multifoc / al". "anywhere" also drops an element's min-content width to a
     single character, which is what let the left column be squeezed to nothing.
     Reset both here; a long word on the left still wraps (break-word); it just
     no longer splits mid-word or collapses its column. */
  .pagegrid > tbody > tr > td.pagebody { padding: 0; border: none; vertical-align: top; overflow-wrap: break-word; word-break: normal; }
  .pagegrid > tfoot > tr > td.pagefoot { padding: 0; border: none; vertical-align: bottom; }
  /* ⚕️ A formatting context of its own, so a margin at the top of the header (a
     pasted paragraph) stays INSIDE the box FIT_SCRIPT measures. Collapsed out
     of it, the script grew a sheet past the page by that much and printed a
     second page for the last line, or for the foot alone. Nothing moves. */
  .pagecontent { display: flow-root; }
  .brandbar { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; border-top: 0.5px solid #e5e5e3; padding-top: 7px; flex: 1 0 auto; }
  .bb-mhs { display: inline-flex; align-items: center; justify-content: center; width: 48px; height: 30px; border-radius: 7px; background: #1a73e8; color: #fff; font-size: 13px; font-weight: 700; letter-spacing: .04em; }
  .bb-by { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #6b6b6b; }
  .bb-exhort { height: 19px; width: auto; display: block; }
  /* Each sheet starts on its own printed page. */
  .sheet + .sheet { page-break-before: always; }
  /* In print the header/footer band is reserved by the @page margin, so the
     sheet fills the margined content box with no padding of its own (padding
     would double-reserve and clip content on overflow pages). */
  /* On screen a sheet is a full page tall, so stretch the table and let the
     tfoot fall to the bottom of it — that is the bar the doctor sees in Preview.
     Screen only: making .sheet a flex container in print risks breaking how the
     table fragments across pages. */
  @media screen { .sheet { display: flex; flex-direction: column; } .pagegrid { flex: 1 1 auto; height: 100%; } }
  @media print {
    body { background: #fff; }
    .sheet { box-shadow: none; margin: 0; width: auto; min-height: 0; padding: 0; }
    /* ⚕️ In print the table is stretched to the printable height too, so the
       foot — brand bar and SIGNATURE — sits at the bottom of the paper on a
       short prescription instead of under its last line (physician's decision,
       2026-10-07). The printable height is the page less the top and bottom
       margins the @page rule reserves; 4px are taken off so a rounding hair can
       never push a blank second page out of the printer. On a table a height
       is a minimum, so a prescription that genuinely needs a second page still
       fragments as before, with the foot repeated under each part. */
    .pagegrid { height: calc(${pageH} - ${padT} - ${padB} - 4px); }
    /* ⚕️ The ↳ tapering marker is a SCREEN aid and does not go on paper
       (physician's decision, 2026-09-12). It is on screen — in the print
       preview and in the gallery snapshot — and gone from the printed sheet.

       On paper a tapering row's dose starts on the SAME vertical line as every
       other dose (physician's decision on a printed sheet, replacing the
       indent it kept until then): the ↳ takes no room and the dose loses its
       padding. The row still reads as the medicine above continuing — no
       serial, no name, kept on its page (rx-keep-next). The width maths stays
       safe: drugLineNeed still counts CONT_INDENT_PX, so the printed row is
       narrower than the column measured for it, never wider. */
    .rx-cont { display: none; }
    .rx-dose-inline { padding-left: 0; }${bodyRule ? "" : `
    /* ⚕️ The blank space under a column's last block must not be what takes a
       second page: it printed one holding the foot alone. On paper only, so the
       fit script measures as before; kept when there is a line under the body,
       which it holds off the last words. */
    .body > div > .block:last-child { margin-bottom: 0; }`}
  }
</style></head>
<body>
  ${fullPage}
  ${privacyPage}
<script>${FIT_SCRIPT}</script>
</body></html>`;
}
