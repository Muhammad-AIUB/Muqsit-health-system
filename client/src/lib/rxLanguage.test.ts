import { describe, expect, it } from "vitest";
import { habitIn, rxCellIn, rxForPrint, rxItemsIn } from "./rxLanguage";
import type { RxItem } from "@/types";

// ⚕️ The physician's table, word for word (2026-10-14). A failure here is a
// change to what prints on a prescription — check with the physician first.
const TABLE: [string, string][] = [
  ["Before meal", "খাবারের আগে"],
  ["After meal", "খাবারের পরে"],
  ["With food", "খাবারের সাথে"],
  ["2 hr before meal", "খাবারের ২ ঘণ্টা আগে"],
  ["2 hr after meal", "খাবারের ২ ঘণ্টা পরে"],
  ["2 hr before or after meal", "খাবারের ২ ঘণ্টা আগে বা পরে"],
  // Minutes (09/12/2026): the hour phrase with মিনিট for ঘণ্টা — the physician's 20mbm / 20mam.
  ["20 min before meal", "খাবারের ২০ মিনিট আগে"],
  ["20 min after meal", "খাবারের ২০ মিনিট পরে"],
  ["20 min before or after meal", "খাবারের ২০ মিনিট আগে বা পরে"],
  ["Continue", "চলবে"],
  ["7 days", "৭ দিন"],
  ["2 week", "২ সপ্তাহ"],
  ["2 month", "২ মাস"],
  ["at night", "রাতে"],
];

describe("rxCellIn — the approved table", () => {
  it.each(TABLE)("%s → %s", (en, bn) => {
    expect(rxCellIn(en, "bn")).toBe(bn);
  });

  it.each(TABLE)("…and back: %s ← %s", (en, bn) => {
    expect(rxCellIn(bn, "en")).toBe(en);
  });

  it("reads English in any capitals", () => {
    expect(rxCellIn("Before Meal", "bn")).toBe("খাবারের আগে");
    expect(rxCellIn("CONTINUE", "bn")).toBe("চলবে");
  });

  it("takes a decimal count of hours", () => {
    expect(rxCellIn("1.5 hr before meal", "bn")).toBe("খাবারের ১.৫ ঘণ্টা আগে");
    expect(rxCellIn("খাবারের ১.৫ ঘণ্টা আগে", "en")).toBe("1.5 hr before meal");
  });

  it("reads the plural units, and writes the app's own English back", () => {
    expect(rxCellIn("1 days", "bn")).toBe("১ দিন");
    expect(rxCellIn("১ দিন", "en")).toBe("1 days");
    expect(rxCellIn("2 weeks", "bn")).toBe("২ সপ্তাহ");
    expect(rxCellIn("২ সপ্তাহ", "en")).toBe("2 week");
    expect(rxCellIn("3 months", "bn")).toBe("৩ মাস");
  });
});

describe("rxCellIn — digits", () => {
  it("writes a dose schedule in Bangla digits and back", () => {
    expect(rxCellIn("1+0+1", "bn")).toBe("১+০+১");
    expect(rxCellIn("১+০+১", "en")).toBe("1+0+1");
    expect(rxCellIn("1/2+0+1/2", "bn")).toBe("১/২+০+১/২");
    expect(rxCellIn("12+00+08", "bn")).toBe("১২+০০+০৮");
  });

  // ⚕️ Physician, 08/12/2026: "2 ½+0+0" prints "২ ½+০+০" — digits in Bangla, the ½ sign kept.
  it("⚕️ writes a dose holding the ½ sign in Bangla digits, the ½ kept, and back", () => {
    expect(rxCellIn("2 ½+0+0", "bn")).toBe("২ ½+০+০");
    expect(rxCellIn("½+0+1", "bn")).toBe("½+০+১");
    expect(rxCellIn("1 ½+1 ½+0", "bn")).toBe("১ ½+১ ½+০");
    expect(rxCellIn("২ ½+০+০", "en")).toBe("2 ½+0+0");
    // A ½ with no digit beside it is no schedule: left as written.
    expect(rxCellIn("½", "bn")).toBe("½");
  });

  it("⚕️ keeps a decimal point a point — never the dari", () => {
    expect(rxCellIn("0.5", "bn")).toBe("০.৫");
    expect(rxCellIn("0.5", "bn")).not.toContain("।");
    expect(rxCellIn("০.৫", "en")).toBe("0.5");
  });

  it("keeps the spacing of a schedule exactly as written", () => {
    expect(rxCellIn("1 + 0 + 1", "bn")).toBe("১ + ০ + ১");
  });

  it("finishes a cell that is half Bangla already", () => {
    expect(rxCellIn("2 মাস", "bn")).toBe("২ মাস");
    expect(rxCellIn("৭ days", "en")).toBe("7 days");
  });
});

