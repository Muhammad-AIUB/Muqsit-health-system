# Database, manual SQL and Prisma

> **Read this before changing the code it covers.** Named in these rules: `server/src/prisma/row-lock.ts`, `server/prisma/manual-<name>.sql`, `schema.prisma`, `ipd.service.ts#lockAdmission`, `manual-ipd-bed-unique.sql`, `manual-opd-token-unique.sql`, `medicines.service.ts`, `$queryRaw`, `ROW_LOCK_TX`, `ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD`, `drugHistory`, `hidden`, `incompleteRx`.
>
> "At a glance" is an index written on 2026-11-15: one line per entry, to find the one you need. **The entry itself, under "The rules, in full", is what counts** — it was moved here word for word from the root `CLAUDE.md` and `server/CLAUDE.md`; nothing was reworded. Where an entry says "above", "below", or names a section of a `CLAUDE.md`, that text is now in one of the files of `docs/rules/` ([index](README.md)).

## At a glance

- Development has its own local database (`127.0.0.1:5546`, `npm run dev:db`); `localhost:5432` is the tunnel to the LIVE one, and `server/.env` never names it.
- The live database is reached from this PC only by `npm run production -- …`, which shows its target and waits for a typed confirmation.
- Prisma Migrate is never run (`migrate dev` offers to reset the database). Edit `schema.prisma`, write an idempotent additive `server/prisma/manual-<name>.sql`, apply it LOCALLY with `db execute`, regenerate, then to production before the release that reads it.
- `prisma generate` is never run with the API up: kill the :4000 process first — Windows locks the query-engine DLL (EPERM).
- A `manual-*.sql` file is never assumed applied: check the DB (`manual-opd-token-unique.sql` / `manual-ipd-bed-unique.sql` may still be unapplied).
- A table created as `postgres` is never left with that owner: run `ALTER TABLE "X" OWNER TO exhort_user;` — otherwise the app gets `42501 permission denied`.
- `medicines` is never put in `schema.prisma`: it is a raw table queried with parameterised `$queryRaw`.
- Clinical documents are never hard-deleted, and learned suggestions get no DELETE route: use soft removal (`removedAt`) / `hidden`.
- A transaction that takes a row lock is never left on Prisma's default 5 s limit: it takes `ROW_LOCK_TX` (`server/src/prisma/row-lock.ts`); a test that fails only under load is reproduced UNDER LOAD and read.
- Read-modify-write of a JSON column takes a `FOR UPDATE` row lock, and any such interactive transaction gets `ROW_LOCK_TX`, never Prisma's default; give it the same lock-holding test.
- Regenerate Prisma only with the dev server stopped; loose casts for a not-yet-generated column are acceptable short-term — regenerate ASAP.
- Medical-history JSON columns are append/merge on the client, whole-value writes on the server; never "fix up" their contents server-side without an explicit migration script.
- How it works — Seed with `npm run seed` (needs `ADMIN_SEED_EMAIL`/`ADMIN_SEED_PASSWORD`).
- A `NOT:` over a filter on a nullable column never stands in for "everything else": `NOT (doctorId = x)` is NULL, not true, for a NULL `doctorId`, and the row drops out silently — ask the positive `where` and subtract its ids (`patient-access.service.ts#search`).
- `medicines` is a raw Postgres table NOT in `schema.prisma`, queried with `$queryRaw`; no Prisma model, never let a destructive schema push touch it, keep queries parameterized.

---

# The rules, in full

## Two databases: local for development, live on the VPS (2026-12-23)

Until 2026-12-23 `server/.env` pointed at production through the SSH tunnel: every save, seed and script run while developing landed in real records (274 images with a localhost address did, `uploads.md`). The owner asked for the two to be separated. Entries below, and in other files, that say "shared database" or "the dev database is production" were written before that; their rules stand, because the tunnel still reaches production from this PC.

| | Local | Live |
|---|---|---|
| Where | Docker container `muqsit-devdb`, `127.0.0.1:5546/muqsit_dev`, volume `muqsit_dev_pgdata` | the VPS; `localhost:5432` on this PC while the tunnel is up |
| Address kept in | `server/.env` | `server/.env.production-tunnel.local` (gitignored; no app loads it) |
| Data | made up; never copied from production | real patients |
| Reached by | the API, `db execute`, `npm run seed`, the scripts | `npm run production -- …`; `scripts/schema-drift.js` (reads the schema only) |

