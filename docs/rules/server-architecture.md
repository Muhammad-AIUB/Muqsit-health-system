# Server architecture

> **Read this before changing the code it covers.** Named in these rules: `catalogue.ts`, `manual-revision-notes.sql`, `expectedUserId`, `revision-notes`, `errors/safe-error.ts`, `AllExceptionsFilter`, `HealthController`.
>
> "At a glance" is an index written on 2026-11-15: one line per entry, to find the one you need. **The entry itself, under "The rules, in full", is what counts** — it was moved here word for word from `server/CLAUDE.md`; nothing was reworded. Where an entry says "above", "below", or names a section of a `CLAUDE.md`, that text is now in one of the files of `docs/rules/` ([index](README.md)).

## At a glance

- How it works — Module map of `src/`; `revision-notes` is keyed by the authenticated user: a stale save, a wrong `expectedUserId` or a save with no id is a 409 (+N more).
- ⚕️ An error's message is never logged, nor the address a request asked for: a log line takes `describeError(e)` (`errors/safe-error.ts`), and a gateway's words go through `withoutNumbers`.
- `GET /api/health` is public and says only whether the database answers; the reason is in the log, once when it goes and once when it is back.

---

# The rules, in full

## Module map (src/)

_From `server/CLAUDE.md`._

`auth` (cookie JWT + refresh rotation + OTP email verify) · `users` · `admin` (registrations, tier changes, evict) · `assistants` (doctor→assistant links + permission keys) · `wards` (IPD wards + their teams) · `workstations` (X-Workstation resolution) · `patients` (records, galleries, summaries, family tree, supervised access) · `prescriptions` + `prescription-draft` + `prescription-layout` + `templates` · `opd` / `ipd` (queues, admissions, follow-ups) · `patient-chat` (per-patient team chat + PatientSupervisor + `/supervised`) · `activity` (audit feed) · `medicines` (search; the chart's rows by brand for the monthly-cost box and, with `genericName` since 02/11/2026, for Drug history's generic names — `catalogue.ts` holds the one query by a brand's first word, shared with `rx-habits`) · `statistics` (Settings → Statistics, read only, below) · `sms` (the SMS gateway, the practice's SMS wallet, the appointment SMS to a day's queue, payment requests) · `patient-drug-safety` (a patient's drug hypersensitivity / high-alert list, below) · `patient-notes` (a user's PRIVATE note per patient) · `revision-notes` (a user's own notebook, keyed by the AUTHENTICATED user, no workstation; a save from a stale copy is a 409, and so is a save or a read whose `expectedUserId` is not `@CurrentUser().id` — two tabs share one cookie, checked here so it does not depend on the page; a save with NO id is a 409 too (not a 400 — an old tab shows a 409's sentence and keeps the typing), a read with none is answered as before — `manual-revision-notes.sql`, applied 2026-10-18) · `drug-advice` (the doctor's own ••• advice per medicine/generic) · `mirror` (SSE device mirroring) · `uploads` · `mail` · `research` · `prisma`.

## Errors in the log, and the health route (2026-12-30)

- ⚕️ **An error's message is never logged, nor the URL that was asked for.** Until 2026-12-30 an unexpected error was logged by Nest itself, with its message. A Prisma message quotes the values of the query that failed (a patient's name, mobile, NID, medicines), a Postgres one quotes the row, and a search has the patient's name or number in its address. Sixteen log lines did the same with `String(e)`. Write `describeError(e)` (`server/src/errors/safe-error.ts`): the class, the code, the table or column. That is enough for the usual fault here, a `manual-*.sql` not applied (`P2021 table=…`, `P2022 column=…`). What an SMS gateway answers is logged through `withoutNumbers`. Ids are logged, names and numbers are not.
- **`AllExceptionsFilter` (`APP_FILTER`) changes the log, not the answer.** One `RequestFailed` line per failure: the status, the method, the route as DECLARED (`/api/patients/:id`), the user's id, the fault, then the stack without its message. A 502 / 503 the code answers on purpose is logged too (Nest logged none); a 4xx of ours is not. The body stays exactly Nest's, because the client reads it. `P2002` / `P2025` are still a 500 where a service does not catch them: mapping them changes what a doctor is told, and is a decision of its own.
- **An error outside a request still ends the process** (`errors/process-errors.ts`), as Node does by itself, and pm2 starts it again; only the message is kept out. It is installed AFTER `listen`, on purpose: what stops a start (a weak `JWT_SECRET`, a taken port) must be read in full.
- **`GET /api/health` asks the database, one question at a time.** 200, or 503 when there is no answer in 3 s. The question in flight is shared: on a database that hangs, one per probe would take the pool's connections from the doctors. It is public, so it never says why.
- **It tells nobody by itself.** Something outside the box has to ask it, and that is not set up: neither an uptime monitor nor `deploy.yml`'s `verify` job (which still asks `/api/patients` for a 401) uses it yet.
- Not covered: the login and mail lines name the DOCTOR's email, the payment lines the gateway's words; and without SMS credentials `sms.service.ts` prints the message instead of sending it, which is for development only.
