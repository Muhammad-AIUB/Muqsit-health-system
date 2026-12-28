# Patient identity: sex, age, NID, family tree, photo

> **Read this before changing the code it covers.** Named in these rules: `lib/age.ts#ageFromDob`, `lib/sex.ts`, `src/lib/ocr.ts`, `patientForm.ts`, `PatientMobileLookup.tsx`, `normaliseSex`, `displayAge`, `gender`, `IdentityFields`, `loadPatient`, `onGender`, `Patient.sex`, `PatientHeader`, `setPtGender`.
>
> "At a glance" is an index written on 2026-11-15: one line per entry, to find the one you need. **The entry itself, under "The rules, in full", is what counts** — it was moved here word for word from `client/CLAUDE.md`; nothing was reworded. Where an entry says "above", "below", or names a section of a `CLAUDE.md`, that text is now in one of the files of `docs/rules/` ([index](README.md)).

## At a glance

- OCR (`src/lib/ocr.ts`) verifying the typed NID number at signup is assistive only; never let OCR overwrite what the user typed.
- The field is "Sex" on every screen (not "Gender"), stored in `Patient.sex`; every `<select>` offers the same four: `—` / Male / Female / Other.
- The OPD queue's `gender` column holds two spellings; always read it through `normaliseSex()` in `lib/sex.ts`, never `=== "F"` (a woman stored as "Female" showed as Male).
- Never default a missing sex (it selects reference ranges and dosing): `normaliseSex()` returns `""` for anything unrecognised and `sexLabel()` renders `—`.
- Patient creation asks Sex and DOB/age (optional, never guessed); DOB wins and the manual age is dropped; `PatientHeader` may only fill a BLANK Age/Sex (`fillable` captured on load) (+3 more)
- ⚕️ A title at the start of a NEW patient's name suggests Sex (`Mr` → Male; `Mrs`/`Miss`/`Ms` → Female; `sexFromTitle`, `useSexFromName`): never for an existing patient, never over a sex the doctor picked, taken back when the name stops being a title (`Mrinal`).
- How it works — Header and Patient Settings mirror sex live (`onGender` → `setPtInfo.sex`, select → `setPtGender`, `loadPatient` sets both); if they disagree, suspect a fabricated default, not the sync.
- Age comes from `lib/age.ts#ageFromDob` everywhere; never recompute it as `elapsedMs / (365.25 * day)` — age drives dosing.
- ⚕️ Every NID has an encrypted copy beside it, made and read inside the Prisma client (`server/src/prisma/nid-copies.ts`): never write one with raw SQL, never read `familyMembers` with raw SQL without `openFamily`, never replace or lose `NID_KEY`. The plain number is still stored; removing it needs the owner's separate yes and the list below.

---

# The rules, in full

## ⚕️ Clinical-accuracy rules specific to the client

_From `client/CLAUDE.md`._

- **OCR (`src/lib/ocr.ts`, tesseract.js)** verifies the typed NID number against the uploaded NID photo during signup. It is assistive only — never let OCR overwrite what the user typed.

## ⚠️ Patient sex: one word, one vocabulary, never a guess

_From `client/CLAUDE.md`._

The field is **"Sex"** on every screen (the header said "Gender" until 2026-07-27 — a different concept, and the second name is how the two screens drifted). It is `Patient.sex`, and every `<select>` offers the same four: `—` / Male / Female / Other.

**The OPD queue's `gender` column holds two spellings and always will:** `MuqsitContext` writes the full word from the editor (`gender: ptGender`), `PatientsView` used to write `"M"`/`"F"`. Read it through **`normaliseSex()` in `lib/sex.ts`**, never `=== "F"` — that test showed a woman stored as `"Female"` as **Male**, and opening her OPD row loaded that into the prescription editor.

**Never default a missing sex.** Five places used to: `patientForm.ts` pre-filled the form with `"Male"`, `PatientsView` listed and stored `M`, `OpdView` seeded the queue with `M` and pushed `"Male"` into the editor. Sex selects reference ranges (Hb, creatinine, eGFR) and sex-dependent dosing, so an unrecorded sex must stay unrecorded — `normaliseSex()` returns `""` for anything it does not recognise, and `sexLabel()` renders `—`.

