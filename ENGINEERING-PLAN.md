# Muqsit Health System — Engineering Quality Plan

Status: **PLAN ONLY — nothing in this file has been implemented.**
Written 2026-11-25 against `dev` @ `a1cb223`.
Audience: the AI session (or engineer) that will implement it, one work package at a time.

Goal: make the codebase maintainable, scalable and principled **without changing what a doctor sees, enters, saves or prints**. Every package below is a behaviour-preserving refactor or an additive guardrail unless it is explicitly marked `BEHAVIOUR CHANGE`.

This plan does not replace [`docs/ROADMAP.md`](docs/ROADMAP.md). The roadmap sequences product and safety work; this plan covers structure and engineering quality. Where the two overlap, the roadmap id is given and the roadmap wins on priority.

---

## 0. How to use this plan (read before doing anything)

### 0.1 Rules for the implementing session

1. **Read first, every session:** root `CLAUDE.md`, the `CLAUDE.md` of the app you touch, and the `docs/rules/<topic>.md` named in the package. Those files record decisions paid for by incidents. If this plan and a rules file disagree, **the rules file wins** — stop and tell the owner.
2. **Model:** `docs/rules/ai-tooling.md` forbids the Fable model for this app. Run the implementing session on Opus or Sonnet, and give every subagent an explicit `model` (`opus` or `sonnet`).
3. **One work package = one commit** (conventional message, e.g. `refactor(server): …`). Never mix two packages. Never mix a move with an edit: a commit that moves code changes no logic, and says so.
4. **Work on `dev` only.** Do not push to `main` (that is the deploy) unless the owner says so. Check `git config user.email` before committing (`CLAUDE.md`, Git identity).
5. **Re-verify before you edit.** Line numbers and counts in this plan were true at `a1cb223` and will drift. Before each package, run the "Check" commands listed in it. If a fact no longer holds, trust the code, not this plan, and note the difference in your report.
6. **Never invent clinical content.** No formula, range, unit, dose, cutoff, alert text or Bangla wording is written, "tidied" or reformatted by this plan. A refactor that touches a file holding such content moves it byte-for-byte.
7. **The dev database is production.** No `prisma migrate`, no `prisma db push` outside `server/test/support/setup-db.js`, no test pointed at `.env`'s `DATABASE_URL`, no `prisma generate` while the API on :4000 is up.
8. **Never break code in the watched checkout.** To prove a test can fail, break a *copy* of the sources (`docs/rules/testing-and-verification.md`). Where a change has two halves (a component stops doing what the store starts doing), assemble both in a copy and bring them in together.
9. **`.github/workflows/*` is never edited without showing the owner the diff and getting a yes.** Packages that need a workflow change are marked `OWNER: workflow diff`.
10. **Stop conditions.** Stop and report instead of improvising when: a test that was green goes red and the cause is not your move; the print snapshot changes; the visit fingerprint changes; a contract test fails; `P1001` appears (tunnel down); or a package needs a decision marked `OWNER`.
11. **Shell caveats found during the audit:**
    - `server/src/doctor-phrases/doctor-phrases.service.ts` contains a literal NUL byte (line 13), so a plain `grep -r` silently skips it. Use `/usr/bin/grep -a`.
    - Under `zsh`, `grep --include=*.ts` fails with "no matches found". Run multi-file greps through `/bin/bash -c '…'`.

### 0.2 The gate — run after every package

A package is not done until all of these are green (skip only what the package says cannot be affected, and say what you skipped):

```bash
cd server && npx tsc --noEmit -p tsconfig.json
cd server && npm test
docker compose -f docker-compose.test.yml up -d
cd server && npm run test:db && npm run test:int
cd client && npx tsc --noEmit
cd client && npm test
cd admin && npx tsc --noEmit
```

Additional gates by area:

| You touched | Also run |
|---|---|
| anything under `server/` | `cd server && rm -rf dist && npm run build && ls dist/main.js` |
| `client/src/lib/api*` | `cd server && npm run test:int` (it reads the client API file) |
| `client/src/lib/prescriptionDoc.ts` | the 5 `prescriptionDoc.*.test.ts` files **and** open print preview in the running app |
| `client/src/context/MuqsitContext.tsx` | all 4 `MuqsitContext*.test.tsx` files, unchanged |
| a UI flow | exercise it at :3000 / :4000; `cd e2e && npx playwright test` for journeys it covers |
| `next.config.mjs`, dependencies | a production build in its own folder: `cd client && NEXT_DIST_DIR=.next-check npx next build` |
| a route | `docs/API.md` in the same commit (`contract-routes.int-spec.ts` enforces it) |

Report honestly what was not verified (`CLAUDE.md`, Prime Directive 6).

### 0.3 Package format

Each package has: **Why**, **Check** (commands that confirm the starting facts), **Do**, **Done when**, and flags:

- `SAFE` — no runtime behaviour changes.
- `BEHAVIOUR CHANGE` — a user or an API caller can observe a difference; needs a test for the new behaviour and a line in the docs.
- `OWNER` — needs the owner's decision or action first (a product choice, production SQL, a workflow diff, a server setting).

---

## 1. Verified baseline (2026-11-25, `a1cb223`)

Every row was produced by a command during the audit. Rows marked † were re-checked by a second pass.

### 1.1 Size

| Fact | Value |
|---|---|
| `server/src` | 203 ts files, 19,506 lines (161 non-spec files, 13,511 lines) |
| `client/src` | 551 ts/tsx files, 88,496 lines |
| `admin` | 2,063 lines; pages in `admin/app/`, lib in `admin/src/lib/` (3 files) |
| Server | 32 feature modules, 30 controller files, 145 route decorators |
| Prisma schema † | 38 models, 0 enums, 22 `Json` columns |
| Manual SQL † | 41 `server/prisma/manual-*.sql` files; **no ledger records which are applied** |
| Tests | 42 server unit specs, 30 integration specs, 224 client test files (11 property-test files), 26 e2e specs, 0 admin tests |
| Open defect markers | 17 `it.fails` in client, tagged `DEFECT-…`; 0 in server |

### 1.2 What is already good — preserve it

Do not "improve" these away. They are the strongest parts of the codebase.

- **Contract tests.** `server/test/contract-dto.int-spec.ts` (client payloads vs DTO whitelist, via the TypeScript compiler) and `contract-routes.int-spec.ts` (routes vs `docs/API.md`, plus the pinned list of routes without `JwtAuthGuard`).
- **Patient reach in one place:** `server/src/patients/reach.ts#patientReachWhere`. No other hand-written reach clause exists.
- **Server typing discipline:** 0 real `any`, 0 `as any`, 0 `@ts-ignore`, 0 `console.*`, 0 raw `process.env` in `server/src`. Controllers never call Prisma.
- **Client typing discipline:** `strict: true`, 0 real `any`, 0 `@ts-ignore`, 1 non-null `!`.
- **Concurrency discipline:** `ROW_LOCK_TX`, `SELECT … FOR UPDATE` on JSON read-modify-write, advisory locks, server-side append routes. All raw SQL is parameterised.
- **Test isolation:** `server/test/support/env.ts`, `test-db.ts` (port + name + marker table), the e2e request guard.
- **The deploy gate:** `deploy` `needs: test`, deploys exactly the tested SHA, `verify` job after restart, actions pinned to SHAs.
- **Pure, tested clinical logic** in `client/src/lib` with a 90 % line floor in `vitest.config.ts`.
- **Deliberate designs** in `docs/rules/editor-lifecycle.md` and `rx-pad.md`: `editorEpochRef`, `patientIdRef`, the merge-not-overwrite patient fetch, the visit fingerprint, `usePadSync`, one drug-history write queue, `sendUntilAnswered` only for Save & print.
- **Deliberate copies** ("edit one, edit both"), held by `client/src/lib/adminCopies.test.ts`.
- **Styling by inline objects on the `C` palette** is a decision (`docs/rules/theme-and-colour.md`), not debt.

