-- Online payment (owner, sheet of 11/12/2026 and answers of 23/12/2026): the
-- doctor's monthly fee and the day the subscription ends, the payments made
-- through the gateway, and the old SMS balances doubled (1 SMS was 1 taka and is
-- now 0.50 taka).
--
-- ⚕️ ADDITIVE AND IDEMPOTENT: nothing is deleted; run it twice and nothing
-- changes the second time. Every existing account starts with no fee and no end
-- day, and an account with no end day is never warned and never turned off.
-- Apply it BEFORE the release that reads it is deployed: every read of a User
-- asks for the two columns, and without them the whole API answers P2022.
--
--   npx prisma db execute --file prisma/manual-online-payment.sql --schema prisma/schema.prisma

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "monthlyFee" INTEGER;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "subscriptionEndsAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "Payment" (
  "id"            TEXT         NOT NULL,
  "doctorId"      TEXT         NOT NULL,
  "kind"          TEXT         NOT NULL,
  "months"        INTEGER,
  "monthlyFee"    INTEGER,
  "sms"           INTEGER,
  "amount"        INTEGER      NOT NULL,
  "status"        TEXT         NOT NULL DEFAULT 'pending',
  "gateway"       TEXT         NOT NULL,
  "merchantTxnId" TEXT         NOT NULL,
  "gatewayTxnId"  TEXT,
  "gatewayRaw"    JSONB,
  "failReason"    TEXT,
  "endsAtBefore"  TIMESTAMP(3),
  "endsAtAfter"   TIMESTAMP(3),
  "createdById"   TEXT         NOT NULL,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "paidAt"        TIMESTAMP(3),
  CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Payment_merchantTxnId_key" ON "Payment"("merchantTxnId");
CREATE INDEX IF NOT EXISTS "Payment_doctorId_createdAt_idx" ON "Payment"("doctorId", "createdAt");
CREATE INDEX IF NOT EXISTS "Payment_status_createdAt_idx" ON "Payment"("status", "createdAt");

-- ⚕️ The old balances, doubled ONCE (owner, 23/12/2026: "দ্বিগুণ হবে"). Each
-- wallet gets a ledger line for what was added, so the ledger still adds up to
-- the balance.
--
-- Two marks keep it to once. The ledger line's `ref` marks the wallet. The
-- comment on the Payment table marks the whole run: without it, running this
-- file again later would double a wallet that was empty (or did not exist) the
-- first time and has since bought SMS at the new price.
-- begin:double-balances
DO $$ BEGIN
  LOCK TABLE "SmsWallet" IN SHARE ROW EXCLUSIVE MODE;
  IF obj_description('"Payment"'::regclass, 'pg_class') IS DISTINCT FROM 'rate-2026-12-23' THEN
    WITH added AS (
      INSERT INTO "SmsLedger" ("id", "doctorId", "delta", "reason", "ref", "note", "createdAt")
      SELECT md5(random()::text || clock_timestamp()::text || w."doctorId"), w."doctorId", w."balance", 'adjust', 'rate-2026-12-23',
             'Balance doubled: 1 SMS is now 0.50 taka', NOW() AT TIME ZONE 'UTC'
      FROM "SmsWallet" w
      WHERE w."balance" > 0
        AND NOT EXISTS (
          SELECT 1 FROM "SmsLedger" l
          WHERE l."doctorId" = w."doctorId" AND l."ref" = 'rate-2026-12-23'
        )
      RETURNING "doctorId", "delta"
    )
    UPDATE "SmsWallet" w
    SET "balance" = w."balance" + added."delta", "updatedAt" = NOW() AT TIME ZONE 'UTC'
    FROM added
    WHERE w."doctorId" = added."doctorId";
    COMMENT ON TABLE "Payment" IS 'rate-2026-12-23';
  END IF;
END $$;
-- end:double-balances

-- Created as `postgres`, a table the app cannot read (42501) — hand it over.
ALTER TABLE "Payment" OWNER TO exhort_user;