**Sex and age are asked for where a patient is CREATED, and fillable where they are missing.** Both modals in `PatientMobileLookup.tsx` (new patient, and person-related-to) take them in the product owner's order — name, **Sex**, then **date of birth or age** (`IdentityFields`, 2026-08-15) — so a record no longer starts blank on the fields that decide dosing and reference ranges. All three stay **optional** there, because a guessed sex is worse than a missing one and an unknown age must not block opening the prescription. **Date of birth wins and the manual age is dropped from the payload:** `displayAge` prefers the DOB, so an age stored beside one is written and then never shown again — the box goes read-only and displays what the DOB computes to instead. The DOB box is a `DateField` on `YEAR_POLICY.past`, so `030398` is 1998, not 2098. In `PatientHeader`, Age and Sex are the one exception to the identity lock, and only to **fill a blank**: `fillable` is captured when the patient loads (not derived per render, or the box would re-lock mid-typing and a typo could never be corrected), and changing an already-recorded value still goes through Patient Settings — the same patient is seen by several practices. Age stays locked when a **DOB exists even if the box renders blank** (an unparseable or future DOB): `displayAge` prefers the DOB, so a manual age typed there would save and never appear. The header **persists these itself** (`useUpdatePatient`, 600 ms debounce) — nothing else writes them back, since `savePrescription` sends age/sex only when it is *creating* the patient — and a failed write is shown in red under the header rather than dropped.

**A title in the name suggests the Sex, only where a patient is created (physician, 09/12/2026).** Typing `Mr` as the first word of the name fills Sex with Male; `Mrs`, `Miss` or `Ms` fill Female — one click less (`sexFromTitle` in `lib/sex.ts`, driven by `useSexFromName`). It is a suggestion that gives way: (1) the title must be the WHOLE first word (`Mr`, `Mr.`, `Mr Karim`), so `Mrinal`, `Missy` and `Msd` match nothing; (2) once the doctor picks a sex by hand, the name never touches the box again; (3) a sex the hook filled is taken back to blank when the name stops being a title (typing `Mr` then `Mrinal` must not leave Male — a sex is never guessed); (4) it runs in both "Add new patient" / "Add person related to" modals, the number owner's "Their sex", and Patient Settings only while there is no `currentPatientId` — editing an existing patient's name never changes their recorded sex. Other titles (`Master`, `Mst`, `Md`) are NOT read: `Md` is a first name, not a title, and anything more is the physician's call. Tests: `sex.test.ts`, `PatientMobileLookup.test.tsx`.

Header and Patient Settings mirror each other live (`onGender` → `setPtInfo.sex`; the form's select → `setPtGender`; `loadPatient` sets both). If they ever disagree again, suspect a fabricated default, not the sync.

## ⚠️ Date parsing: `new Date("25/07/2026")` is Invalid Date

_From `client/CLAUDE.md`._

### Two-digit years: one helper, one policy per field

**Age comes from `lib/age.ts#ageFromDob`, everywhere.** Do not recompute it as `elapsedMs / (365.25 * day)`: leap days accumulate, so that form read 29 for someone born 27 Jul 1996 on their 30th birthday while the header said 30. Age drives dosing — one function.

## ⚕️ The encrypted copy of every NID (2026-12-29)

`Patient.nid` has `nidEnc` and `nidHash`; `User.nidNo` has `nidNoEnc`; an entry of `familyMembers` has its own `nidEnc`. AES-256-GCM, a new random value at each write; the hash is an HMAC of the number without spaces, hyphens or Bangla digits, so the WHOLE number finds the patient however it was typed.

**Until the plain number is removed, this protects nothing.** It is the first of two steps, taken so that every copy can be compared with its original before any original goes.

- **It is in the Prisma client (`withNidCopies`), not in the services.** A write that forgot the copy would leave an old number in it; a read that forgot it would show none once the plain column is empty. Not covered: `$queryRaw` (use `openFamily`) and a write nested inside another model's (there is none; do not add one).
- **The plain number wins while it is there.** Every release writes it, so it is never behind; an older release does not know the copy.
- **`NID_KEY` is its own key, not derived from `JWT_SECRET`,** which `rotate-jwt-secret.sh` replaces. No key, or a malformed one: the app works on the plain number, and an edited NID loses its copy rather than keep an old one. The log says so.
- **The live key is `~/.muqsit-nid-key` on the owner's PC and `NID_KEY` in the VPS's `server/.env`**, the same in both. Never in git, a log or a chat.
- The order on production: backup → `manual-nid-encrypted.sql` → `install-nid-key.sh` → the release → `encrypt-nids.js --write` → `encrypt-nids.js` (compares, exit 1 unless every copy is right). The script never writes an NID and does not move `updatedAt`, which orders the patient list. After a rollback to an older release, run it again.

**Before the plain numbers may be removed** (owner's separate yes, not done):

1. `encrypt-nids.js` reports 0 missing, 0 wrong, 0 without a number.
2. The release must stop writing the plain number. Today every save writes it, so an emptied column would fill again.
3. A number that cannot be opened must refuse the save. Today it reads as blank, and a blank form saved over it would lose it; the API must also refuse to start in production without the right key.
4. The search box must ask for the full number: part of one finds nothing in the hash. Today part of it still works, from the plain column.
5. The older backups hold the plain numbers; they are encrypted themselves.

Drafts: on 2026-12-29 no JSON or text column of the live database held an NID other than these (counted in a restored backup). The mirror between two devices carries it in memory only.

Tests: `nid-crypto.spec.ts`, `nid-copies.int-spec.ts`.
