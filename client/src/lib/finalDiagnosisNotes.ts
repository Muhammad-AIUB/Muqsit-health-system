// ⚕️ "Additional information" beside a Final diagnosis (physician, 07/12/2026):
// `DM` — `Uncontrolled`. It is the doctor's own words about ONE diagnosis, and
// it comes back beside that diagnosis in the Previous diagnosis panel at the
// patient's next visit.
//
// Stored in its own list on the prescription (`finalDiagnosisNotes`), one
// "diagnosis<SEP>note" string per diagnosis that carries a note — the same shape
// as `previousComplaints` (`lib/previousComplaints.ts`). It is NEVER written into
// `finalDiagnosis`: statistics, the ••• special advice and the prescribing alerts
// all read that text and match on it, so a note inside it would silently stop
// every one of them matching.
//
// A diagnosis and its note are matched by `diagnosisKey` — capitals and spacing
// only, never a part of the words — the same fold the ••• advice uses.

import { diagnosisKey } from "@/lib/rxDrugAdvice";

export const FDN_SEP = String.fromCharCode(1);

export const encodeFdn = (diagnosis: string, note: string): string => `${diagnosis}${FDN_SEP}${note}`;

export const decodeFdn = (s: string): { diagnosis: string; note: string } => {
  const i = s.indexOf(FDN_SEP);
  return i < 0 ? { diagnosis: s, note: "" } : { diagnosis: s.slice(0, i), note: s.slice(i + 1) };
};

/** The note written for this diagnosis in this list ("" when none). */
export function noteFor(notes: readonly string[], diagnosis: string): string {
  const key = diagnosisKey(diagnosis);
  if (!key) return "";
  for (const s of notes) {
    const d = decodeFdn(s);
    if (diagnosisKey(d.diagnosis) === key && d.note.trim()) return d.note;
  }
  return "";
}

/** This diagnosis's note set to `note`. A blank note takes the entry away. */
export function withNote(notes: readonly string[], diagnosis: string, note: string): string[] {
  const key = diagnosisKey(diagnosis);
  const rest = notes.filter((s) => diagnosisKey(decodeFdn(s).diagnosis) !== key);
  return note.trim() ? [...rest, encodeFdn(diagnosis.trim(), note)] : rest;
}

/**
 * A line corrected IN PLACE keeps its note (✎ Edit, same number of lines, the
 * text of that line changed): the note was written about that line, and the
 * correction is of its spelling. Anything else — a line added, taken off or
 * ticked in — leaves the notes as they are: a note is never moved to a line by
 * a guess, and one whose diagnosis is not on the list is only not sent
 * (`notesToSave`), so Undo of a removal finds it again.
 */
export function carryNotesOnEdit(
  before: readonly string[],
  after: readonly string[],
  notes: readonly string[],
): string[] {
  if (before.length !== after.length) return [...notes];
  let out = [...notes];
  for (let i = 0; i < before.length; i++) {
    if (diagnosisKey(before[i]) === diagnosisKey(after[i])) continue;
    const note = noteFor(out, before[i]);
    if (!note || noteFor(out, after[i])) continue;
    if (!after.some((a) => diagnosisKey(a) === diagnosisKey(before[i]))) out = withNote(out, before[i], "");
    out = withNote(out, after[i], note);
  }
  return out;
}

/** What a prescription stores: the notes of the diagnoses it lists, in the
 *  order they are listed, one per diagnosis. */
export function notesToSave(diagnoses: readonly string[], notes: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const dx of diagnoses) {
    const key = diagnosisKey(dx);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const note = noteFor(notes, dx);
    if (note.trim()) out.push(encodeFdn(dx.trim(), note));
  }
  return out;
}

/** The Final diagnosis section of the printed sheet: "DM — Uncontrolled", the
 *  note exactly as typed; a diagnosis with no note prints as it always did. */
export function finalDiagnosisForPrint(diagnoses: readonly string[], notes: readonly string[]): string[] {
  return diagnoses.map((dx) => {
    const note = noteFor(notes, dx).trim();
    return note ? `${dx} — ${note}` : dx;
  });
}

/**
 * Every note this patient's past visits wrote, newest visit first: for each
 * diagnosis, the note of the NEWEST visit that wrote one for it. A newer visit
 * that carried the diagnosis with no note does not hide an older note — the
 * doctor wrote nothing new, and what they wrote last is still the last word.
 */
export function latestNotesByDiagnosis(
  visits: readonly { createdAt: string; finalDiagnosisNotes?: string[] | null }[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const v of [...visits].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    for (const s of v.finalDiagnosisNotes ?? []) {
      const { diagnosis, note } = decodeFdn(s);
      const key = diagnosisKey(diagnosis);
      if (key && note.trim() && !out.has(key)) out.set(key, note);
    }
  }
  return out;
}