describe("rxCellIn — what it does not touch", () => {
  it("leaves text the table does not cover exactly as written", () => {
    for (const s of ["2.5 ml", "Take rest", "1m", "1-0-1", "after lunch", ""]) {
      expect(rxCellIn(s, "bn")).toBe(s);
      expect(rxCellIn(s, "en")).toBe(s);
    }
  });

  it("never rewrites an English cell when asked for English", () => {
    expect(rxCellIn("2 weeks", "en")).toBe("2 weeks");
    expect(rxCellIn("before meal", "en")).toBe("before meal");
  });

  it("never rewrites a Bangla cell when asked for Bangla", () => {
    expect(rxCellIn("খাবারের আগে", "bn")).toBe("খাবারের আগে");
    expect(rxCellIn("নিজে লেখা", "bn")).toBe("নিজে লেখা");
  });
});

// ⚕️ THE SERVER'S COPY MUST AGREE. `server/src/rx-habits/rxLanguage.ts` reads a
// Bangla cell as its English so that BAN and EN prescriptions are ONE habit in
// "Your usual" (`signatureOf`). This table is duplicated VERBATIM in
// `server/src/rx-habits/normalise.spec.ts`, which runs the server's copy. Edit
// one and the other goes red; change an expectation only on the physician's say.
const SERVER_MIRROR: [string, string][] = [
  ["খাবারের আগে", "Before meal"],
  ["খাবারের পরে", "After meal"],
  ["খাবারের সাথে", "With food"],
  ["খাবারের ২ ঘণ্টা আগে", "2 hr before meal"],
  ["খাবারের ২ ঘণ্টা পরে", "2 hr after meal"],
  ["খাবারের ২ ঘণ্টা আগে বা পরে", "2 hr before or after meal"],
  ["খাবারের ১.৫ ঘণ্টা আগে", "1.5 hr before meal"],
  ["খাবারের ২০ মিনিট আগে", "20 min before meal"],
  ["খাবারের ২০ মিনিট পরে", "20 min after meal"],
  ["খাবারের ২০ মিনিট আগে বা পরে", "20 min before or after meal"],
  ["চলবে", "Continue"],
  ["৭ দিন", "7 days"],
  ["১ দিন", "1 days"],
  ["২ সপ্তাহ", "2 week"],
  ["২ মাস", "2 month"],
  ["রাতে", "at night"],
  ["১+০+১", "1+0+1"],
  ["১/২+০+১/২", "1/2+0+1/2"],
  ["০.৫", "0.5"],
  ["১ + ০ + ১", "1 + 0 + 1"],
  ["৭ days", "7 days"],
  // Not in the table: left exactly as written. English cells: never rewritten.
  ["২.৫ মিলি", "২.৫ মিলি"],
  ["খাবারের পর", "খাবারের পর"],
  ["নিজে লেখা", "নিজে লেখা"],
  ["After food", "After food"],
  ["7 Days", "7 Days"],
  ["after meal", "after meal"],
  ["1-0-1", "1-0-1"],
  ["", ""],
];

describe("rxCellIn — the server's copy must agree (BAN and EN are one habit)", () => {
  it.each(SERVER_MIRROR)("%j → %j", (input, english) => {
    expect(rxCellIn(input, "en")).toBe(english);
  });
});