### 1.3 The findings this plan acts on

| # | Finding | Evidence |
|---|---|---|
| F1 † | Server TypeScript is not strict | `server/tsconfig.json:14-18`: `strictNullChecks`, `noImplicitAny`, `strictBindCallApply`, `forceConsistentCasingInFileNames`, `noFallthroughCasesInSwitch` all `false` |
| F2 † | No ESLint config in `client/` or `admin/`; `eslint` not installed there; `"lint": "next lint"` cannot run. 34 `eslint-disable` comments refer to rules nothing enforces | `git ls-files` shows only `server/.eslintrc.js`, `server/.prettierrc` |
| F3 | CI runs no lint, no prettier check, no admin typecheck/build, no client production build, no e2e | `.github/workflows/test.yml` |
| F4 † | One store hook of 2,353 lines returns 179 keys through one un-memoised context value; 50 non-test files consume it | `client/src/context/MuqsitContext.tsx:180-2338`, `:2346` |
| F5 | The visit field list is hand-written in 6 places in that file | `resetEditor`, `applyEditorSnapshot`, draft `snapshot`, `visitSig`, `mirrorSnapshot`, `applyMirrorSnapshot` |
| F6 † | `lib/` imports from `components/` (dependency direction inverted) | `lib/rxRows.ts:18`, `lib/rxHabitRows.ts:12`, `lib/rxPadHold.ts:21` (runtime), `lib/usePadSync.ts:4`, `lib/drugHistoryAdd.ts:18` (type); `MuqsitContext.tsx:16,32` |
| F7 † | Query keys are ad-hoc; `["prescriptions", currentPatientId]` is declared in 5 files, `["patient", id]` in 3 | `HealthMonitoringView.tsx:40`, `PreviousComplaintsField.tsx:25`, `RecordsHistorySections.tsx:114`, `TotalSummary.tsx:59`, `usePreviousDiagnoses.ts:21` |
| F8 | `client/src/lib/api.ts` is 1,487 lines: transport, 30 API objects and all types in one file. 22 components call `xxxApi.` directly; 8 declare their own `useQuery`/`useMutation` | audit §5 |
| F9 | Large mixed-responsibility files | `calculator-registry.ts` 2,384; `prescriptionDoc.ts` 1,472; `HealthTrendsChart.tsx` 1,123; `InvestigationPopup.tsx` 1,091; `MedicinePad.tsx` 1,041; `PrescriptionSettingsView.tsx` 948; `rx-habits.service.ts` 904; `admin/app/page.tsx` 661 |
| F10 † | ~~No global exception filter~~ (closed 2026-12-30: `errors/all-exceptions.filter.ts`); Prisma `P2002`/`P2025` become HTTP 500 except in `revision-notes.service.ts` | `grep useGlobalFilters|APP_FILTER` → 0 |
| F11 † | Env vars are not validated at boot; the `JWT_SECRET` rule exists in 3 places with 2 different rules; defaults are scattered | `app.module.ts:40`; `app.setup.ts:20`, `auth.module.ts:21,29`, `strategies/jwt.strategy.ts:35` |
| F12 | No request id, no access log, ~~no health route~~ (closed 2026-12-30), no graceful shutdown | `grep enableShutdownHooks` → 0 |
| F13 † | `POST /mirror/publish` body is an inline type, so `ValidationPipe` validates nothing | `mirror.controller.ts:49`; pinned as `KNOWN_NO_DTO` |
| F14 † | Stale "until prisma generate" casts for columns that are in the schema | `prescription-draft.service.ts:8-26`, `ipd.service.ts:202-207`, `patients.service.ts:481-483`, `users.service.ts:152-154` |
| F15 | Duplicated helpers: `actorOf` ×3 + inline ×3 (two different fallback chains), `interface Actor` ×3, activity-log writes ×4, assistant-permission checks ×11, 7 near-identical boot table probes | audit §12 |
| F16 | `User` reads strip `passwordHash` by denylist in 4 places; a new `User` column ships to admin/profile answers by default | `auth.service.ts:450`, `admin.service.ts:26-29,43`, `users.service.ts:112` |
| F17 | No pagination anywhere; only 11 of 46 `findMany` have `take`. `GET /patients` returns every column of every patient | `patients.service.ts:98-109` |
| F18 † | Admin token refresh signs the admin out on a network error; the doctor app deliberately does not | `admin/src/lib/api.ts:74-103` vs `client/src/lib/api.ts:232-250` |
| F19 † | Unused dependency: `@tanstack/react-query` in `admin/package.json`. Candidates in server: `fast-check`, `source-map-support`, `ts-loader` | grep of imports |
| F20 † | Docs drift: `docs/SCHEMA.md:3` and `docs/CODEMAP.md:80` say 35 models (38); `docs/ARCHITECTURE.md:85` says thirty-one modules (32); `server/.env.example:1` says "Neon Postgres" and lacks `SMS_API_KEY`, `SMS_API_URL`, `SMS_CUSTOMER_ID`, `MAIL_REPLY_TO`; `docs/SCHEMA.md` manual-SQL table lacks `manual-template-advice.sql` | |
| F21 | No Node version pin (`.nvmrc`, `engines`), no `.editorconfig`; `@types/node` is 20 while CI and the VPS run Node 22; `@types/express` 5 against `express` 4 | |
| F22 | **Operations:** no documented or automated backup/restore of the database or the uploads disk; no error tracking; no log rotation documented; `main` is not protected on GitHub | `docs/decisions/2026-10-02-test-strategy-design.md:130`; `docs/rules/deploy-and-ops.md:52` |

### 1.4 Not verified — do not assume

- What ESLint reports today on `server/` (lint was not run) or would report on `client/`/`admin/`.
- Which `manual-*.sql` files are applied; whether the live database matches `schema.prisma` (`server/scripts/schema-drift.js` needs the tunnel).
- The real cost of the store's re-render fan-out (F4), and the bundle-size effect of static `xlsx` / `tesseract.js` imports. Nothing was measured.
- Whether unbounded lists (F17) are slow at production size.
- Latest upstream versions of Nest, Prisma, Next (no registry check was made).
- Whether `components/layout/tabs` (imported by the store) contains JSX.
- Whether `ts-loader` is needed by the Nest build (`server/nest-cli.json` was not read).
- The runtime shape of the mirror `payload`.

---

## 2. Target architecture

### 2.1 Principles

