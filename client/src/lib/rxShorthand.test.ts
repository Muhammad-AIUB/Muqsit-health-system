import { describe, expect, it } from "vitest";
import { parseDose, splitDrugLabel } from "./rxShorthand";

// ⚕️ This decides which part of a medicine on the PRINTED prescription is set
// in bold. It must never change the text itself — only where the emphasis
// falls — so every case below also asserts the round-trip.
describe("splitDrugLabel", () => {
  const parts = (s: string) => {
    const { before, name, after } = splitDrugLabel(s);
    // The guarantee that makes this safe on a legal document.
    expect(before + name + after).toBe(s);
    return [before, name, after];
  };

  it("puts the brand name between the dosage form and the strength", () => {
    expect(parts("Tablet. Napa 500 mg")).toEqual(["Tablet. ", "Napa", " 500 mg"]);
    expect(parts("Capsule. Denvar 400 mg")).toEqual(["Capsule. ", "Denvar", " 400 mg"]);
    expect(parts("Tablet. Barcavir 0.5 mg")).toEqual(["Tablet. ", "Barcavir", " 0.5 mg"]);
  });

  it("keeps a multi-word dosage form, qualifier and all, out of the name", () => {
    // Enteric-coated is not plain and SC is not IV — the qualifier belongs to
    // the form, never to the name.
    expect(parts("Tablet (Enteric Coated). Pantonix 40 mg")).toEqual(["Tablet (Enteric Coated). ", "Pantonix", " 40 mg"]);
    expect(parts("SC Injection. Diasulin")).toEqual(["SC Injection. ", "Diasulin", ""]);
    expect(parts("Oral Solution. Avolac 3.35 gm/5 ml")).toEqual(["Oral Solution. ", "Avolac", " 3.35 gm/5 ml"]);
  });

  it("reads a compound strength as one trailing run", () => {
    expect(parts("Suspension. Fimoxyl 125 mg/5 ml")).toEqual(["Suspension. ", "Fimoxyl", " 125 mg/5 ml"]);
  });

  it("treats a trailing N/A as the strength, not part of the name", () => {
    // The medicines table writes N/A when no strength is recorded.
    expect(parts("Tablet. Bicozin N/A")).toEqual(["Tablet. ", "Bicozin", " N/A"]);
  });

  it("keeps a trailing letter that is part of the name", () => {
    // "Osteocal D" is the brand — there is no strength to peel off.
    expect(parts("Tablet. Osteocal D")).toEqual(["Tablet. ", "Osteocal D", ""]);
    expect(parts("Syrup. Tuscolic")).toEqual(["Syrup. ", "Tuscolic", ""]);
  });

  it("never eats the name when the brand itself starts with a digit", () => {
    // A medicine always keeps a name: the first token after the form can never
    // be read as the strength.
    expect(parts("Tablet. 5-FU 500 mg")).toEqual(["Tablet. ", "5-FU", " 500 mg"]);
  });

  it("handles the dot-less abbreviations doctors free-type", () => {
    expect(parts("tab Seclo 20 mg")).toEqual(["tab ", "Seclo", " 20 mg"]);
    expect(parts("inj Halopid")).toEqual(["inj ", "Halopid", ""]);
  });

  it("takes no form when there is none to take", () => {
    expect(parts("Napa 500 mg")).toEqual(["", "Napa", " 500 mg"]);
    // A decimal strength must not be mistaken for a dosage form's full stop.
    expect(parts("Napa 0.5 mg")).toEqual(["", "Napa", " 0.5 mg"]);
  });

  it("does not swallow a long free-typed line as a dosage form", () => {
    const s = "Take one after every meal for as long as the cough lasts. Review";
    const [before] = parts(s);
    expect(before).toBe("");
  });

  it("reports no name rather than guessing one", () => {
    // The caller falls back to emphasising the whole label.
    expect(splitDrugLabel("Tablet.")).toEqual({ before: "Tablet.", name: "", after: "" });
    expect(splitDrugLabel("")).toEqual({ before: "", name: "", after: "" });
  });

  it("preserves odd spacing exactly", () => {
    expect(parts("Tablet.   Napa    500 mg")).toEqual(["Tablet.   ", "Napa", "    500 mg"]);
    expect(parts("  Tablet. Napa 500 mg  ")).toEqual(["  Tablet. ", "Napa", " 500 mg  "]);
  });
});

