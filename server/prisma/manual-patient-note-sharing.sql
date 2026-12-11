-- "Make my personal note available for all doctors for this patient"
-- (physician, 12/12/2026): one row per patient whose personal notes are shared.
--
-- ⚕️ ADDITIVE AND IDEMPOTENT. This database is SHARED with production, so
-- applying it through the tunnel migrates production too. One new table.
-- Apply BEFORE the release that reads it (the note route tolerates its
-- absence by showing nothing shared, but the checkbox cannot save).
--
--   npx prisma db execute --file prisma/manual-patient-note-sharing.sql --schema prisma/schema.prisma

CREATE TABLE IF NOT EXISTS "PatientNoteSharing" (
  "patientId"       TEXT NOT NULL,
  "enabledByUserId" TEXT NOT NULL,
  "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PatientNoteSharing_pkey" PRIMARY KEY ("patientId")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PatientNoteSharing_patientId_fkey') THEN
    ALTER TABLE "PatientNoteSharing"
      ADD CONSTRAINT "PatientNoteSharing_patientId_fkey"
      FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "PatientNoteSharing" OWNER TO exhort_user;
