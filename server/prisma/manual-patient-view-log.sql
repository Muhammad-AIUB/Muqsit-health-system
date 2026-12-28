-- PatientViewLog: who opened a patient's record, and when (28/12/2026).
--
-- ⚕️ ADDITIVE AND IDEMPOTENT: one new table, nothing existing is touched.
-- Apply it BEFORE the release that writes it. Without it the app works as before
-- (server/src/patients/patient-views.service.ts logs the failure), but nothing is
-- recorded and the Access log tab cannot be read.
--
--   local:      npx prisma db execute --file prisma/manual-patient-view-log.sql --schema prisma/schema.prisma
--   production: npm run production -- sql prisma/manual-patient-view-log.sql

CREATE TABLE IF NOT EXISTS "PatientViewLog" (
  "id"        TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "doctorId"  TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "actorName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PatientViewLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "PatientViewLog_patientId_createdAt_idx"
  ON "PatientViewLog" ("patientId", "createdAt");

-- A table created as the postgres superuser is unreadable by the app without this
-- (42501 permission denied). The local database has no such role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'exhort_user') THEN
    ALTER TABLE "PatientViewLog" OWNER TO exhort_user;
  END IF;
END $$;