1. **Dependencies point inward.** `components → hooks → lib`; `lib` never imports `components`, `context` or `hooks`. Server: `controller → service → Prisma`; cross-domain code goes through an exported service or a file in `common/`, never a sideways file import into another feature's internals.
2. **One definition per fact.** A query key, an env rule, a permission check, an actor name, the visit field list — each is written once and imported.
3. **Boundaries are typed and validated.** Every request body and query has a DTO; every env var is validated at boot; every response that leaves the server is an allowlist, not "whatever the row has".
4. **Small files with one reason to change.** Guideline, not a law: a source file over ~400 lines needs a reason. Splitting is by responsibility, never by line count alone.
5. **Guardrails are mechanical.** A rule that matters is a lint rule, a type, or a test — not a sentence in a document.
6. **Refactors are proven, not trusted.** A characterisation test pins current behaviour *before* the code moves; the same test passes unchanged after.
7. **Boring technology.** No new framework, state library, ORM, monorepo tool or CSS system. Every package below uses what is already installed unless it says otherwise.

### 2.2 Target layout

Server (`server/src/`):

```
common/            cross-cutting, feature-free: filters/, middleware/, config/ (env schema),
                   time/ (dhaka-day), actor.ts, permissions.ts
<feature>/         *.controller.ts (HTTP + authorisation only)
                   *.service.ts    (orchestration + transactions)
                   <topic>.ts      (pure functions, unit-tested, no Nest, no Prisma)
                   dto/
```

No repository layer is introduced. Prisma is already the data-access layer and the services are the unit of testing; a second abstraction would add files without removing a single risk.

Client (`client/src/`):

```
lib/api/           http.ts (apiFetch, ApiError, refresh) · <domain>.ts · index.ts (barrel)
lib/queryKeys.ts   the one query-key factory
lib/…              pure logic only — no React component imports
hooks/             every useQuery/useMutation lives here
context/           MuqsitContext.tsx (thin composition) + context/store/*.ts (one hook per concern)
components/<feature>/   feature UI; components/common/ has no store or API dependency
```

### 2.3 Explicitly not doing (and why)

| Not doing | Why |
|---|---|
| Rewriting the store in Redux/Zustand/etc. | 157 tests pin the current store through `useMuqsit()`; the couplings are deliberate. Decompose in place (§5.4). |
| Tailwind / CSS-in-JS migration of 2,190 inline styles | Inline `C` styles are a recorded decision. |
| Repository pattern, CQRS, microservices, message queue | One VPS, one process, 13.5k lines of server code. They add failure modes, not safety. |
| npm workspaces / Turborepo / shared package now | The VPS deploy runs `npm install` per app; changing install topology changes the deploy. Revisit only with the build-swap work (Roadmap 2.1). Until then: copy + test (§6.2). |
| Prisma Migrate | Forbidden (`docs/rules/db-and-prisma.md`). |
| Framework major upgrades (Next 15, Nest 11/12, Prisma 6) | Already tracked as Roadmap Phase 2; they are their own risky work and must not ride along with refactors. |
| pm2 cluster mode / multiple API instances | Device mirroring and the throttler hold state in process memory (documented). Scaling out needs Roadmap 5.4 first. |
| Unifying clinical wording, fallback chains or date logic that differ between call sites | Differences may be deliberate. Extract each variant under its own name; ask before merging. |

---

## 3. Order of work

Phases are ordered by risk-to-value. Within a phase, packages are independent unless a dependency is stated. Later phases assume the guardrails of Phase 1 exist.

| Phase | Theme | Risk | Needs owner |
|---|---|---|---|
| **P0** | Operational risks the owner must decide | — | yes |
| **P1** | Guardrails and housekeeping | low | 1 package |
| **P2** | Server: boundaries and hardening | low–medium | 3 packages |
| **P3** | Server: structure | medium | 2 packages |
| **P4** | Client: boundaries | low–medium | no |
| **P5** | Client: decomposition | **high** | no |
| **P6** | Admin and cross-app | low | 1 package |

---

## 4. Phase P0 — owner decisions (no code until decided)

These are not refactors, but no codebase is "top quality" while they are open, and they outrank everything below.

### P0.1 Backups and a restore drill — `OWNER`
**Why:** F22. A patient record that exists only on one VPS disk is the largest risk in the system. Nothing in the repo documents a `pg_dump` schedule, off-box copies, a backup of `server/uploads/`, or a tested restore.
**Decide:** where backups go (off the VPS), how often, retention, who is alerted on failure, and who runs a restore drill and when.
**Then (separate work):** a documented procedure in `docs/rules/deploy-and-ops.md` and a restore tested into a scratch database — never over production.

### P0.2 Protect `main` on GitHub — `OWNER`
**Why:** `docs/rules/deploy-and-ops.md:52` records a history-rewrite incident and that `main` is unprotected. A push to `main` is a production deploy.
**Decide:** enable branch protection (no force-push, no deletion). This is a GitHub setting the owner changes; an AI session must not.

### P0.3 Error tracking — `OWNER`
**Why:** today a server 500 or a client crash is known only if a doctor reports it.
**Decide:** whether to use an error tracker at all. A third-party tracker receives stack traces and possibly patient data, so it needs scrubbing rules and the owner's explicit yes. A self-hosted or log-only alternative is acceptable. P2.3 (request ids + structured access log) is useful either way.

### P0.4 Apply-state of manual SQL — `OWNER` (Roadmap 1.6)
**Why:** §1.1 — no ledger. Several files are listed as possibly unapplied in `docs/SCHEMA.md` and `docs/audit/db-and-prisma.md`.
**Action for the owner:** with the tunnel up, run the read-only `server/scripts/schema-drift.js` and record the result. P3.4 builds on it.

---

## 5. Phase P1 — guardrails and housekeeping

### P1.1 Fix documentation drift — `SAFE`
**Why:** F20. Wrong numbers in the map make every later reader distrust it.
**Check:** `/usr/bin/grep -c '^model ' server/prisma/schema.prisma` (38); `ls server/prisma/manual-*.sql | wc -l` (41); count feature modules in `server/src/app.module.ts`.
**Do:**
- `docs/SCHEMA.md:3`, `docs/CODEMAP.md:80` → 38 models; add the `manual-template-advice.sql` row to the SCHEMA manual-SQL table and fix its count.
- `docs/ARCHITECTURE.md:85` → thirty-two modules; add `patient-access` to its list.
- `docs/CODEMAP.md` §5 counts → re-count each with a command.
- `server/.env.example`: correct the "Neon Postgres" comment to the documented VPS Postgres; add **placeholder** lines for `SMS_API_KEY`, `SMS_API_URL`, `SMS_CUSTOMER_ID`, `MAIL_REPLY_TO`. Never copy a real value.
- `docs/audit/testing-and-verification.md`: the "flaky pair in `opd-queue.int-spec.ts`" line — check against `docs/rules/deploy-and-ops.md:48` (fixed 2026-11-18) and correct it only if the fix is confirmed in the code.
**Done when:** every number in those files matches a command's output.

### P1.2 Pin the toolchain — `SAFE`
**Why:** F21. CI and the VPS run Node 22; nothing tells a developer's machine.
**Do:** add root `.nvmrc` containing `22`; add `"engines": { "node": ">=22 <23" }` to the four `package.json` files; add a root `.editorconfig` (utf-8, lf, 2 spaces, final newline) matching the existing code.
**Do not** bump `@types/node` here — that changes three lockfiles and belongs to P1.6.
**Done when:** `npm ci` still succeeds in each app (engines warns, it does not fail, unless `engine-strict` is set — do not set it).

