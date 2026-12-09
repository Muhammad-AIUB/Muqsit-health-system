// Patient sex — one term, one vocabulary, and never a guess.
//
// "Sex" is the term throughout: it is the biological attribute that drives
// reference ranges (Hb, creatinine, eGFR) and weight/sex-dependent dosing, it is
// what `Patient.sex` stores, and it is what the Patient Settings form and the
// IPD header already said. The prescription header used to say "Gender" for the
// same field, which is a different concept and invited exactly the kind of
// divergence this module exists to stop.
//
// The stored value is not consistent, and cannot be rewritten without touching
// live records, so this reads BOTH spellings that exist in the wild:
//   • full words  — MuqsitContext writes `gender: ptGender` ("Male"/"Female"/"Other")
//                   onto the OPD queue row
//   • single letters — PatientsView writes `gender: "M"/"F"` onto the same column
// Readers that only tested `=== "F"` therefore showed a woman recorded as
// "Female" as **Male**, and the OPD row loaded that back into the editor.

export type Sex = "Male" | "Female" | "Other";

// Anything unrecognised — null, "", an old code we have never seen — returns "".
// It must never fall back to a sex: an unrecorded sex is a fact about the record,
// and inventing one puts a wrong reference range on a real patient.
export function normaliseSex(raw: string | null | undefined): Sex | "" {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return "";
  if (s === "m" || s === "male") return "Male";
  if (s === "f" || s === "female") return "Female";
  if (s === "o" || s === "other") return "Other";
  return "";
}

/**
 * The sex a courtesy title at the START of a name states (physician's request,
 * 2026-12-09, to save a click where a patient is created): `Mr` is Male,
 * `Mrs` / `Miss` / `Ms` are Female. The title must be the whole first word —
 * `Mr`, `Mr.`, `Mr Karim` — so `Mrinal`, `Missy` and `Msd` match nothing.
 * Anything else returns "": a sex is never guessed from a name.
 */
export function sexFromTitle(name: string | null | undefined): Sex | "" {
  const m = /^\s*(mr|mrs|miss|ms)(?![a-z])/i.exec(name ?? "");
  if (!m) return "";
  return m[1].toLowerCase() === "mr" ? "Male" : "Female";
}

/**
 * The picture standing in for a patient's photo until one is uploaded
 * (physician's request, 2026-10-15): a man's for Male, a woman's for Female,
 * and the plain person for Other or a sex not recorded — never a guess.
 */
export function photoPlaceholder(raw: string | null | undefined): "male" | "female" | "user" {
  const s = normaliseSex(raw);
  return s === "Male" ? "male" : s === "Female" ? "female" : "user";
}

// For display where a blank would read as a layout bug rather than "not recorded".
export function sexLabel(raw: string | null | undefined, fallback = "—"): string {
  return normaliseSex(raw) || fallback;
}