const item = (over: Partial<RxItem>): RxItem => ({ drug: "Tablet. Napa 500 mg", dose: "", instruction: "", duration: "", ...over });

describe("rxItemsIn", () => {
  it("writes the three cells and nothing else", () => {
    const [out] = rxItemsIn([item({ dose: "1+0+1", instruction: "Before meal", duration: "7 days" })], "bn");
    expect(out).toEqual(item({ dose: "১+০+১", instruction: "খাবারের আগে", duration: "৭ দিন" }));
  });

  it("leaves a note line alone", () => {
    const note = item({ drug: "Take rest for 2 weeks", isNote: true });
    expect(rxItemsIn([note], "bn")[0]).toBe(note);
  });

  it("hands back the same list when nothing changes", () => {
    const list = [item({ dose: "১+০+১" })];
    expect(rxItemsIn(list, "bn")).toBe(list);
  });
});

describe("habitIn", () => {
  it("writes the habit and its tapering lines", () => {
    const h = { id: "h1", dose: "1+0+1", food: "After meal", duration: "5 days", contLines: [{ dose: "0+0+1", food: "", duration: "Continue" }] };
    expect(habitIn(h, "bn")).toEqual({
      id: "h1", dose: "১+০+১", food: "খাবারের পরে", duration: "৫ দিন",
      contLines: [{ dose: "০+০+১", food: "", duration: "চলবে" }],
    });
  });
});

// ⚕️ Printing (physician's decision, 2026-11-23): BAN prints the dose / food /
// duration in Bangla, EN prints what was entered; the pad is never converted.
describe("rxForPrint", () => {
  const pad: RxItem[] = [
    { drug: "Tablet. Napa 500 mg", dose: "1+0+1", instruction: "Before meal", duration: "5 days" },
    { drug: "Tablet. Barcavir 0.5 mg", dose: "1+0+0", instruction: "after food", duration: "Continue" },
  ];

  it("BAN: the three columns in the physician's table, the name and uncovered text as written", () => {
    const out = rxForPrint(pad, "bn");
    expect(out[0]).toEqual({ drug: "Tablet. Napa 500 mg", dose: "১+০+১", instruction: "খাবারের আগে", duration: "৫ দিন" });
    expect(out[1]).toEqual({ drug: "Tablet. Barcavir 0.5 mg", dose: "১+০+০", instruction: "after food", duration: "চলবে" });
  });

  it("BAN: the pad's own lines are not changed", () => {
    const before = JSON.stringify(pad);
    rxForPrint(pad, "bn");
    expect(JSON.stringify(pad)).toBe(before);
  });

  it("EN: exactly what was entered — the same list, a Bangla line saved earlier too", () => {
    expect(rxForPrint(pad, "en")).toBe(pad);
    const saved: RxItem[] = [{ drug: "Tablet. Napa 500 mg", dose: "১+০+১", instruction: "খাবারের আগে", duration: "৫ দিন" }];
    expect(rxForPrint(saved, "en")).toBe(saved);
  });

  // The physician's own examples (message of 07/12/2026), shouted capitals and
  // singular units included: 1+0+1, BEFORE meal / after meal, 2 month / 2 week / 2 day.
  it.each([
    ["1+0+1", "BEFORE meal", "2 month", "১+০+১", "খাবারের আগে", "২ মাস"],
    ["1+1+1", "after meal", "2 week", "১+১+১", "খাবারের পরে", "২ সপ্তাহ"],
    ["0+0+1", "After Meal", "2 day", "০+০+১", "খাবারের পরে", "২ দিন"],
  ])("BAN prints %s / %s / %s as %s / %s / %s", (dose, instruction, duration, d, i, u) => {
    const [out] = rxForPrint([{ drug: "Tablet. Napa 500 mg", dose, instruction, duration }], "bn");
    expect([out.dose, out.instruction, out.duration]).toEqual([d, i, u]);
  });

  it("a note keeps its text in BAN", () => {
    const note: RxItem[] = [{ drug: "Insulin as advised", dose: "", instruction: "", duration: "", isNote: true }];
    expect(rxForPrint(note, "bn")).toEqual(note);
  });
});
