-- "My Personal Note" as dated entries, and sharing per user (physician's sheet,
-- 30/12/2026).
--
-- ⚕️ ADDITIVE AND IDEMPOTENT. Two new tables; nothing that exists is changed.
-- `PatientNoteSharing` (one flag per patient) is left in place for the release
-- running until this one, and NOTHING IS COPIED from it: one user's tick used to
-- open everybody's notes, so each user ticks again for their own.
--
-- Apply BEFORE the release that reads it: without these tables a note cannot be
-- read or written.
--
--   local:      npx prisma db execute --file prisma/manual-patient-note-entries.sql --schema prisma/schema.prisma
--   production: npm run production -- sql prisma/manual-patient-note-entries.sql

CREATE TABLE IF NOT EXISTS "PatientNoteEntry" (
  "id"        TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "html"      TEXT NOT NULL,
  "anonymous" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PatientNoteEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "PatientNoteShare" (
  "patientId" TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PatientNoteShare_pkey" PRIMARY KEY ("patientId", "userId")
);

CREATE INDEX IF NOT EXISTS "PatientNoteEntry_patientId_userId_idx"
  ON "PatientNoteEntry" ("patientId", "userId");

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['PatientNoteEntry', 'PatientNoteShare'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_userId_fkey') THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE', t, t || '_userId_fkey');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_patientId_fkey') THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE', t, t || '_patientId_fkey');
    END IF;
  END LOOP;
END $$;

-- A table made as `postgres` is unreadable by the app without this (42501). The
-- local database has no such role, so it is asked for only where there is one.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'exhort_user') THEN
    ALTER TABLE "PatientNoteEntry" OWNER TO exhort_user;
    ALTER TABLE "PatientNoteShare" OWNER TO exhort_user;
  END IF;
END $$;
