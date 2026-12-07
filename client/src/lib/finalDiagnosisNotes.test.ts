import { describe, expect, it } from "vitest";
import {
  carryNotesOnEdit,
  decodeFdn,
  encodeFdn,
  finalDiagnosisForPrint,
  latestNotesByDiagnosis,
  noteFor,
  notesToSave,
  withNote,
} from "./finalDiagnosisNotes";

describe("encode / decode", () => {
  it("round-trips a pair, and a bare string is a diagnosis with no note", () => {
    expect(decodeFdn(encodeFdn("DM", "Uncontrolled"))).toEqual({ diagnosis: "DM", note: "Uncontrolled" });
    expect(decodeFdn("DM")).toEqual({ diagnosis: "DM", note: "" });
  });
  it("keeps a note that itself holds anything but the separator", () => {
    expect(decodeFdn(encodeFdn("DM", "HbA1c 9.1 — on insulin")).note).toBe("HbA1c 9.1 — on insulin");
  });
});

describe("noteFor / withNote", () => {
  it("matches on capitals and spacing only", () => {
    const notes = [encodeFdn("DM", "Uncontrolled")];
    expect(noteFor(notes, "dm")).toBe("Uncontrolled");
    expect(noteFor(notes, "  D M ")).toBe("");
    expect(noteFor(notes, "DM type 2")).toBe("");
  });
  it("sets, replaces and (on a blank) removes", () => {
    let n = withNote([], "DM", "Uncontrolled");
    expect(noteFor(n, "DM")).toBe("Uncontrolled");
    n = withNote(n, "DM", "Controlled now");
    expect(n).toHaveLength(1);
    expect(noteFor(n, "DM")).toBe("Controlled now");
    n = withNote(n, "DM", "   ");
    expect(n).toEqual([]);
  });
  it("leaves another diagnosis's note alone", () => {
    const n = withNote(withNote([], "DM", "a"), "PUO", "b");
    expect(noteFor(withNote(n, "DM", ""), "PUO")).toBe("b");
  });
});

describe("carryNotesOnEdit", () => {
  const notes = [encodeFdn("DM", "Uncontrolled")];
  it("a line corrected in place keeps its note", () => {
    const out = carryNotesOnEdit(["DM"], ["Diabetes mellitus"], notes);
    expect(noteFor(out, "Diabetes mellitus")).toBe("Uncontrolled");
    expect(noteFor(out, "DM")).toBe("");
  });
  it("a spelling change in capitals only changes nothing", () => {
    expect(carryNotesOnEdit(["DM"], ["dm"], notes)).toEqual(notes);
  });
  it("a different number of lines moves no note", () => {
    expect(carryNotesOnEdit(["DM", "PUO"], ["PUO"], notes)).toEqual(notes);
    expect(carryNotesOnEdit(["DM"], ["DM", "PUO"], notes)).toEqual(notes);
  });
  it("never overwrites a note the new text already has", () => {
    const both = [encodeFdn("DM", "a"), encodeFdn("Diabetes", "b")];
    const out = carryNotesOnEdit(["DM"], ["Diabetes"], both);
    expect(noteFor(out, "Diabetes")).toBe("b");
  });
  it("keeps the old note while another line still has the old text", () => {
    const out = carryNotesOnEdit(["DM", "DM"], ["DM", "T2DM"], notes);
    expect(noteFor(out, "DM")).toBe("Uncontrolled");
    expect(noteFor(out, "T2DM")).toBe("Uncontrolled");
  });
});

describe("notesToSave", () => {
  it("sends only the notes of diagnoses that are on the list, in list order, once each", () => {
    const notes = [encodeFdn("PUO", "5 days"), encodeFdn("DM", "Uncontrolled"), encodeFdn("Gone", "x")];
    expect(notesToSave(["DM", "PUO", "DM"], notes)).toEqual([
      encodeFdn("DM", "Uncontrolled"),
      encodeFdn("PUO", "5 days"),
    ]);
  });
  it("a note on a line removed this visit is not sent, but is not lost from state either", () => {
    const notes = [encodeFdn("DM", "Uncontrolled")];
    expect(notesToSave([], notes)).toEqual([]);
    expect(notes).toEqual([encodeFdn("DM", "Uncontrolled")]);
  });
  it("a blank note is not a note", () => {
    expect(notesToSave(["DM"], [encodeFdn("DM", "  ")])).toEqual([]);
  });
});

describe("finalDiagnosisForPrint", () => {
  it("prints the note beside its diagnosis exactly as typed; no note prints as before", () => {
    expect(finalDiagnosisForPrint(["DM", "PUO"], [encodeFdn("DM", "Uncontrolled")])).toEqual([
      "DM — Uncontrolled",
      "PUO",
    ]);
  });
  it("never changes the diagnosis text itself", () => {
    expect(finalDiagnosisForPrint(["dm"], [encodeFdn("DM", "x")])).toEqual(["dm — x"]);
  });
});

describe("latestNotesByDiagnosis", () => {
  const v = (createdAt: string, dx: string[], notes: string[]) => ({ createdAt, finalDiagnosis: dx, finalDiagnosisNotes: notes });
  it("takes the newest visit's note per diagnosis", () => {
    const m = latestNotesByDiagnosis([
      v("2026-01-01T00:00:00Z", ["DM"], [encodeFdn("DM", "old")]),
      v("2026-03-01T00:00:00Z", ["dm"], [encodeFdn("dm", "Uncontrolled")]),
    ]);
    expect(m.get("dm")).toBe("Uncontrolled");
  });
  // ⚕️ Independent review, 08/12/2026: the first version skipped a newer
  // visit with no note, so "Uncontrolled", taken out by the doctor at visit 2
  // because DM was controlled, came back at visit 3 and printed.
  it("⚕️ the newest visit that LISTED the diagnosis decides: a note taken out there stays out", () => {
    const m = latestNotesByDiagnosis([
      v("2026-01-01T00:00:00Z", ["DM"], [encodeFdn("DM", "Uncontrolled")]),
      v("2026-03-01T00:00:00Z", ["DM"], []),
    ]);
    expect(m.has("dm")).toBe(false);
  });
  it("a newer visit that did not list the diagnosis does not hide its note", () => {
    const m = latestNotesByDiagnosis([
      v("2026-01-01T00:00:00Z", ["DM"], [encodeFdn("DM", "Uncontrolled")]),
      v("2026-03-01T00:00:00Z", ["PUO"], []),
      { createdAt: "2026-04-01T00:00:00Z" },
    ]);
    expect(m.get("dm")).toBe("Uncontrolled");
  });
  it("ignores blank notes", () => {
    expect(latestNotesByDiagnosis([v("2026-01-01T00:00:00Z", ["DM"], [encodeFdn("DM", " ")])]).size).toBe(0);
  });
});
