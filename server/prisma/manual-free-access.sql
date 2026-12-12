-- Admin "Free" mark on a doctor's account (physician, 12/12/2026): the doctor
-- uses whichever tier the admin keeps them in without paying the monthly
-- subscription.
--
-- ⚕️ ADDITIVE AND IDEMPOTENT: nothing is deleted or rewritten, every existing
-- account starts as not free. This database is SHARED with production (root
-- CLAUDE.md). Apply it BEFORE the release that reads it is deployed: every read
-- of a User asks for the column, and without it the whole API answers P2022.
--
--   npx prisma db execute --file prisma/manual-free-access.sql --schema prisma/schema.prisma

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "freeAccess" BOOLEAN NOT NULL DEFAULT false;