**`npm run dev:db`** (from `server/`) starts the container, adds what `schema.prisma` has and the database lacks, and makes one doctor and one admin account (their password is in `scripts/dev-db.js`). It never deletes: it applies only statements that add, and prints the others. It does not use `db push`, which would want to drop `medicines` (not in the schema) on the second run; it reads `prisma migrate diff`, which only prints. Its address is fixed in the code, so it cannot be pointed elsewhere.

**A migration, in order:**

1. Edit `schema.prisma`; write the idempotent, additive `prisma/manual-<name>.sql`.
2. Local first: `npx prisma db execute --file prisma/manual-<name>.sql --schema prisma/schema.prisma`. Do this before `npm run dev:db`, which would add the same columns from the schema and hide a mistake in the SQL.
3. Stop the API, `npx prisma generate`, start it, test.
4. With the owner's yes and the tunnel up, BEFORE the release that reads it: `npm run production -- sql prisma/manual-<name>.sql`. It prints the SQL and the target and waits for `<database>:<file>` to be typed (or given as `--confirm=`).

The same command runs the scripts that repair live data: `npm run production -- script scripts/rebuild-rx-habits.js --dry-run`. Run plainly, those scripts and `npm run seed` now work on the local database. `backfill-image-thumbs.js` still runs on the VPS, where the files are.

**The guard.** `npm run start:dev`, `start:watch` and `start:debug` run `scripts/dev-guard.js` first. It refuses to start unless both URLs name the local dev database or a test database; "it is on localhost" proves nothing, so host, port and name must all match. To run the development API on the live database on purpose, set the two URLs and `ALLOW_PRODUCTION_DB=i-know-this-is-production` in that one shell (in `.env` it is ignored), with `ALLOW_LOCALHOST_UPLOAD_URLS=false`.

- It is not in `main.ts`. On the VPS the database is very probably on `localhost:5432` too, `NODE_ENV` there is not recorded in the repository, and a guard that guessed wrong would stop production. The live API starts with `node dist/main`, which never runs it, and a process under pm2 (`pm_id` is set) is let through in any case.
- So `npm start` and `node dist/main` on this PC are NOT guarded. They read `server/.env`, which is local.