### P1.3 ESLint for `client/` and `admin/` — `SAFE` (Roadmap 5.1)
**Why:** F2. The largest app has no linter; `react-hooks/exhaustive-deps` matters in a 2,353-line hook.
**Danger to understand first:** when ESLint is installed, `next build` runs it and **fails the build on errors**. The client build runs on the VPS during deploy, and a failed client build leaves production serving a half-emptied `.next` (`CLAUDE.md`, Deploy). So lint must never be able to fail the production build.
**Do, in this order, in one commit per app:**
1. Confirm from the Next.js 14 documentation the supported ESLint major and the matching `eslint-config-next` version for `next@14.2.35`. Do not guess versions.
2. Add `eslint` and `eslint-config-next` as devDependencies; add `.eslintrc.json` extending `next/core-web-vitals`.
3. In `next.config.mjs` set `eslint: { ignoreDuringBuilds: true }` so the deploy build is decoupled from lint. Keep `client/src/lib/imageOptimizerOff.test.ts` green — it reads this config.
4. Run `npx next lint`. Record the count of errors and warnings. Fix real errors one rule at a time; do **not** add blanket disables. A `react-hooks/exhaustive-deps` finding inside `MuqsitContext.tsx` is **not** auto-fixed: adding a dependency changes when an effect runs. Leave those as warnings with a comment and list them in the report.
5. Correct `client/CLAUDE.md:100` (it says the Next build lints and fails on unused variables — nothing supports that today).
**Done when:** `npm run lint` exits 0 in both apps, and `NEXT_DIST_DIR=.next-check npx next build` succeeds.

### P1.4 Check-only lint and format on the server — `SAFE`
**Why:** `npm run lint` is `eslint --fix` and `format` is `prettier --write`; both rewrite files, so neither can be a CI check.
**Do:** add scripts `"lint:check": "eslint \"{src,test}/**/*.ts\""` and `"format:check": "prettier --check \"src/**/*.ts\" \"test/**/*.ts\""`. Run both and record the result (**not verified today**). In `server/.eslintrc.js` change `@typescript-eslint/no-explicit-any` from `off` to `error` — the source has zero uses, so this locks in what is already true. If `format:check` reports many files, format them in a commit that contains *only* formatting.
**Done when:** both scripts exit 0.

### P1.5 Add the missing checks to CI — `OWNER: workflow diff`
**Why:** F3. A guardrail that runs only on a laptop is a suggestion.
**Proposal to show the owner (as a diff of `.github/workflows/test.yml`, not applied without a yes):**
- server job: `npm run lint:check`, `npm run format:check`.
- client job: `npm run lint`, and a production build (`npx next build`) so a broken build is caught *before* the VPS empties `.next`.
- new admin job: `npm ci`, `npx tsc --noEmit`, `npm run lint`, `npx next build`.
Keep Node 22, SHA-pinned actions, and `permissions: contents: read`. Playwright in CI stays a separate, later decision (Roadmap §12).
**Depends on:** P1.3, P1.4 green locally.

### P1.6 Dependency hygiene — `SAFE`
**Why:** F19, F21.
**Check each with** `/usr/bin/grep -arlE "from '<pkg>'|require\('<pkg>'\)" src test scripts prisma` in the app, and read `server/nest-cli.json` before touching `ts-loader`.
**Do (one commit per app, lockfile included):**
- `admin`: remove `@tanstack/react-query` (no source imports it).
- `server`: remove `fast-check`, `source-map-support`, and `ts-loader` only if confirmed unused; align `@types/node` to 22 in all three apps; align `@types/express` to the installed `express` major.
- Leave `multer` under `overrides` as it is (deliberate security pin); do not add it as a direct dependency without checking how npm resolves an override against a direct dependency.
**Done when:** the full gate is green and `npm ci` works from a clean `node_modules` in each app.

### P1.7 Lint-enforced import boundaries — `SAFE`
**Why:** principle 2.1(1); makes F6 impossible to reintroduce.
**Depends on:** P4.1 (the violations must be gone first), P1.3.
**Do:** in `client/.eslintrc.json` add `no-restricted-imports` overrides: files under `src/lib/**` may not import `@/components/**`, `@/context/**`, `@/hooks/**`; files under `src/components/common/**` may not import `@/context/**` (start this second rule as `warn` — `ExpandableField.tsx` breaks it today, see P5.6).
**Done when:** `npm run lint` is green and a deliberately wrong import in a *copy* of the sources fails it.

---

## 6. Phase P2 — server: boundaries and hardening

### P2.1 Validated environment configuration — `BEHAVIOUR CHANGE` (boot only)
**Why:** F11. A missing or malformed variable should stop the process at boot with a clear message, not fail on the first SMS at 9 am.
**Read first:** `docs/rules/auth.md`, `server/src/app.setup.ts:17-25`.
**Do:**
- Create `server/src/common/config/env.ts` exporting a `validate(config)` function for `ConfigModule.forRoot({ isGlobal: true, validate })`. Use what is installed (`class-validator` + `class-transformer`, or a hand-written function). No new dependency.
- Declare all 22 keys read today (list in the audit: `ALLOW_LOCALHOST_UPLOAD_URLS … SMTP_USER`). Coerce numbers (`PORT`, `SMTP_PORT`, `OTP_EXPIRES_MIN`, `REFRESH_EXPIRES_DAYS`, `SESSION_EXPIRES_HOURS`) — today `config.get<number>('PORT')` returns a string.
- **Make required only what is already required.** A variable that is optional today (SMS, SMTP, cookie domain) stays optional with the *same* default it has at its call site. A stricter schema could stop production from booting.
- Move the single `JWT_SECRET` rule here, exactly as `app.setup.ts` has it (production: ≥ 32 chars and not `dev-secret`). Remove the two weaker copies in `auth.module.ts`; keep non-production behaviour identical.
- Move scattered defaults (`auth.service.ts:141,406,411-412`, `mail.service.ts:32-33`) into the schema, values unchanged.
**Tests:** unit spec for `validate`: production with a short secret throws; production with a good secret passes; every optional key absent passes; numeric coercion.
**Done when:** integration suite boots through `configureApp` unchanged, and the server starts locally with the existing `.env`.
**Before release:** compare the schema against the VPS `.env` key list with the owner — do not print values.

### P2.2 One Prisma exception filter — `BEHAVIOUR CHANGE` + `OWNER` (wording)
**Why:** F10. A unique-constraint race today answers 500 "Internal server error".
**Read first:** `docs/rules/rx-pad.md` (repeat handling), `docs/rules/lists-loading-errors.md`, `docs/API.md:30-49`.
**Check before designing:** list every place the client branches on a status code (`/usr/bin/grep -rnE "status === (404|409|500)" client/src admin`). A 500 that becomes a 409 must not trip a handler that gives 409 a specific meaning (for example `SIGNED_IN_USER_CHANGED`).
**Do:** `server/src/common/filters/prisma-exception.filter.ts`, registered in `configureApp` (so tests get it too): `P2002` → 409, `P2025` → 404, everything else unchanged. Keep the Nest default JSON shape. Log the Prisma code and target with the request id; never log row data. Leave the local handling in `revision-notes.service.ts` and the two `P2021` swallows exactly as they are.
**Owner:** approves the two user-facing messages (calm, no technical words).
**Tests:** integration test per code: starts from a state where the violation really happens.
**Docs:** `docs/API.md` error section; `docs/rules/server-architecture.md`.

