// The encrypted copy of every NID: make the missing ones, and compare all of them
// with the originals (src/prisma/nid-copies.ts, docs/rules/patient-identity.md).
//
//   node scripts/encrypt-nids.js              # compare only, writes nothing
//   node scripts/encrypt-nids.js --write      # make or repair the copies, then compare
//   node scripts/encrypt-nids.js --make-key   # the live key, once: ~/.muqsit-nid-key
//   npm run production -- script scripts/encrypt-nids.js [--write]
//
// ⚕️ IT NEVER WRITES `nid`, `nidNo` OR A FAMILY ENTRY'S OWN FIELDS. Each UPDATE
// holds only if the NID is still the one that was read, so a number edited in the
// same moment is left to the app. Plain SQL, so `updatedAt` (the order of the
// patient list) does not move. It prints counts, never a number.
//
// Plain .js on purpose: a .ts outside src/ is a build trap (server/CLAUDE.md).
const { randomBytes } = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isLocalUrl } = require('./lib/db-target');
const readEnvFile = require('./lib/env-file');

const LIVE_KEY = path.join(os.homedir(), '.muqsit-nid-key');

function loadCrypto() {
  try {
    return require('../dist/prisma/nid-crypto');
  } catch {
    require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
    return require('../src/prisma/nid-crypto');
  }
}

function makeKey() {
  // `wx`: a key that exists is never replaced. Every copy made with it would be lost.
  fs.writeFileSync(LIVE_KEY, `${randomBytes(32).toString('base64')}\n`, { mode: 0o600, flag: 'wx' });
  console.log(`Made ${LIVE_KEY}`);
}

async function main() {
  const flags = process.argv.slice(2);
  const unknown = flags.filter((f) => !['--write', '--make-key'].includes(f));
  if (unknown.length) throw new Error(`Unknown: ${unknown.join(' ')}`);
  if (flags.includes('--make-key')) return makeKey();
  const write = flags.includes('--write');

  // Decided BEFORE @prisma/client is loaded: that reads server/.env into
  // process.env, and the local key must never seal a live number.
  const local = readEnvFile('.env');
  const url = process.env.DATABASE_URL ?? local.DATABASE_URL;
  const isLocal = isLocalUrl(url);
  const raw = isLocal ? (process.env.NID_KEY ?? local.NID_KEY) : fs.readFileSync(LIVE_KEY, 'utf8');
  const { nidKeys, sealNid, openNid, nidFingerprint } = loadCrypto();
  const keys = nidKeys(raw);
  if (!keys) throw new Error('No NID_KEY in server/.env');

  const { PrismaClient } = require('@prisma/client');
  const db = new PrismaClient({ datasources: { db: { url } } });
  const text = (v) => (typeof v === 'string' && v !== '' ? v : null);
  const good = (nid, enc) => text(enc) !== null && openNid(keys, enc) === nid;
  const count = { nids: 0, made: 0, right: 0, wrong: 0, stray: 0 };

  // Without `--write` only the counting half runs.
  async function pass(writing) {
    Object.assign(count, { nids: 0, right: 0, wrong: 0, stray: 0 });
    const tally = (nid, ok, enc) => {
      if (nid === null) {
        if (text(enc) !== null) count.stray++;
        return;
      }
      count.nids++;
      if (ok) count.right++;
      else count.wrong++;
    };

    for (const p of await db.$queryRaw`SELECT "id", "nid", "nidEnc", "nidHash" FROM "Patient" WHERE "nid" <> '' OR "nidEnc" IS NOT NULL`) {
      const nid = text(p.nid);
      const ok = nid !== null && good(nid, p.nidEnc) && p.nidHash === nidFingerprint(keys, nid);
      if (writing && nid !== null && !ok) {
        count.made += await db.$executeRaw`
          UPDATE "Patient" SET "nidEnc" = ${sealNid(keys, nid)}, "nidHash" = ${nidFingerprint(keys, nid)}
          WHERE "id" = ${p.id} AND "nid" = ${nid}`;
      }
      tally(nid, ok, p.nidEnc);
    }

    for (const u of await db.$queryRaw`SELECT "id", "nidNo", "nidNoEnc" FROM "User" WHERE "nidNo" <> '' OR "nidNoEnc" IS NOT NULL`) {
      const nid = text(u.nidNo);
      const ok = nid !== null && good(nid, u.nidNoEnc);
      if (writing && nid !== null && !ok) {
        count.made += await db.$executeRaw`
          UPDATE "User" SET "nidNoEnc" = ${sealNid(keys, nid)} WHERE "id" = ${u.id} AND "nidNo" = ${nid}`;
      }
      tally(nid, ok, u.nidNoEnc);
    }

    const trees = await db.$queryRaw`
      SELECT "id", "familyMembers"::text AS tree FROM "Patient"
      WHERE jsonb_typeof("familyMembers") = 'array' AND "familyMembers"::text LIKE '%"nid%'`;
    for (const { id, tree } of trees) {
      let bad = 0;
      const next = JSON.parse(tree).map((m) => {
        if (typeof m !== 'object' || m === null) return m;
        const nid = text(m.nid);
        const ok = nid !== null && good(nid, m.nidEnc);
        tally(nid, ok, m.nidEnc);
        if (nid === null || ok) return m;
        bad++;
        return { ...m, nidEnc: sealNid(keys, nid) };
      });
      if (writing && bad) {
        const done = await db.$executeRaw`
          UPDATE "Patient" SET "familyMembers" = ${JSON.stringify(next)}::jsonb
          WHERE "id" = ${id} AND "familyMembers" = ${tree}::jsonb
            -- nothing but the copies may differ, by the database's own comparison
            AND (SELECT jsonb_agg(CASE jsonb_typeof(e) WHEN 'object' THEN e - 'nidEnc' ELSE e END ORDER BY i)
                 FROM jsonb_array_elements(${JSON.stringify(next)}::jsonb) WITH ORDINALITY x(e, i))
              = (SELECT jsonb_agg(CASE jsonb_typeof(e) WHEN 'object' THEN e - 'nidEnc' ELSE e END ORDER BY i)
                 FROM jsonb_array_elements("familyMembers") WITH ORDINALITY y(e, i))`;
        count.made += done ? bad : 0;
      }
    }
  }

  try {
    if (write) await pass(true);
    await pass(false);
  } finally {
    await db.$disconnect();
  }
  if (write) console.log(`copies made    : ${count.made}`);
  console.log(`NIDs           : ${count.nids}`);
  console.log(`copy is right  : ${count.right}`);
  console.log(`missing/wrong  : ${count.wrong}`);
  console.log(`copy, no NID   : ${count.stray}`);
  if (count.wrong || count.stray) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