// ⚕️ parseDose runs on blur/Enter in the ℞ pad's dose cell and its output is
// PRINTED. A free-typed dose must come back byte-identical; only the pure
// shorthand alphabet (digits and dots, as documented on parseDose) expands.
describe("parseDose", () => {
  it("leaves a typed dose with words or units exactly as entered", () => {
    for (const s of ["2.5 ml", "7.5 ml", "1 tsf. 3 times daily", "Apply 0.5% cream", "0.5 ml", "1.5 tab"]) {
      expect(parseDose(s)).toBe(s);
    }
  });

  it("still expands every documented shorthand", () => {
    expect(parseDose("101")).toBe("1+0+1");
    expect(parseDose("220")).toBe("2+2+0");
    expect(parseDose("203")).toBe("2+0+3");
    expect(parseDose("320018")).toBe("32+00+18");
    expect(parseDose(".50.5")).toBe("1/2+0+1/2");
    expect(parseDose(".5.5.5")).toBe("1/2+1/2+1/2");
    expect(parseDose("10.5")).toBe("1+0+1/2");
    expect(parseDose("  101 ")).toBe("1+0+1");
  });

  it("keeps a plain decimal and an already-written schedule unchanged", () => {
    expect(parseDose("2.5")).toBe("2.5");
    expect(parseDose("0.25")).toBe("0.25");
    expect(parseDose("1+0+1")).toBe("1+0+1");
    expect(parseDose("")).toBe("");
  });

  // ⚕️ The physician's examples (07/12/2026), verbatim: the packed forms that
  // already worked must keep working exactly as before.
  it("keeps the packed forms the physician named", () => {
    expect(parseDose("101")).toBe("1+0+1");
    expect(parseDose("1111")).toBe("1+1+1+1");
    expect(parseDose(".50.5")).toBe("1/2+0+1/2");
  });
});

// ⚕️ Space-separated doses (physician, 07/12/2026): "1 0 1 likhleo 1+0+1
// hobe"; "2.5 0 0" → "2 ½+0+0". Decided with the physician the same day:
// each space-separated part is ONE slot, whatever its digits; a part N.5 is
// "N ½" and a lone .5 / 0.5 is "½" (the ½ sign in this form; the packed
// ".50.5" keeps its "1/2"); any other decimal (.25, .75, 2.50) leaves the
// whole dose exactly as typed.
describe("parseDose — doses typed with spaces", () => {
  it("reads each part as a slot, like the packed form", () => {
    expect(parseDose("1 0 1")).toBe("1+0+1");
    expect(parseDose("1 1 1 1")).toBe("1+1+1+1");
    expect(parseDose("  1   0  1 ")).toBe("1+0+1");
  });

  it("writes a whole number and a half as N ½", () => {
    expect(parseDose("2.5 0 0")).toBe("2 ½+0+0");
    expect(parseDose("1.5 1.5 0")).toBe("1 ½+1 ½+0");
    expect(parseDose("0 0 10.5")).toBe("0+0+10 ½");
  });

  it("writes a lone half as ½", () => {
    expect(parseDose(".5 0 1")).toBe("½+0+1");
    expect(parseDose("0.5 0 1")).toBe("½+0+1");
  });

  it("keeps a multi-digit part whole, and takes two or five parts", () => {
    expect(parseDose("10 0 10")).toBe("10+0+10");
    expect(parseDose("1 1")).toBe("1+1");
    expect(parseDose("1 1 1 1 1")).toBe("1+1+1+1+1");
  });

  it("leaves the whole dose as typed when a part is any other decimal", () => {
    for (const s of ["2.25 0 0", "0.75 0 1", "1 .25 1", "2.50 0 0", "1. 0 1", ". 0 1", "2..5 0 0", "00.5 0 1"]) {
      expect(parseDose(s)).toBe(s);
    }
  });

  it("leaves words, units and a written schedule as typed", () => {
    for (const s of ["2.5 ml", "1 tsf 3 times", "1 0 1 after meal", "1 1/2 0 0", "1 + 0 + 1"]) {
      expect(parseDose(s)).toBe(s);
    }
  });
});