**Backup (2026-12-28).** `npm run production -- script scripts/backup-db.js` takes one encrypted copy of the live database, read-only, into `/backups` at the root of this checkout (the owner's choice, 2026-12-29; gitignored, because the repository is public, and the script refuses a folder git does not ignore); `node scripts/verify-backup.js <file>` restores it into a throwaway in-memory Postgres and compares every table's rows. A backup that has not been through the second command is not called a backup.

- pg_dump is of the server's own major version: 17's, reading 16.16, made a dump that could not be restored.
- The key is `~/.muqsit-backup-key`. Without it no backup opens, so a copy of it is kept off this PC, and never beside a backup.
- The files under `/uploads` on the VPS (patients' images, prescriptions, DICOM) are NOT in it: `bash server/scripts/backup-uploads.sh <user>@<vps>` copies them, encrypted with the same key, and checks every file's SHA-256 against the VPS. It only reads there; the owner runs it, with their own login.
- By hand only: nothing runs either on a schedule.
- `git clean -x` deletes ignored files, so it would delete the backups: never run it here, and keep a second copy off this PC.

**Known limits.** The local database is built from `schema.prisma`, like the test databases: what only a `manual-*.sql` makes (two partial unique indexes, the wallet's balance check) is there only once that file is run locally. `medicines` holds six made-up rows, not the catalogue. The mail and SMS keys in `server/.env` are real: a local sign-up code or patient SMS is really sent.

## Patterns We Do Not Use

_From the root `CLAUDE.md`._

- We do not run Prisma Migrate (`prisma migrate …`), and there is no `prisma:migrate` script to run by habit any more (removed 2026-10-16): against this database `migrate dev` finds a schema with no migration history and offers to reset it. Edit `schema.prisma`, write an idempotent `server/prisma/manual-<name>.sql` (`IF NOT EXISTS`), apply with `db execute`, regenerate — the DB is shared with production, so only additive changes.
- We do not run `prisma generate` with the API up. Kill the :4000 process first — Windows locks the query-engine DLL (EPERM).

- We do not assume a `manual-*.sql` file was applied. Check the DB — `manual-opd-token-unique.sql` / `manual-ipd-bed-unique.sql` may still be unapplied.
- We do not leave a table created as `postgres` with that owner. Run `ALTER TABLE "X" OWNER TO exhort_user;` — otherwise the app gets `42501 permission denied`.

- We do not put `medicines` in `schema.prisma`. It is a raw table queried with parameterised `$queryRaw`.

- We do not hard-delete clinical documents or add DELETE routes for learned suggestions. Use soft removal (`removedAt`) / `hidden`.

- We do not leave a transaction that takes a row lock on Prisma's default time limit. It ends an interactive transaction at 5 s and counts the time spent WAITING for the lock, so the lock that keeps every order-sheet page made the writes at the back of a queue fail with a 500 on a busy server — the page was not filed. It surfaced as an integration test that failed "only under load"; run under load on purpose (12 runs, 8 cores busy) it failed 2 in 12 with the exact error, and a test that holds the lock for 6 s failed every time. Such transactions take `ROW_LOCK_TX` (`server/src/prisma/row-lock.ts`, `server/CLAUDE.md`). A test that fails only under load is reproduced UNDER LOAD and read, not run again until it passes.

## ⚠️ Rule 2 — the patient access model (do not widen casually)

_From `server/CLAUDE.md`._

**Read-modify-write of a JSON column takes a row lock.** `ipd.service.ts#lockAdmission` (`SELECT … FOR UPDATE`) before re-reading `clinical`, like the family-tree link. A plain SELECT at READ COMMITTED let two overlapping writes each read the same order sheets and the later one erase the earlier page. **⚕️ And such a transaction is given `ROW_LOCK_TX` (`src/prisma/row-lock.ts`: 30 s, 10 s for a connection), never Prisma's default.** The default fails an interactive transaction that has run past 5 s, counting the WAIT for the lock (it is refused once the lock is granted): a few writes arriving together on a busy server answered 500 ("Transaction already closed") at the back of the queue, and the page or family member was not filed (18/10/2026 — found from `ipd-analogue.int-spec.ts` failing 2 runs in 12 with the CPU loaded). Pinned deterministically by holding the lock for 6 s in `ipd-analogue.int-spec.ts` (upload, PATCH, status) and `row-lock-wait.int-spec.ts` (family link). Any interactive transaction that WRITES a row a `FOR UPDATE` may hold gets the same options and the same test (the status change was missed at first: its UPDATE waited on the lock too — review). Not covered: a query waiting for a lock that never comes free is not ended by Prisma; `lock_timeout` is not set. `scripts/backfill-image-thumbs.js` still uses the defaults.

## Prisma specifics

_From `server/CLAUDE.md`._

- Regenerating on Windows requires the dev server stopped (root CLAUDE.md). If a freshly added column isn't in the generated client yet, the codebase uses loose casts (`const extra = rest as Record<string, unknown>`) — acceptable short-term, regenerate ASAP.
- JSON columns carrying medical history (`investigationSummary`, `onExaminationSummary`, `drugHistory`, `incompleteRx`, `familyMembers`, IPD `clinical`) are **append/merge on the client, whole-value writes on the server**. Never "fix up" their contents server-side without an explicit migration script.

- Seed: `npm run seed` (needs `ADMIN_SEED_EMAIL`/`ADMIN_SEED_PASSWORD`).
- **A `NOT:` over a nullable column drops the NULL rows (22/11/2026).** SQL's `NOT (NULL)` is NULL, which a `WHERE` treats as false. The search for another practice's patients was first written `NOT: patientReachWhere(doctorId)`: for a patient with no owner (`doctorId` NULL — their doctor's account was deleted) `"doctorId" = x` is NULL, so the whole `NOT (…)` was NULL and the very patient the list exists to let a practice claim never appeared (no leak — it failed closed; found by `patient-access.int-spec.ts` the first time it was run). It now asks the positive `patientReachWhere` for the ids already reached and uses `id: { notIn }`. Any new "not this" over a column that may be NULL does the same, or says `OR: [{ col: null }, { col: { not: x } }]` by hand.

## Gotchas

_From `server/CLAUDE.md`._

- **The medicine database is a raw Postgres table `medicines` that is NOT in `schema.prisma`** — `medicines.service.ts` queries it with `$queryRaw` (bound params, brand-before-generic ranking). Don't look for a Prisma model, don't let a destructive schema push touch it, and keep any new query parameterized.
