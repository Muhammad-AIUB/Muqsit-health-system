-- An encrypted copy of every NID, beside the NID itself (29/12/2026).
--
-- ⚕️ ADDITIVE AND IDEMPOTENT: three empty columns and one index. No row is
-- changed and no NID is touched. Apply it BEFORE the release that reads it
-- (every read of a Patient or a User asks for all columns: P2022 without it).
-- The copies are then made by scripts/encrypt-nids.js.
--
--   local:      npx prisma db execute --file prisma/manual-nid-encrypted.sql --schema prisma/schema.prisma
--   production: npm run production -- sql prisma/manual-nid-encrypted.sql

ALTER TABLE "Patient" ADD COLUMN IF NOT EXISTS "nidEnc"   TEXT;
ALTER TABLE "Patient" ADD COLUMN IF NOT EXISTS "nidHash"  TEXT;
ALTER TABLE "User"    ADD COLUMN IF NOT EXISTS "nidNoEnc" TEXT;

CREATE INDEX IF NOT EXISTS "Patient_doctorId_nidHash_idx"
  ON "Patient" ("doctorId", "nidHash");
