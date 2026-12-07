-- Prescription."finalDiagnosisNotes" — the doctor's "Additional information"
-- written beside a Final diagnosis (physician, 07/12/2026): `DM` — `Uncontrolled`.
--
-- One "diagnosis<U+0001>note" string per diagnosis that carries a note, the same
-- shape as "previousComplaints". It is a list of its own on purpose: "finalDiagnosis"
-- is read by statistics, the special advice and the prescribing alerts, which all
-- match on its exact text, so a note is never written into it.
--
-- Additive and idempotent. Existing rows get an empty array; nothing is moved or
-- rewritten. Apply BEFORE the release that reads it: every read of a Prescription
-- asks for this column, so without it the API answers P2022.
--
-- Run with:
--   npx prisma db execute --schema prisma/schema.prisma --file prisma/manual-final-diagnosis-notes.sql
--
-- The column is added by the table's owner, so no ALTER ... OWNER is needed; if it is
-- ever run as "postgres" on a new table, that is a separate step (db-and-prisma.md).

ALTER TABLE "Prescription" ADD COLUMN IF NOT EXISTS "finalDiagnosisNotes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