### P2.3 Request id and access log — `SAFE` (adds log lines)
**Why:** F12. Today a doctor's "it failed at 10:40" cannot be matched to a log line.
**Do:** a small middleware in `server/src/common/middleware/`: accept or generate an `X-Request-Id`, echo it on the response, store it in `AsyncLocalStorage`, and write **one line per request** through Nest `Logger`: method, route *pattern*, status, duration, request id, doctor id.
**Privacy rule (hard):** never log a body, a query string, a path parameter value, a name, a mobile number, or a cookie. Route pattern (`/api/patients/:id`), not the URL.
**Done when:** a unit test asserts a request carrying patient data in body and query produces a log line containing none of it.

### P2.4 Health route — `BEHAVIOUR CHANGE` (new public route) (Roadmap 5.2)
**Do:** `GET /api/health` returning `{ status: "ok" }` after `SELECT 1`; 503 if the database does not answer. No version, no counts, no secrets. It is a route without `JwtAuthGuard`, so update the pinned list in `server/test/contract-routes.int-spec.ts` and `docs/API.md` in the same commit. Give it a strict `@Throttle`.
**Not included:** pointing `deploy.yml`'s `verify` job at it — that is a workflow diff for the owner, later.

### P2.5 Graceful shutdown — `BEHAVIOUR CHANGE` (process lifecycle)
**Why:** `pm2 restart` currently cuts in-flight requests, including a Save & print.
**Do:** `app.enableShutdownHooks()` in `main.ts`. **First** prove in the integration environment that open SSE mirror streams (`mirror.controller.ts:31`) do not hold the process open past pm2's kill timeout; if they do, close them in an `OnApplicationShutdown` hook in `MirrorService`.
**Done when:** a local test shows the process exits within a few seconds of SIGTERM with a mirror stream open, and an in-flight request completes.

### P2.6 DTO for `POST /mirror/publish` — `SAFE` if the shape is kept
**Why:** F13.
**Check first:** what the client actually sends (`mirrorApi` in `client/src/lib/api.ts`, `DeviceMirror.tsx`) — the `payload` shape is **not verified**.
**Do:** a DTO class with `connId` and `type` as bounded strings and `payload` kept whole (a property with a validator such as `@IsOptional()`/`@Allow()` is not stripped by `whitelist`; nested keys are untouched without `@ValidateNested`). Remove the route from `KNOWN_NO_DTO` in `contract-dto.int-spec.ts`.
**Done when:** the contract test passes with the allowlist entry removed, and device mirroring works between two browser sessions at :3000.

### P2.7 Remove stale Prisma casts — `SAFE`
**Why:** F14. Hand-written delegate interfaces hide real type errors.
**Do:** stop the API on :4000, run `npx prisma generate`, then delete the casts at the four sites and use the generated types. If `tsc` then reports an error, that is a real finding — report it, do not re-add a cast.
**Done when:** `tsc --noEmit` is green with zero `as unknown as { … }` around `this.prisma` (`/usr/bin/grep -rna "this.prisma as unknown" server/src`).

### P2.8 One place for actor and permission helpers — `SAFE`
**Why:** F15. Eleven hand-written copies of an authorisation check is eleven chances to get one wrong.
**Read first:** `docs/rules/access-and-scoping.md` (the per-field gate in `patients.controller.ts:77-135` and the two-layer `hmDrugDates` denial are deliberate — keep their structure).
**Do:**
- `server/src/common/actor.ts`: one `Actor` interface and the name helpers. There are **two different fallback chains today** (`displayName?.trim() || name || 'Someone'` and `displayName || name || email`). Export both under distinct names and replace each call site with the one it already uses. Do not merge them — these names are written into the activity log.
- `server/src/workstations/permissions.ts`: pure predicates such as `isAssistantWithout(ws, key)` / `hasAnyRxPermission(ws)`, each a verbatim lift of an existing expression, with a unit spec covering owner, assistant-with, assistant-without, supervised.
- Replace call sites one controller per commit. Exception messages and status codes stay byte-identical.
- Add a unit spec for `WorkstationGuard` (the module has none; it is covered only by `test/access.int-spec.ts`).
**Done when:** `test/access.int-spec.ts` (39 cases) passes unchanged.

### P2.9 `User` responses by allowlist — `BEHAVIOUR CHANGE` (must be invisible)
**Why:** F16. A denylist leaks the next sensitive column by default.
**Do:**
1. First, a characterisation test for each answer that returns a user (`/auth/me`, profile, admin list, admin detail) pinning the **exact set of keys** returned today.
2. Then replace each denylist with an explicit `select` or mapper producing the same key set.
3. Add a test that fails if `passwordHash` (or any key matching `/hash|secret|token/i`) appears in any of those answers.
**Stop condition:** if the key set after differs from before by even one field, stop — a field the screen needs would vanish silently (Prime Directive 2).

### P2.10 Query-parameter DTOs — `SAFE` where validation matches today's handling
**Why:** `@Query` values are untyped strings with casts (e.g. `statistics.controller.ts:26-36`).
**Do:** one DTO per controller with query params, using `transform: true` already enabled globally. Where a controller today tolerates a malformed value by ignoring it, the DTO must tolerate it too (`@IsOptional`), or the change is a `BEHAVIOUR CHANGE` needing its own decision. Lowest priority in this phase.

---

## 7. Phase P3 — server: structure

### P3.1 `common/` for shared, feature-free code — `SAFE`
**Why:** sideways file imports (`statistics` and `sms` → `opd/dhaka-day`; `patient-access` → `sms`'s `normaliseBdMobile`; `drug-advice` → `rx-habits/normalise`).
**Do:** `git mv` only, then fix imports: `opd/dhaka-day.ts` → `common/time/dhaka-day.ts`; `normaliseBdMobile` → `common/mobile.ts`. Leave `patients/reach.ts` where it is (it *is* the patients domain; others import it on purpose).
**Do not** unify the three Dhaka-day computations (JS `+6h`, SQL `interval '6 hours'`, `Intl` in `patient-files.service.ts:48`). Write a unit test that shows the two JS forms agree across a day boundary; if they disagree anywhere, report it — do not fix it silently.

### P3.2 Decompose the large services — `SAFE`
**Why:** F9. Targets, in order of clearest seams:

| File | Extract (verbatim) into |
|---|---|
| `rx-habits/rx-habits.service.ts` (904) | already-module-level pure functions `brandWord`, `sanitiseContLines`, `blocksFrom` and the 7 interfaces → `rx-habits/blocks.ts`, `rx-habits/types.ts`; read path (`list`, `listAll`, `attachRecent`, `attachGenerics`) → `RxHabitsQueryService`; write path stays |
| `patients/patients.service.ts` (525) | family-relation inference (`inverseRelation`, `canonRelation`, `inferSex`, `:31-80`) → `patients/family-relations.ts` (pure); drug-history and on-examination append/replace → `PatientHistoryService` in the same module |
| `auth/auth.service.ts` (464) | OTP issue/resend/verify → `OtpService`; token minting/hashing/duration parsing → `tokens.ts` |
| `sms/opd-sms.service.ts` (510) | the 9 message constants → `sms/messages.ts` (**text byte-identical**); plan building → a pure `plan.ts` |
| `ipd/ipd.service.ts` (430) | analogue-sheet operations → `IpdAnalogueService` |

**Rules:** one service per commit; functions are moved, never rewritten; transaction boundaries and lock order do not change; the public methods the controllers call keep their names and signatures (or the controller change is in the same commit). Existing specs pass unchanged; where an extracted pure function has no spec, add one that pins current outputs.
**The 7 boot table probes** become one helper `common/table-probe.ts` taking a table name and a message; each service keeps its own call and its own message text.
**Activity-log writes:** read the comment at `rx-habits.service.ts:860-869` first — bypassing `ActivityService` there is deliberate. Extract only the shared truncation (`.slice(0, 400)`) into one constant used by the service and by `activity.dto.ts`; do not reroute the writes.

### P3.3 Strict TypeScript on the server — `SAFE` in intent, **large**
**Why:** F1. Most null-dereference 500s are caught by `strictNullChecks`.
**Do, as separate commits, each with a recorded error count before starting** (`npx tsc --noEmit -p tsconfig.json --<flag> | /usr/bin/grep -c 'error TS'`):
1. `forceConsistentCasingInFileNames`, `noFallthroughCasesInSwitch`, `strictBindCallApply` → `true`.
2. `noImplicitAny` → `true`.
3. `strictNullChecks` → `true`. If the count is large, work module by module on a branch of `dev`'s tip kept locally (no extra branch is left standing — `CLAUDE.md`, Branches), smallest modules first.
4. Finally replace the individual flags with `"strict": true`.
**Hard rules:** never silence an error with `!`, `as`, or `any`. A fix that adds a null check changes runtime behaviour on a path that previously threw or wrote `undefined` — each such fix needs a test that states the intended behaviour, and anything touching a clinical field is shown to the owner. If a finding looks like a real bug, record it as a `DEFECT-` note and report it rather than quietly changing behaviour inside a "typing" commit.

### P3.4 A ledger for manual SQL — `OWNER` (new table in production) (Roadmap 1.6)
**Why:** today nobody can say which of 41 files are applied; a release that reads an unapplied column answers `P2022` across the whole API (`CLAUDE.md`, the 16/11/2026 rule).
**Depends on:** P0.4.
**Proposal for the owner:**
- An additive, idempotent `manual-schema-ledger.sql` creating a small table (file name, applied-at), owned by `exhort_user`.
- Each *future* `manual-*.sql` ends with an idempotent insert of its own name.
- A read-only script `server/scripts/ledger-status.js` listing tracked files with no ledger row.
- Backfill rows for the existing 41 files **only** for those proven applied by P0.4.
- A boot-time check that logs (never throws) when a tracked file has no row, replacing guesswork with one clear line.
The implementing session writes the SQL and the script; **the owner applies it**. Applying locally is applying to production.

### P3.5 Bounded lists — `BEHAVIOUR CHANGE` + `OWNER`
**Why:** F17. `GET /patients` grows with the practice for ever.
**This package starts with measurement, not code** (`docs/rules/testing-and-verification.md`): time the unbounded reads against a real-sized table in `muqsit_load_test`, several runs, median kept. Only reads that are actually slow get changed.
**Then, per slow read:** a `select` of the columns the screen uses (cheapest win; check every consumer of the response first — a dropped column is silent data loss on screen), and cursor pagination only where the UI can page. Each is a client + server + `docs/API.md` change with its own tests.
**Missing foreign-key indexes** (`PatientAccessCode.doctorId`, `PatientChatMessage.authorId`, `OpdVisit.patientId`, `IpdAdmission.patientId`, `IpdAdmission.wardId`, `DoctorPatientNote.patientId`) are a *schema-file* finding: the live database has indexes the schema does not declare (`manual-ipd-teams.sql:53`). Confirm against the live database (P0.4) before writing any `CREATE INDEX IF NOT EXISTS`; the owner applies it.

---

## 8. Phase P4 — client: boundaries

### P4.1 Fix the dependency direction — `SAFE`
**Why:** F6. Pure rules about ℞ rows currently import a 1,041-line React component.
**Do:**
- Create `client/src/lib/rxRowModel.ts` holding `Row`, `emptyRow`, `contRow`, moved verbatim from `components/prescription/MedicinePad.tsx:47-68`.
- Point the 5 `lib/` files and `MuqsitContext.tsx:32` at it. Keep a re-export from `MedicinePad.tsx` so other importers and tests are untouched in this commit.
- `MuqsitContext.tsx:16` imports `TAB_PATHS`, `tabFromPath` from `@/components/layout/tabs`: if that file is pure (no JSX — **check**), move it to `lib/tabs.ts` with a re-export left behind; if not, extract only those two.
**Done when:** `/bin/bash -c '/usr/bin/grep -rn "from \"@/components" client/src/lib client/src/context | /usr/bin/grep -v "\.test\."'` prints nothing. Then do P1.7.

### P4.2 Query-key factory and shared patient queries — `SAFE`
**Why:** F7. Five declarations of one query share one cache entry; if their options ever differ, behaviour depends on which mounts first.
**Do:**
1. `client/src/lib/queryKeys.ts`: one object of key builders reproducing **exactly** today's arrays (`["patients"]`, `["patient", id]`, `["prescriptions", id]`, `["opd", …]`, …). Singular `"patient"` and plural `"patients"` are different keys today and stay different.
2. Before merging the duplicates, **tabulate the options at each of the 5 + 3 sites** (`enabled`, `staleTime`, `networkMode`, `select`, `retry`). `networkMode: "always"` is deliberate where a failure must be shown rather than an empty list.
3. Create `usePatientPrescriptions(id)` and `usePatientRecord(id)` in `hooks/`. If options differ between sites, the hook takes them as parameters — do not normalise them.
4. Replace every literal key (104 `queryKey` lines) with the factory, file by file, including the invalidations in `MuqsitContext.tsx`.
**Done when:** no string-array literal key remains outside `queryKeys.ts` (`/usr/bin/grep -rnE 'queryKey: \[' client/src | /usr/bin/grep -v test`), and tests pass unchanged.

### P4.3 Split `lib/api.ts` — `SAFE`, **order matters**
**Why:** F8.
**Read first:** `server/test/support/client-calls.ts` — it parses **only** `client/src/lib/api.ts` (`CLIENT_API_FILE`, line 12; `rootNames`, line 101) and collects calls whose callee is the **bare identifier `apiFetch`**, with a literal path, an object-literal options argument, a literal `method`, and `body: JSON.stringify(x)`.
**Do, in one commit:**
1. Record the baseline: the number of calls the contract test reads today (print `calls.length` once in a copy, or count: 121 `apiFetch(` calls at `a1cb223`).
2. Change `client-calls.ts` to walk **every** `.ts` file in `client/src/lib/api/` instead of one file.
3. Create `client/src/lib/api/http.ts` (`API_URL`, `ApiError`, auth-failure listeners, `activeWorkstationId`/`activeChamberId` and their setters, the single-flight refresh, `apiFetch` — now exported for sibling files only), one file per domain holding its `xxxApi` object and types, and `index.ts` re-exporting everything so `@/lib/api` keeps resolving for all importers and `vi.mock("@/lib/api")` keeps working.
4. Module-level state must exist exactly once (in `http.ts`). Call sites keep the bare name `apiFetch`, literal paths, literal methods.
5. Delete `lib/api.ts`. Update the references to it: `CLAUDE.md` (the "after touching `client/src/lib/api.ts`" rule), `client/CLAUDE.md`, `docs/CODEMAP.md`, the comments in `contract-dto.int-spec.ts` and `server/src/patients/dto/patient.dto.ts:52`.
**Done when:** the contract test reads the same number of calls as the baseline, its thresholds (> 60 calls, > 25 payloads) hold, `KNOWN_DROPPED_FIELDS` is unchanged, and `client/src/lib/api.test.ts` passes unchanged.
**Also add** (lint, `warn` first): `apiFetch` may be imported only inside `lib/api/`.

### P4.4 Server state lives in hooks — `SAFE`
**Why:** F8. Eight components declare their own `useQuery`/`useMutation`; 22 call `xxxApi.` directly.
**Do:** move each query/mutation into a hook in `hooks/` with identical options, one component per commit. One-shot imperative calls inside event handlers (a save on click) may stay where a mutation hook would add nothing — judge case by case and list what you left.
**Depends on:** P4.2.

### P4.5 Central storage keys — `SAFE`
**Why:** 37 storage access lines across ~10 modules with string keys.
**Do:** `client/src/lib/storageKeys.ts` exporting the existing key strings and builders unchanged (`mhs_theme`, `mhs_chamber:${userId}:${practiceId}`, …). `lib/themeBoot.ts` inlines a script that reads the theme key before React loads — its literal must stay in step; add a test asserting the inlined string equals the constant. Do not rename any key: a renamed key loses a doctor's saved preference.

### P4.6 Stricter client compiler flags — `SAFE`
**Do:** record the error count for each of `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`, `noFallthroughCasesInSwitch`; enable those that are cheap. `noUncheckedIndexedAccess` is valuable in clinical array code but likely large — count first and schedule it separately; same hard rules as P3.3 (no `!`, no `as` to silence).

---

## 9. Phase P5 — client: decomposition (highest risk)

Everything here is done **only after P1 and P4 are complete**, in a copy first where the plan says so, with the named tests unchanged.

### P5.1 Remove dead store state — `SAFE`
**Why:** F4; fewer keys before the split.
**Candidates** (referenced nowhere outside the context at `a1cb223`): `rcFilter`/`setRcFilter`, `eventsPatient`/`setEventsPatient`, `setPage`, `handleLogin`, `savedDrugAdviceReady`, `saveDrugHistory`, `setRxImages`, `setReportImages`, `setFamilyMembers`, `setHmDrugs`, `setWatchPatient`.
**Check each** with a whole-word search across `client/src` **including tests and the mirror snapshot functions**. Remove a key only if it has zero readers *and* is not carried by `mirrorSnapshot`/`applyMirrorSnapshot`.
**Keep:** `rcQuery`, `rcSelected` (used by `ResearchView`, deliberately retained per the comment at `TabRouter.tsx:18`); `visitPrinted` (read by the test suite); every clinical-list setter (used indirectly through `leftFields[].set`).

### P5.2 Pin the store's invariants before moving anything — `SAFE` (tests only)
**Why:** F5. The fingerprint and the snapshots are the contracts a split can silently break.
**Do:** add characterisation tests (new file, e.g. `MuqsitContext.shape.test.tsx`):
- the sorted list of the 179 keys returned by `useMuqsit()`;
- `visitSig` for several fixed fixtures, as exact strings — including fixtures with `hideOnExamination`/`hideHistory` set and unset (they are spread in conditionally, and stored print marks must keep matching);
- the key sets of the draft `snapshot` and of `mirrorSnapshot`, and a round trip `applyMirrorSnapshot(mirrorSnapshot())` leaving state equal.
Fixtures are arbitrary strings, not clinical claims. Prove each test can fail by breaking a **copy**.

### P5.3 One typed description of the visit fields — `SAFE`
**Why:** F5. Adding a field today means editing six lists; missing one is how a field fails to save, mirror or reset.
**Do:** a typed `EditorSnapshot` interface replacing `Record<string, unknown>` and its `d[k] as string` casts, and one ordered field table that `resetEditor`, `applyEditorSnapshot` and the draft `snapshot` are generated from.
**Do not** generate `visitSig` from the table unless P5.2's exact-string tests pass unchanged — its field order and conditional spreads are load-bearing. If in doubt leave `visitSig` hand-written with a comment pointing at the table.

### P5.4 Decompose the store into composed hooks — `SAFE`
**Why:** F4.
**Shape:** `useMuqsitStore()` stays the one hook and returns the **same 179 keys**; its body becomes a composition of hooks in `client/src/context/store/`. No consumer changes. Extract in this order (least coupled first), one hook per commit:

| # | Hook | Lines at `a1cb223` | Coupling to keep |
|---|---|---|---|
| 1 | `useNavigationState` | 187–211 | still read by the mirror |
| 2 | `useAlertIgnores` | 383–395 | cleared by `resetEditor` |
| 3 | `useInvestigationPopupState` | 359–365, 1695 | carried by the mirror |
| 4 | `usePatientSettingsFormState` | 412–441 | carried by the mirror |
| 5 | `useWorkstationState` | 1338–1390 | calls the editor's flush/reset; touches `parkedDraftRef` |
| 6 | `usePatientRecordCollections` | 369–461, 788–1020, 1391–1445 | `recordHydratedRef`, `patientIdRef` |
| 7 | `useDrugHistoryQueue` | 1446–1680 | the single write queue |
| 8 | `useDeviceMirror` | 2062–2253 | reads/sets nearly everything |

The visit/editor core (clinical lists, ℞, print state, draft, parking) stays together in `useEditorCore` — it is bound by refs and epochs that the rules call deliberate.
**Rules:** effects keep their order of declaration (React runs them in order); refs shared between hooks are created once and passed in, never duplicated; every writer that replaces the editor still moves `editorEpochRef`. Assemble each extraction in a copy, run the 4 `MuqsitContext*.test.tsx` files plus P5.2's tests, then bring it in.
**Done when:** `MuqsitContext.tsx` is a thin composition and all 157 + new tests pass with no test edited.

### P5.5 Reduce re-render fan-out — only with evidence
**Why:** the context value is a new object each render, so all 50 consumers re-render on any change. Whether this costs anything a doctor can feel is **not measured**.
**Do first:** measure typing latency in the ℞ pad on a **production build** in its own folder against the test API, several runs, median kept (`docs/rules/testing-and-verification.md`). If it is fine, stop — this package is not needed.
**If it is not fine:** split by change-frequency into separate contexts (stable actions vs. fast-changing editor state) behind the same `useMuqsit()` API, or add narrow selector hooks for the hottest consumers. Re-measure. No new state library.

### P5.6 Large components — `SAFE`, tests first
**Order by safety net:** files with dedicated tests first; files with none get a characterisation test **before** any move.

| File | Net today | Extract |
|---|---|---|
| `InvestigationPopup.tsx` (1,091) | 6 test files | calendar/month picker, report viewer, image tagging → sibling components; upload → a hook |
| `MedicinePad.tsx` (1,041) | 8 test files | `AutoCell`, `HabitRow`, autocomplete placement; `rxHabitsApi` call → hook. The 190 px column floor is deliberate |
| `HealthTrendsChart.tsx` (1,123) | 2 test files | data derivation → `lib/` (pure, tested); date-override grid → component; move out of `tabs/` |
| `PrescriptionSettingsView.tsx` (948) | 1 test file | its 8 local components → files; API + `setQueryData` → hooks |
| `ExpandableField.tsx` (671) | 4 test files | make it store-free: pass `canEditLabel`, `can`, `currentPatientId` as props from a thin wrapper (then turn P1.7's second rule to `error`) |
| `ProfileSettingsView.tsx` (659) | **none** (only mocked away) | write a render test first; then `fromProfile`/`diff` → `lib/` |
| `RichTextEditor.tsx` (645) | **none** | write tests first; colour maths (`shade`, `shadesFor`) → `lib/` |
| `SignupPage.tsx` (598) | helpers tested | step components; move out of `layout/` |

**Rule:** a sub-component is cut out with its JSX and styles unchanged. No visual change is acceptable; check light and dark mode at :3000.

### P5.7 Calculator registry — `SAFE`, clinical content
**Read first:** `docs/rules/calculators.md`. Formulas, cutoffs, units and wording are **not** touched.
**Do:**
1. Characterisation test first: a snapshot of each of the 75 entries' serialisable part (id, order, title, category, input schema) and, for each calculator, the output for fixed inputs **as produced by the current code** — a before/after equality check, not a statement of clinical truth.
2. Move each entry's schema + adapter beside its formula file; the registry becomes an ordered index. Order and ids unchanged.
3. Unused metadata (`shortTitle`, `emoji`, `color`, `bgColor` — Tailwind class strings in an app without Tailwind) may be removed only after a whole-word search shows no reader, in a separate commit.

### P5.8 `prescriptionDoc.ts` — `SAFE`, legal document, **optional and last**
**Read first:** `docs/rules/printing.md`, Prime Directive 4.
**Why last:** it is long but cohesive, pure, and has five test files including a snapshot. The value of splitting is modest; the cost of a mistake is a wrong prescription on paper.
**If done:** split into `types`, `measure`/`layout`, `markup`, `css`, `fitScript` files behind the same exports. **Done only when** the snapshot file is byte-identical (no snapshot update), all five test files pass unchanged, and print preview of a long prescription, a Bangla one and a branded one have been checked by eye in the running app. Fix the stale header comment ("Opened in a new window").

### P5.9 Small UI primitives — `SAFE`, incremental
**Why:** 405 raw `<button>`, `Card`/`Field` redefined locally in several files.
**Do:** add `components/common/` primitives (`Button`, `Card`, `Field`, `Modal` composing the existing `scrim` + `useDialog`) built **on** `theme/styles.ts` (`btnPrimary`, `inputMd`, …), not replacing it. Adopt them only in files already being changed by P5.6. No mass rewrite.

### P5.10 Folder placement — `SAFE`, `git mv` only
Move non-tab files out of `components/tabs/` (`HealthTrendsChart`, `IpdTeamSection`, `SupervisingDoctors`, `permissionUi`), pages out of `layout/` (`LoginPage`, `SignupPage`), and put each tab view beside its feature or all in `tabs/` — pick one rule, write it in `client/CLAUDE.md`, apply it. One commit of moves only; update `docs/CODEMAP.md`.

### P5.11 Lazy-load heavy libraries — `BEHAVIOUR CHANGE` (loading moment)
**Why:** `xlsx` (`InvestigationDownload.tsx:4`) and `tesseract.js` (`lib/ocr.ts:7`) are imported statically; the effect is **not measured**.
**Do:** measure the production bundle first. If they are in the main chunk, switch to `await import(…)` at the moment of use, following the existing pattern (`html2canvas`, `dwv`, `galleryPdf`), with a calm busy state and an error message if the chunk fails to load on a flaky network.

---

## 10. Phase P6 — admin and cross-app

### P6.1 Admin refresh must not sign out on a network error — `BEHAVIOUR CHANGE`
**Why:** F18. `admin/src/lib/api.ts:74-103` returns `false` for both "refresh rejected" and "network unreachable", then drops the session; the doctor app distinguishes them on purpose (`docs/ARCHITECTURE.md:116`).
**Do:** port the three-state result (`"refreshed" | "rejected" | "unreachable"`) from `client/src/lib/api.ts:232-250`; end the session only on `"rejected"`.
**Test:** admin has no test runner. Either add the logic as a shared pure function tested from the client (the `adminCopies.test.ts` pattern), or add vitest to admin — choose the first unless P6.3 is approved.

### P6.2 Hold every deliberate copy with a test — `SAFE`
**Why:** copies are the chosen sharing mechanism (§2.3); an unheld copy drifts.
**Do:** extend `client/src/lib/adminCopies.test.ts` to cover `admin/app/accounts/[id]/BarChart.tsx` against `client/src/components/statistics/VisitBarChart.tsx` (unheld today), and the profession labels (`register.dto.ts:12`, `SignupPage.tsx:17`, `admin/src/lib/api.ts:216`). Extend `server/test/support/client-calls.ts` (or add a sibling) so admin's `apiFetch` calls are contract-checked like the client's. Inside admin, the three hand copies of `C` (`page.tsx:19`, `Dialog.tsx:17`, `accounts/[id]/ui.ts:9`) become one `admin/app/theme.ts` — check `admin/CLAUDE.md` first; it calls the copy *from the client* deliberate, which this keeps.

### P6.3 Split `admin/app/page.tsx` (661) — `SAFE`
`LoginForm`, `Dashboard`, `AccountsPage`, `PaymentsPage` → one file each beside it. JSX unchanged.

### P6.4 Shared contract types — `OWNER`, later (Roadmap 5.3)
Hand-duplicated request/response types are held by the contract test for *requests* only; **response** types are checked by nothing. The principled fix is a generated contract (OpenAPI from the Nest DTOs, or a shared types package). Both change the build or install topology, so this is a recorded decision in `docs/decisions/`, not a refactor to slip in. Until then, extend the contract test to responses where it is cheap.

---

## 11. Definition of done for the whole plan

- The gate (§0.2) is green, and CI enforces lint, format, typecheck, tests and production builds for all three apps.
- `server/tsconfig.json` and both client tsconfigs are `strict`.
- No source file in `lib/` imports a component; lint proves it.
- Every request body and query has a DTO; env is validated at boot; user answers are allowlisted.
- No file over ~400 lines without a stated reason; `MuqsitContext.tsx` is a composition.
- Every query key comes from one factory; every server-state query lives in `hooks/`.
- Every deliberate copy is held by a test.
- The owner has decided P0.1–P0.4.
- No test was weakened, no snapshot regenerated to make a change pass, and no clinical text, formula or print output differs from `a1cb223`.
- `CLAUDE.md`, the app `CLAUDE.md` files, `docs/rules/`, `docs/CODEMAP.md`, `docs/ARCHITECTURE.md` and `docs/API.md` describe the code as it then is (Prime Directive 7).

## 12. Progress log

The implementing session appends one line per finished package: date, package id, commit, what was verified, what was not.

| Date | Package | Commit | Verified | Not verified |
|---|---|---|---|---|
| 2026-12-29 | P5.11, `xlsx` part, and the tabs (not in the plan) | `perf(client): the ℞ pad opens…` | types, lint, unit, integration, browser journeys on a production build | Safari / Firefox; time on a real device. `tesseract.js` left as it was |
