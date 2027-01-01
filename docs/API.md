# Muqsit Health System — API Reference

REST API served by `server/` (NestJS 10 + Prisma + PostgreSQL) and consumed by
`client/` (doctor app, :3000) and `admin/` (admin app, :3001).

> ⚕️ **This is medical software.** Every route below that touches patient data is
> scoped to one doctor's practice. Before adding an endpoint, read `server/CLAUDE.md`
> — Rule 1 (doctor-scoping) and Rule 2 (the patient access model) are safety
> boundaries, not conventions.

---

## 1. Basics

| | |
|---|---|
| Base URL (dev) | `http://localhost:4000/api` |
| Base URL (prod) | `https://api.muqsithealthsystem.com/api` |
| Global prefix | `/api` (`main.ts` → `setGlobalPrefix`) |
| Content type | `application/json` (except `POST /uploads/image`, which is `multipart/form-data`) |
| Auth | httpOnly cookies (see §2). `credentials: "include"` is required on every browser call |
| Ids | cuid strings everywhere |
| Body limit | 8 MB (JSON and urlencoded) — prescription drafts and rich-text layouts are large |
| Static files | `GET /uploads/<filename>` — uploaded images, served from the server's disk to a signed-in browser (§5.19), **not** under `/api` |
| CORS | `CORS_ORIGIN` env, comma-separated. Must list every frontend origin or requests look like random auth failures |

There is **no OpenAPI/Swagger document.** This file is the reference; the source of truth is `server/src/**/*.controller.ts`.

### Error shape

Standard Nest `HttpException` JSON. `class-validator` messages arrive as an array:

```json
{ "statusCode": 400, "message": ["Mobile number must be exactly 11 digits"], "error": "Bad Request" }
```

The client (`client/src/lib/api.ts`) joins `body.message` straight into the
doctor-facing banner, so validation messages are written for a clinician.

| Status | Means |
|---|---|
| `400` | DTO validation failed, or a domain precondition (e.g. a chat message with no body and no attachment) |
| `401` | No/expired access cookie, or a refused refresh. The client silently refreshes once, then logs out |
| `403` | Workstation not permitted, or a missing permission key |
| `404` | Not found **or not yours** — a foreign id is deliberately indistinguishable from a missing one |
| `429` | Throttled (see below) |

### Rate limits

Global `ThrottlerGuard`: **100 requests / minute / IP**. Auth routes layer
tighter limits on top — `register` 5/min, `verify-email` 10/min, `resend-otp`
3/min, `login` 5/min, `refresh` 30/min, `forgot-password` 3/min,
`reset-password` 10/min.

### Validation

`ValidationPipe({ whitelist: true, transform: true })` is global: **any field not
declared on the route's DTO is silently stripped.** A "saved but nothing
persisted" bug is almost always a field missing from `server/src/*/dto/*.ts`.

### Dates

Stored/displayed clinical date strings are `dd/mm/yyyy`; ISO-8601 is used for
`dob` and for every `createdAt`/`updatedAt`. Never parse a `dd/mm/yyyy` string
with a bare `new Date()` — see the root `CLAUDE.md`.

---

## 2. Authentication

Three httpOnly cookies, so JavaScript can never read a session:

| Cookie | Lifetime | Path | Purpose |
|---|---|---|---|
| `mhs_at` | 15 min | `/` | Access token (JWT), sent with every API call |
| `mhs_rt` | 30 days ("remember me") or browser session | `/api/auth` | Refresh token, rotated on every use |
| `mhs_files` | as `mhs_rt` | `/uploads` | Opens stored files (§5.19) and nothing else; names the session, set at login and at every refresh |

Flags come from env: `COOKIE_SECURE`, `COOKIE_SAMESITE`, `COOKIE_DOMAIN`
(`Secure` and `SameSite=None` are required when API and client live on unrelated
domains).

**Refresh rotation** revokes the presented token and issues a new one in the same
family. A replayed token normally kills the whole family (theft assumption), but
a **10-second grace window** (same User-Agent only) treats a just-rotated token with a live successor as
a benign concurrent-refresh race — multiple tabs, and the client and admin apps,
share one cookie. Removing that window brings back "everyone logs out on reload".

### Endpoints — `/auth`

| Method | Path | Auth | Body → Response |
|---|---|---|---|
| POST | `/auth/register` | public | `RegisterDto` → creates a pending account and emails a 6-digit OTP. 409 if a verified account already owns the email (matched case-insensitively) or the mobile number |
| POST | `/auth/verify-email` | public | `{ email, otp }` — email matched case-insensitively to the stored account; an attempt is claimed atomically (max 5 per code) |
| POST | `/auth/resend-otp` | public | `{ email }` |
| POST | `/auth/forgot-password` | public | `{ identifier }` (email or mobile) → `200 { message }`, the same answer whether or not an account matches. Emails a 6-digit code (not to admin, trashed or unverified accounts); at most one a minute and 5 an hour per account. 3/min |
| POST | `/auth/reset-password` | public | `{ identifier, otp, password }` (password rule as at registration) → `200 { message }`; 5 tries per code; ends every session of the account. One 400 message for every failure. 10/min |
| POST | `/auth/login` | public | `{ identifier, password, remember? }` → `200 { user }` + sets the cookies. 5/min per address; and per ACCOUNT 10 wrong passwords in 15 minutes, then `429 { code: 'LOGIN_LOCKED', message }` until the oldest is 15 minutes old, the same for an identifier with no account ([`rules/auth.md`](rules/auth.md)) |
| POST | `/auth/refresh` | refresh cookie | — → `200 { user }` + rotated cookies |
| POST | `/auth/logout` | refresh cookie | — → `204`, cookies cleared |
| GET | `/auth/me` | access cookie | → the signed-in user |

`identifier` is an email address **or** an 11-digit mobile number.

`RegisterDto` (all required unless noted): `name`, `email`, `mobile` (exactly 11
digits), `profession` (`doctor` / `intern_doctor` / `nurse` /
`medical_technologist` / `computer_operator`), `registrationNo` (required except
for `computer_operator`), `nidNo`, `designation`, `specialty`, `institutionCode?`,
`password` (≥8 chars with upper, lower, digit and symbol), `registrationCertUrl`,
`nidFrontUrl`, `nidBackUrl`, `profilePictureUrl`. The four URLs come from
`POST /uploads/image`. Every new sign-up starts `accountTier: "secondary"` with
`approvalStatus: "pending"`.

**User object** returned by login / refresh / `/auth/me`:

```ts
{ id, email, name, displayName, role, accountTier, freeAccess }
```

`accountTier` must keep being returned — the client's tier gates read it from the
login/refresh response.

---

## 3. Scoping: the `X-Workstation` header

A **workstation** is the practice a request acts on. The client sends the doctor's
id in `X-Workstation`; `WorkstationGuard` resolves it:

| Header | Result |
|---|---|
| the practice's subscription ended more than 5 days ago | `402` `{ statusCode, code: "SUBSCRIPTION_OFF", message }` on every route behind `WorkstationGuard`, for the doctor and the assistants alike — except `/payments/*` and `GET /sms/wallet` (`@OpenWhenOff()`), and never for an admin. Judged by the PRACTICE doctor's subscription (§5.12e) |
| absent, or the caller's own id | own context — `role: "owner"`, `permissions: []` |
| a doctor the caller **actively assists** | that doctor's context + the granted permission keys, `role: "assistant"` |
| anything else | `403` |

Routes marked **WS** below resolve `doctorId` from this header
(`@WorkstationDoctorId()`), never from `req.user.id`. Routes marked **own** always
use the signed-in user's own id — `assistants`, `wards`, `prescription-draft`,
`prescription-layout`, `prescription-templates`, `research`, `mirror` and
`/supervised` — and cannot be redirected by the header.

`GET /workstations` lists every practice the user can work in:

```ts
{ doctorId, name, role: "owner" | "assistant", permissions: string[] }[]
```

A `secondary` account has **no own workstation** (the client shows the upgrade
gate); `primary` and `premium` do.

### Permission keys

Granted per assistant (`Assistant.permissions`) or per ward-team member
(`IpdTeamMember.permissions`). The catalogue lives in
`client/src/lib/permissions.ts`.

**Prescription page:** `rx.chiefComplaints`, `rx.history`, `rx.investigation`,
`rx.drugHistory`, `rx.onExamination`, `rx.note` (covers BOTH the "Note" and
"Plan" sidebar lists — one key, as before the 2026-09-07 split),
`rx.provisionalDiagnosis`,
`rx.associatedIllness`, `rx.finalDiagnosis`, `rx.medicines`, `rx.advice`,
`rx.adviceTest`, `rx.followUp`, `rx.savePrint`.

**Patient settings:** `pt.info`, `pt.doctors`, `pt.family`, `pt.security`.

**IPD ward sheet (ward teams only — deliberately absent from the assistant
editor):** `ipd.sign`, `ipd.symptoms`, `ipd.diagnosis`, `ipd.investigation`,
`ipd.procedure`, `ipd.followUp`, `ipd.plan`, `ipd.adviceTests`, `ipd.medicines`,
`ipd.analogue`, `ipd.events`, `ipd.header`.

Always granted regardless of selection: `opd.addPatient`.

Server-side enforcement today (the UI gate is never the boundary):

| Route | Rule |
|---|---|
| `POST /prescriptions` | an assistant needs `rx.savePrint` |
| `PATCH /patients/:id` | per-field: demographic fields need `pt.info`, `familyMembers` needs `pt.family`, and the prescription-lifecycle fields (`incompleteRx`, `drugHistory`, `investigationSummary`, `onExaminationSummary`, `hmSelectedDrugs`) need any `rx.*` grant |
| `PATCH /patients/:id` with `hmDrugDates` / `hmSymptomDates` | **owner only** — an assistant is refused by the controller, a supervising doctor by the `patient.doctorId` check in the service |
| `PUT /patients/:id/supervised-draft` | a supervising practice only (the owner's practice gets 400); an assistant of it needs any `rx.*` grant |
| `POST /patients/:id/drug-history` | the owner's practice only (a supervising doctor gets 403, as for `PATCH`); an assistant needs any `rx.*` grant |
| `PATCH /patients/:id/drug-history` | body `{ replace: string[], replacement: string[] }` (1–50 lines each, ≤ 2000 chars a line) — one stored medicine's start date and durations put right (physician's sheet, 07/11/2026). `replace` is the block (a medicine line and the `(cont)` lines under it) exactly as stored, found BY ITS TEXT under the row's lock; `replacement` has the same number of lines, the same kinds, the same name / dose / food cells, one real `dd/mm/yyyy` date on every line, and new duration cells — anything else is 400 (a note and a legacy `Current:`/`Past:` line cannot be changed). Block not found (another device changed it) or the stored value is not a list: 409, nothing written. Answers `{ drugHistory }` as stored. Same reach as the append: the owner's practice only (403 for a supervising doctor), an assistant needs any `rx.*` grant |
| every write on `/patients/:id/drug-safety` (add, change, remove, restore) | anyone who reaches the patient may add, a supervising doctor included; editing / removing / restoring an entry: the owner's practice for any entry, another (supervising) practice only for the entries it added (403 otherwise); an assistant needs `rx.drugHistory` for every write. Reading (`GET`) needs no key |
| `POST /patients/:id/on-examination` | the owner's practice **and a supervising practice** (the shared history is the patient's, 31/10/2026); append only; an assistant needs any `rx.*` grant |
| `POST /patients/:id/on-examination/remove`, `/restore` | same reach as the append (owner's practice and a supervising one; an assistant needs any `rx.*` grant); only `Disease Hx:` / `Surgical Hx:` entries; soft |
| `DELETE /patients/:id` | **owner only, always**; 409 while another doctor (a supervisor) holds prescriptions for the patient — those would cascade away unseen |
| `GET /patients/:id/access-log` | **owner only** — an assistant is refused by the controller, another practice by the service |
| `/ipd/:id/analogue*` | the doctor and their assistants pass without a key; any other actor needs `ipd.analogue` |

---

## 4. Patient access model

| Action | Owner | Assistant (via workstation) | Supervisor (`PatientSupervisor`) |
|---|---|---|---|
| find by mobile / open / update | ✅ | ✅ (as the owner) | ✅ |
| create a prescription | ✅ | ✅ | ✅ — stored under the **supervisor's own** `doctorId` |
| list prescriptions | own `doctorId` only — a supervisor never sees the owner's ℞, and vice versa | | |
| `DELETE` the patient | ✅ | ❌ | ❌ |
| drug hypersensitivity / high-alert list (`/patients/:id/drug-safety`) | read, add, change any entry | read; write with `rx.drugHistory` (as the owner) | read, add; change only the entries its own practice added |

A **supervised doctor** is a per-patient link, not a workstation: they log into
their own account, find the patient by mobile, see patient info and records, and
prescribe under their own id.

---

## 5. Endpoint reference

Legend: **JWT** = access cookie required · **WS** = `X-Workstation` scoped ·
**own** = always the signed-in user · **admin** = `role: "admin"` required.

### 5.1 Users — `/users` (JWT, own)

| Method | Path | Notes |
|---|---|---|
| GET | `/users/me` | Full profile: certificates, chambers, NID, favourite investigations, unit prefs, field recents, investigation groups. `/auth/me` returns only the auth fields |
| PATCH | `/users/me` | `UpdateProfileDto` |

`UpdateProfileDto`: `displayName?`, `email?`, `mobile?` (11 digits), `nidNo?`,
`designation?`, `specialty?`, `profilePictureUrl?`, `nidFrontUrl?`, `nidBackUrl?`,
`otherCertificates?: [{ id?, url, details? }]`, `chambers?: [{ id?, address, mapLink? }]`,
`favouriteInvestigations?: string[]`, `investigationUnitPrefs?: { [test]: "u1" | "u2" }`,
`fieldRecents?: { [fieldLabel]: string[] }`,
`investigationGroups?: { name: string (1-120); tests: string[] (1-200) }[]` (≤200 groups; the WHOLE list is sent on every save, and only `name`/`tests` are stored — `manual-investigation-groups.sql`).

`registrationNo` and `registrationCertUrl` are **deliberately not editable here** —
they identify the practitioner to the regulator and are changed only through the
admin app.

### 5.2 Admin — `/admin` (JWT + admin)

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/admin/registrations` | — | optional `?status=` |
| GET | `/admin/registrations/:id` | — | |
| PATCH | `/admin/registrations/:id/approve` | — | |
| PATCH | `/admin/registrations/:id/reject` | `{ reason }` | reason is required |
| PATCH | `/admin/registrations/:id/suspend` | — | no end date: ends only by `…/approve`, or `…/tier` (any tier). Signing up again does not end it |
| PATCH | `/admin/registrations/:id/tier` | `{ tier: "primary" \| "secondary" \| "premium" }` | tier drives the workstation gate. Any tier ends a suspension; a rejection is never lifted |
| DELETE | `/admin/registrations/:id` | — | **soft** delete → Trash, recoverable |
| DELETE | `/admin/registrations/:id/permanent` | — | permanent. Patients survive (`Patient.doctorId` → `SetNull`); that doctor's own prescriptions cascade. 409 while the account wrote messages in other doctors' patient chats (they would cascade away) |
| POST | `/admin/users/:id/revoke-sessions` | — | force-logout; returns the number of refresh tokens revoked |
| GET | `/admin/users/:id/settings` | — | **Profile settings** (physician's sheet 16/11/2026) → `{ isolated, hideMhsLogo, freeAccess, monthlyFee, subscriptionEndsOn }`: three booleans (default `false`), the monthly fee in taka or `null` (not set), the day the subscription ends `"yyyy-mm-dd"` or `null` (none recorded). `:id` must be a professional account (an unknown id, or an admin, is 404). The same fields ride on every registration (`/admin/registrations`, `/:id`) |
| PATCH | `/admin/users/:id/settings` | `{ isolated?, hideMhsLogo?, freeAccess?, monthlyFee?, subscriptionEndsOn? }` | any of them; a field not sent is left as it is; none sent → 400; answers the same five as `GET`. The first three are booleans. `monthlyFee`: a whole number 1–1,000,000, or `null`; kept as it is while the account is Free. `subscriptionEndsOn`: a real day `yyyy-mm-dd`, or `null` (then never warned, never turned off); a day more than 5 days past turns the practice off at once (§5.12e). `freeAccess` (12/12/2026): no monthly subscription is asked of this doctor — the doctor app leaves Renew off their Payment screen; the tier is unchanged and decides what the account can do. Nothing else (role, tier, approval…) can be set through it: the `ValidationPipe` drops it. Logged with who changed what. `isolated`: this practice neither opens other practices' patients with the patient's code nor can have its own opened that way — and closes access already given (see `patients/reach.ts`). `hideMhsLogo`: the practice's screens and printed prescriptions leave the MHS mark off; "By EXHORT" stays |
| GET | `/admin/users/:id/point-scores` | — | **Point system** → `{ criteria: [{ key, label }] (the sheet's ten, in order), scores: { [key]: 1..10 } (only the ones scored), updatedAt \| null }`. Never returned by any doctor-facing route |
| PUT | `/admin/users/:id/point-scores` | `{ scores: { [key]: 1..10 \| null } }` | the WHOLE set: a criterion sent as `null` or left out is cleared (never 0). Each value must be a whole number from 1 to 10 — 7.5, "7", 0, 11 are 400 naming the criterion, and one bad value refuses the lot; so does a key that is not one of the ten (`constructor` and `__proto__` included: 400, not a 500). `scores` is read raw from the body, not through a DTO class (`docs/rules/validation-and-dto.md`); a body without it, or with `null`, an array or a string, is a 400 too. Returns the saved set as `GET` does |
| GET | `/admin/users/:id/statistics/chambers` | — | **Dr's patient data**: the doctor's live chambers for the dropdown, default first → `[{ id, name, isDefault }]`. READ ONLY — unlike the doctor's own `GET /chambers` it never makes the default chamber |
| GET | `/admin/users/:id/statistics/visits/days` | `?month=&chamber=` | exactly `GET /statistics/visits/days` (§5.12d) for THIS doctor — same service, same chamber rule (`chamber-scope.ts`) |
| GET | `/admin/users/:id/statistics/visits/months` | `?year=&chamber=` | as `GET /statistics/visits/months` |
| GET | `/admin/users/:id/statistics/visits/overall` | `?chamber=` | as `GET /statistics/visits/overall` |
| GET | `/admin/users/:id/statistics/diseases` | — | as `GET /statistics/diseases`. Numbers only: no patient is named or opened through any of these |

### 5.3 Workstations — `/workstations` (JWT, own)

| Method | Path | Notes |
|---|---|---|
| GET | `/workstations` | every practice the user can work in (own + assisted), each `{ doctorId, name, role, permissions, hideMhsLogo, isolated }` — the last two are that PRACTICE's admin settings (§5.2): the app leaves the MHS mark off where `hideMhsLogo`, and looks for no other practice's patients where `isolated`. Only the listing carries them |

### 5.4 Assistants — `/assistants` (JWT, **own account only**)

| Method | Path | Body |
|---|---|---|
| GET | `/assistants` | — |
| GET | `/assistants/search?q=` | find a registered user to add |
| GET | `/assistants/defaults` | the doctor's default grant set |
| PUT | `/assistants/defaults` | `{ permissions: string[] }` |
| POST | `/assistants` | `{ assistantId }` |
| PATCH | `/assistants/:id` | `{ permissions?: string[], status?: "active" \| "suspended" }` |
| DELETE | `/assistants/:id` | — |

Deciding who may work inside a practice is the owner's call, so these routes never
take a workstation doctor id.

### 5.5 Wards & IPD teams — `/wards` (JWT, **own account only**)

| Method | Path | Body |
|---|---|---|
| GET | `/wards` | — |
| POST | `/wards` | `{ name }` (trimmed, ≤60 chars, unique per practice) |
| PATCH | `/wards/:id` | `{ name }` |
| DELETE | `/wards/:id` | — |
| GET | `/wards/:id/search?q=` | find a registered user to add to the team |
| POST | `/wards/:id/members` | `{ userId, permissions?: string[] }` — absent permissions means read-only |
| PATCH | `/wards/:id/members/:memberId` | `{ permissions?, status?: "active" \| "suspended" }` |
| DELETE | `/wards/:id/members/:memberId` | — |

⚠️ **A ward team is not a workstation.** Team members cannot yet log in and reach
the ward; that door must be built inside `ipd.service`, never by extending
`WorkstationsService.resolve` (see `server/CLAUDE.md`, Rule 2b).

### 5.6 Patients — `/patients` (JWT + WS)

| Method | Path | Notes |
|---|---|---|
| GET | `/patients?search=` | the practice's patients |
| GET | `/patients/watched` | the "keep an eye on this patient" list |
| GET | `/patients/by-mobile?mobile=` | every patient on that number, newest first — powers the prescription mobile lookup. Includes supervised patients |
| GET | `/patients/relatives-by-mobile?mobile=` | family-tree entries matching a number → `{ patientId, patientName, name, relation, sex, mobile }[]` (info only) |
| GET | `/patients/:id` | `404` if not accessible. `incompleteRx` is the CALLER'S practice's own unprinted visit: the owner's practice gets the patient's column; a supervising practice gets its own `SupervisedDraft` (or `null`), never the owner's — same on `by-mobile`. A prescription's included `patient` gives a supervising doctor `null` |
| GET | `/patients/:id/access-log` | who opened the record, newest first, at most 200 → `{ id, at, name, practice }[]` (`practice`: the other practice's doctor, `null` for the patient's own). **The patient's own doctor only**: `403` for an assistant, a supervising practice and one that opened the patient with their code; `404` for anyone else |
| POST | `/patients` | `CreatePatientDto` |
| POST | `/patients/link` | `LinkPatientDto` — creates a NEW patient related to an existing one and writes reciprocal family links to both. Owner only: a supervising doctor gets 403, since it rewrites the owner's family tree |
| PATCH | `/patients/:id` | `UpdatePatientDto` — the **only** route that accepts it |
| POST | `/patients/:id/drug-history` | `{ entries: string[] }` (1 or more, each at most 2000 characters) — lines ADDED to the patient's drug history ("+ Add medicine" after Save & print, 19/10/2026), appended by the server under the row's lock to whatever the record holds; `201 { drugHistory }`, the list as stored. Never a whole list from the client: one device's copy, behind the record, erased what another device had just printed. `403` for a supervising doctor, `404` if not accessible, `409` when the stored value is not a list (nothing is written) |
| GET | `/patients/:id/drug-safety` | "H/O drug hypersensitivity and High-Alert Medication" (physician's sheet, 31/10/2026): the patient's list, entries not removed, oldest first → `{ id, kind: 'drug'\|'text', brand, generic, hypersensitive, highAlert, text, createdByName, createdAt, updatedAt, editable }[]`; `editable` = the caller's practice may change it. Any practice that reaches the patient; `404` otherwise |
| POST | `/patients/:id/drug-safety` | `AddDrugSafetyDto { kind: 'drug'\|'text', brand? (≤200), generic? (≤300, the catalogue's — never guessed), hypersensitive?, highAlert?, text? (≤500) }` — ONE entry. A drug needs a name and at least one tick, a text entry its words (`400` otherwise); the same medicine (brand + generic) or the same line, capitals and spaces set aside, already on the list is `409`. `201` with the entry. Logged to the acting practice's activity feed |
| PATCH | `/patients/:id/drug-safety/:entryId` | `UpdateDrugSafetyDto { hypersensitive?, highAlert?, text? }` — a drug entry's ticks (never to none ticked) or a text entry's words (never blank); `400` for the wrong field for the kind, `403` for another practice's entry (a supervising practice), `404` for an entry that is removed or not this patient's |
| DELETE | `/patients/:id/drug-safety/:entryId` | **soft** removal: sets `removedAt` / `removedById`, the row is kept; `200 { id }` |
| POST | `/patients/:id/drug-safety/:entryId/restore` | puts a removed entry back (the client's Undo); `409` when the same entry is on the list again already; `201` with the entry |
| POST | `/patients/:id/on-examination` | `{ entries: { date: "dd/mm/yyyy", text: string }[] }` (1–500 entries, text 1–2000 characters) — a saved visit's On-examination findings, APPENDED by the server under the row's lock to the patient's shared history (`Patient.onExaminationSummary`, physician's sheets 28/10 + 31/10/2026: every doctor of the patient sees it). Each new entry is stored `{ date, text, by }`, `by` being the name of the practice doctor the request acts for (`@WorkstationDoctorId()`: `displayName`, else `name`) — never a value the client sends (`by` in the body is dropped by the whitelist). An entry with the same date and text (case and outer spacing aside) is not written twice; nothing stored is changed or removed, and an older entry keeps no author. `201 { onExaminationSummary }`, the list as stored. Reach is `accessibleWhere` (owner OR supervisor); `404` if not accessible, `409` when the stored value is not a list (nothing is written), `403` for an assistant with no `rx.*` grant |
| POST | `/patients/:id/on-examination/remove` | `HistoryEntryRefDto { kind: 'disease'\|'surgical', text (1–2000) }` — the sidebar's History block (physician's sheet 28/10/2026, item 7): every entry of the shared history written `Disease Hx: <text>` / `Surgical Hx: <text>` with those words (case and outer spacing aside) is taken off **softly** — kept, stamped `removedAt` (ISO) and `removedBy` (the practice doctor's name, by the server); readers leave it out. Under the row lock. `200 { onExaminationSummary }` (the whole stored list); `409` when there is no such entry not already removed; `404` when the patient is out of reach |
| POST | `/patients/:id/on-examination/restore` | same body — the client's Undo: the removal stamp is taken off every removed entry with those words, which are then exactly as before. `200 { onExaminationSummary }`; `409` when there is nothing removed to put back |
| PUT | `/patients/:id/supervised-draft` | `{ data: object \| null }` — a SUPERVISING practice parks its unprinted visit for the patient (what `incompleteRx` is for the owner's practice, which a supervising doctor may never write), or takes it away with `null`. `200 { ok: true }`; `400` for the owner's practice (its visit is the patient's `incompleteRx`) or a `data` that is not an object or null; `404` if not accessible. Keyed by the practice, so its assistants share it, as the owner's practice shares `incompleteRx` (19/10/2026) |
| DELETE | `/patients/:id` | **owner only** |

`CreatePatientDto`: `name` (required), `hospitalId?`, `bloodGroup?`, `dob?`
(ISO-8601, never in the future), `age?` (0–150), `ageAsOfYear?` (1900–2200),
`sex?`, `ethnicity?`, `religion?`, `mobile?`, `nid?`, `spouseMobile?`,
`relativeMobile?`, `relativeRelation?`, `district?`, `fullAddress?`,
`monthlyIncome?`, `pictureUrl?`, `tags?`, `watched?`, `prescriptionImages?`,
`reportImages?`. `tags` caps at 200 entries; the two image galleries cap at
20,000 (`HISTORY_MAX`); every string at 2000 chars.

`UpdatePatientDto` = all of the above optional, **plus** the record fields:

| Field | Shape | Note |
|---|---|---|
| `investigationSummary` | `[{ date, category, test, value }]` | whole-value write (lifetime history arrays and both galleries accept up to 20 000 entries; the old 200 cap rejected a long-term patient's save) |
| `onExaminationSummary` | `[{ date, text }]` | whole-value write |
| `drugHistory` | `string[]` (`"dd/mm/yyyy: Drug — …"`) | Current vs distant-past is derived from the date |
| `familyMembers` | `[{ name, mobile, nid, sex, relation }]` | needs `pt.family` |
| `incompleteRx` | editor snapshot, `null` clears | drives the Incomplete badge in OPD |
| `hmSelectedDrugs` | `string[]` | ticked drugs in the trend chart |
| `hmDrugDates` | `{ [drug]: { sf, upto } }` | **owner only**, display override — never rewrites `drugHistory` |
| `hmSymptomDates` | `{ [complaint]: { sf, upto } }` | **owner only**, display override — never rewrites a prescription |
| `lastRxImageKey` | SHA-256 hex string | fingerprint of the last auto gallery snapshot; travels with `prescriptionImages` |
| `imageThumbs` | `{ [fullImageUrl]: thumbUrl }` | small copies for the two galleries, display-only; travels with `prescriptionImages` / `reportImages`, needs the same `pt.info` |

⚠️ These JSON columns are **merged on the client and written whole on the server.**
A key the client omits is gone. Never "fix up" their contents server-side without
an explicit migration script.

`LinkPatientDto`: `existingId`, `name`, `relation` (`son` / `daughter` / `spouse` /
`father` / `mother` / `brother` / `sister`, expressed as the NEW patient's role
relative to the existing one), plus `mobile?`, `sex?`, `hospitalId?`, `dob?`,
`age?`, `ageAsOfYear?`, `fullAddress?`.

### 5.7 Patient chat & supervising doctors (JWT + WS)

Mounted on `/patients`; access (owner / assistant / assigned supervisor) is
resolved per request inside the service.

| Method | Path | Body |
|---|---|---|
| GET | `/patients/:id/chat` | — returns the newest 500 messages, oldest first |
| POST | `/patients/:id/chat` | `{ body?, attachmentUrl? }` — at least one required; `attachmentUrl` must be `http(s)` (a `javascript:` / `data:` URL is a stored-XSS vector) |
| GET | `/patients/:id/supervisors` | — |
| POST | `/patients/:id/supervisors` | `{ identifier }` — the supervising doctor's registered email or 11-digit mobile |
| DELETE | `/patients/:id/supervisors/:doctorId` | — Also takes away that practice's parked visit for the patient (`supervised-draft`), after the link (19/10/2026) |
| GET | `/supervised` | JWT, **own** — patients other doctors assigned this user to supervise |

### 5.8 Prescriptions — `/prescriptions` (JWT + WS)

| Method | Path | Notes |
|---|---|---|
| POST | `/prescriptions` | `CreatePrescriptionDto`; an assistant needs `rx.savePrint`. **The same prescription sent again is the one on record** (19/10/2026): when this doctor's latest prescription for the patient, from the last 30 minutes, has every field and every line the same, it is answered (201, with `repeat: true` added so the client writes its audit lines once) instead of a second row, and "Your usual" learns nothing from the repeat — a save whose answer was lost on the way back is pressed again, and since 20/10/2026 the doctor app sends it again by itself (`client/src/lib/sendAgain.ts`), so this rule is what keeps those re-sends from being second prescriptions. One save per doctor and patient at a time (an advisory lock), so two copies arriving together are one |
| GET | `/prescriptions?patientId=` | this doctor's prescriptions for that patient only |
| GET | `/prescriptions/:id` | |

`CreatePrescriptionDto`: `patientId` (required), `items` (required), and the
optional string arrays `chiefComplaints`, `previousComplaints`, `history`,
`investigation`, `drugHistory`, `onExamination`, `note`, `plan`,
`provisionalDiagnosis`, `associatedIllness`, `finalDiagnosis`,
`finalDiagnosisNotes`, `advice`, `adviceTest`, plus `followUpNum?`,
`followUpUnit?`, `followUpMandatory?`. Arrays cap at 200 entries.

`finalDiagnosisNotes` (07/12/2026, `manual-final-diagnosis-notes.sql`) holds the
doctor's "Additional information" written beside a Final diagnosis: one
`diagnosis<U+0001>note` string per diagnosis that has one (the shape of
`previousComplaints`). It is a list of its own because `finalDiagnosis` is read by
exact text (statistics, special advice, prescribing alerts). It is part of the
"same prescription sent again" comparison (`repeat.ts`): the same diagnoses with
another note are another prescription. Older rows hold `[]`.

`plan` was added on 2026-09-07 when the sidebar's single "Note / plan" field
became two lists (`manual-prescription-plan.sql`). Rows written before that keep
everything in `note` and have an empty `plan` — nothing was moved across, since
which lines were the plan is a clinical judgement. Both lists are still gated by
the ONE permission key the combined field had, `rx.note`.

`items[]` (`RxItemDto`): `drug`, `dose`, `duration`, `instruction` (all required
strings — `drug` may be empty for a note line or a tapering line), `order?`,
`isNote?`, `sf?` ("Start From", IPD pad), `isCont?` (this line is a `>>>` tapering
continuation of the line above).

`isCont` is **nullable** in storage: `null` means "written before the column
existed" and must not be read as `false`.

A successful create also teaches the prescribing-habit table (§5.14) — awaited, in
a try/catch, **after** the prescription commits, so a habit failure can never roll
back a prescription the doctor has already printed.

### 5.9 Prescription draft — `/prescription-draft` (JWT, own)

Per-user autosave of the editor. `data` is an opaque JSON object; the server
stores and returns it verbatim.

| Method | Path | Body |
|---|---|---|
| GET | `/prescription-draft` | — |
| PUT | `/prescription-draft` | `{ data: {...} }` |
| DELETE | `/prescription-draft` | — |

### 5.10 Print layout — `/prescription-layout` (JWT, own)

| Method | Path | Body |
|---|---|---|
| GET | `/prescription-layout` | — |
| PUT | `/prescription-layout` | partial `UpsertPrescriptionLayoutDto`; the service merges over current/defaults |

Fields: `rxType` (`opd` / `ipd`), `opdLayout` (`single` / `extra`), `unit`
(`in` / `cm`), `totalHeight`, `totalWidth`, `leftMargin`, `rightMargin`,
`headerHeight`, `footerHeight`, `headerSplit`, `headerAlign`
(`left` / `center` / `right`), `headerHtml`, `headerLeftHtml`, `headerRightHtml`,
`footerHtml`, `bodySplit`, `bodyLeftTopMargin`, `bodyRightTopMargin`,
`bodyBottomLine`. HTML blocks cap at 100 000 chars.

`headerHeight` / `footerHeight` are shown as **Top margin** / **Bottom margin**
since 2026-10-07 (the stored names are unchanged). `headerSplit`, `headerAlign`,
`headerHtml`, `headerLeftHtml` and `headerRightHtml` print at the top of the
printable area and `footerHtml` at its foot, under the signature row (both
sanitised on the client).

⚠️ The printed sheet is a legal medical document — test the print preview after
touching anything here.

### 5.11 Templates — `/prescription-templates` (JWT, own)

| Method | Path | Body |
|---|---|---|
| GET | `/prescription-templates?category=` | `opd` / `ipd` / `custom` |
| POST | `/prescription-templates` | `{ category, name, items: [{ drug, dose, duration, instruction, isNote?, generic?, isCont? }], advice?: string[], adviceTest?: string[] }` — `generic` keeps prescribing alerts working for template lines; `advice` / `adviceTest` (≤100 lines of ≤600 chars, kept as typed; the client sends them for OPD templates only) read back as `[]` when never saved |
| PATCH | `/prescription-templates/:id` | `{ name?, items?, advice?, adviceTest? }` — a field not sent is left as it was |
| DELETE | `/prescription-templates/:id` | — |

### 5.12 OPD queue — `/opd` (JWT + WS)

The queue is booked **per Dhaka calendar day**, written `yyyy-mm-dd` (`OpdVisit.queueDate`; 28/10/2026, physician's sheet). A visit can be added for **today or a later day**; a day that has **passed is locked** — the server refuses to add, move or re-time it (400, "A day that has passed cannot be changed."), whatever the client sends. A date that is not a calendar day (`2026-02-30`, `28/10/2026`) is 400 "That is not a day on the calendar.". `manual-opd-queue-date.sql` must be applied **before** the release that reads it.

**Chambers (01/11/2026).** `GET /opd`, `POST /opd`, `GET|PUT /opd/schedule` and `POST /opd/rx-status` act on ONE chamber's queue and schedule: the `X-Chamber` header (an `OpdChamber` id, §5.12b), resolved by the server for the practice (`ChambersService.resolve`) — no header, or the default chamber's id, is the **default chamber** (stored `chamberId: null`, which is every row from before chambers); another practice's chamber, a removed chamber or a made-up id is **404** and nothing is read or written. Tokens, serials and the token-unique index are per chamber (two chambers each have a `T-01` on one day); a day's schedule is per chamber and a day inherits only its OWN chamber's earlier days. `PATCH /opd/:id/status|presence|move` act on the visit wherever it is queued (move reorders within its own chamber and day). Rows carry `chamberId`. `manual-opd-chambers.sql` must be applied **before** the release that reads it.

| Method | Path | Body / Notes |
|---|---|---|
| GET | `/opd` | `?date=yyyy-mm-dd` (default **today**): that day's queue in the order shown — `position` ascending, then arrival; a row an older build wrote with no `queueDate` / `position` is read as the Dhaka day it was created, and listed last. A past day is answered (read only). Each row also carries `pictureUrl` (the patient's picture or `null`) and `padStage` (`history` / `pending` / `null` — how far THIS practice's parked visit for that patient has got today; the draft itself is never sent); `PATCH /opd/:id/move` answers the same rows |
| POST | `/opd` | `{ name, patientId?, phone?, age?, gender?, type?, date? }`; `type` is `New` / `Follow-up` / `Urgent`; `date` is the day to queue for (default today; past → 400). The server allocates the token (per doctor **per queue day**, so every day starts at `T-01`) and the place (`position`, the serial 1, 2, 3 …). A `patientId` still **waiting** in that day's queue with its prescription not yet printed (`rxStatus` null or `incomplete`) is answered with that visit — same token, its own `type`, no second row (19/10/2026: an add whose answer was lost, pressed again). Seen already that day (`done`, or the prescription printed: `rxStatus: complete`), the patient is queued again. The first visit added to a day saves the schedule that day took from an earlier one (see `/opd/schedule`) |
| PATCH | `/opd/:id/move` | `{ direction: "up" \| "down" }` — the patient swaps places with the nearest patient still **waiting** in that direction; a patient already seen keeps their place and cannot be moved (400, "A patient who has been seen cannot be moved."). The first going up or the last going down changes nothing and is not an error. Today or a later day only (past → 400). Answers the day's queue as it now stands, in the order shown. Any row without a place is numbered in the order shown first |
| PATCH | `/opd/:id/status` | `{ status: "waiting" \| "done" }` — **today's** queue only: a later day's patient has not been seen, and a past day keeps what it holds (400, "Only today's queue can be marked seen.") |
| PATCH | `/opd/:id/presence` | `{ present?, criticallyIll?, urgent? }` (booleans, each optional; each changes only itself). `present: true` records the **server's** time in `presentAt` once (pressed again it keeps the first), `present: false` clears it. **Today's** queue only (400, "Only today's queue can be marked present."); another doctor's visit is 404. Answers the visit |
| POST | `/opd/rx-status` | `{ patientId, rxStatus: "incomplete" \| "complete", name?, phone?, age?, gender? }` — upserts **today's** entry for that patient; a visit booked for a later day is never the one marked |
| GET | `/opd/schedule` | `?date=yyyy-mm-dd` (default today) → `{ day, startTime, breakStart, breakEnd, minutesPerPatient, saved }` (`HH:mm`; `breakStart` / `breakEnd` are both set or both `null`). A day with none of its own takes the **latest earlier day's** (`saved: false`), else the pre-set values (18:00, no break, 10 minutes). The serial **times** are worked out from this on the client (`client/src/lib/opdSchedule.ts`) and never stored |
| PUT | `/opd/schedule` | `{ date, startTime, breakStart?, breakEnd?, minutesPerPatient }` — today or a later day (past → 400). `minutesPerPatient` is a whole number from 1 to 120; a break needs both ends and ends after it starts — 400 with the doctor's sentence otherwise (`server/src/opd/schedule.ts`, a copy of the client's `scheduleProblem`; one table of cases in both specs) |

Tokens are `T-01`, `T-02`, … per doctor per **queue day**, derived from the **max** existing
serial of that day inside a transaction so a mid-day deletion cannot make two visits share a
number. A token is not renumbered when the order changes — it is what the patient is called by;
the serial the doctor sees is the place in the day's list. `POST /opd`, `POST /opd/rx-status` and
`PATCH /opd/:id/move` take one advisory lock per doctor, so two writes to one queue never read it at
the same moment.

### 5.12b OPD chambers — `/chambers` (JWT + WS)

A practice's OPD chambers (physician's sheet 28/10/2026, item 8: "Labaid and Ibn Sina have different OPD lists"). Scoped to `@WorkstationDoctorId()`. NOT the profile's `chambers` list (`/users/me`), whose rows are recreated on every profile save. Reading is open to the practice's assistants; every write is the practice OWNER's (an assistant gets 403).

| Method | Path | Body / Notes |
|---|---|---|
| GET | `/chambers` | the practice's live chambers, the default first, then by when added → `[{ id, doctorId, name, address, isDefault, createdAt, updatedAt, removedAt: null }]`. If the practice has none, the default is made first (under a lock, once): "Main chamber", with the address of the doctor's first profile chamber, copied once and never written over |
| POST | `/chambers` | `{ name, address? }` (name 1–120, address up to 500) → the chamber. Owner only |
| PATCH | `/chambers/:id` | `{ name?, address? }` — rename / edit the address (a blank name is 400). `404` for a chamber not this practice's or removed. Owner only |
| DELETE | `/chambers/:id` | **soft** removal (`removedAt`; the row and its visits stay) → `{ id }`. The default chamber cannot be removed (400: it holds the OPD list from before chambers). Owner only |
| GET | `/chambers/:id/layout` | the chamber's own prescription print settings (OPD only) → `{ chamberId, layout }`, `layout: null` when it has none — the doctor's own `/prescription-layout` prints then |
| PUT | `/chambers/:id/layout` | `UpsertPrescriptionLayoutDto` (partial, as `/prescription-layout`) — saved over the chamber's own settings, or the first time over the practice doctor's current ones → `{ chamberId, layout }`. Owner only |
| DELETE | `/chambers/:id/layout` | back to the doctor's own settings for this chamber (the settings row is removed) → `{ chamberId, layout: null }`. Owner only |
### 5.12b SMS to a day's queue, and the SMS wallet — `/opd/sms`, `/sms` (JWT + WS) (2026-11-01)

The appointment SMS to every patient of a day (physician's sheet, 28/10/2026). Built **server-side** (`server/src/sms/appointment-message.ts`, both languages in one module) from the patient's name in the queue, the practice doctor's profile name, a chamber address from the doctor's profile (Settings → Profile → Chambers), and the serial's time — the Print Queue's: the day's queue in the order shown and `slotTimes` over `GET /opd/schedule` (`server/src/opd/schedule.ts`, a copy of the client's). Counted as the provider counts (`server/src/sms/segments.ts`: GSM-7 160 / 153 per part, any Bangla → UCS-2 70 / 67 per part); **1 SMS off the balance per message counted**. `cost`, `costPerSegment`, `balance` and `charged` are numbers of SMS (they were taka until 23/12/2026, when 1 SMS was 1 taka; it is now 0.50). The wallet is the PRACTICE doctor's (`@WorkstationDoctorId()`), a whole number of SMS, never below 0; every change is one `SmsLedger` row in the same transaction, under the wallet's row lock (`ROW_LOCK_TX`). `manual-sms-wallet.sql` must be applied **before** the release that reads it.

| Method | Path | Body / Notes |
|---|---|---|
| POST | `/opd/sms/preview` | `{ date, language: "en" \| "bn" }`, and the `X-Chamber` header as on every OPD call (resolved by `ChambersService.resolve`: none = the default chamber; another practice's or a removed one = 404) — the queue, the schedule and the place named are THAT chamber's. Sends nothing, charges nothing. Today or a later day only (past → 400 "SMS cannot be sent for a day that has passed."; an empty day → 400 "No one is in this day's queue."). → `{ day, language, doctorName, chamber: { id, name, address, text }, problems: string[], rows: [{ visitId, serial, name, mobile, minutes, message, encoding, segments, skip }], recipients, segments, cost, costPerSegment, balance, gatewayConfigured, canSend, signature }`. A row is **skipped** (with `skip` in words) when its number is missing or not a Bangladeshi mobile (`normaliseBdMobile` — never guessed), its serial time is past midnight, or the patient was already seen (`done`, or `rxStatus: complete`). `problems` says what stops every message (no name in the profile; the chamber has neither a name nor an address). The message's title is from the queue row's recorded sex — জনাব / জনাবা, Mr. / Ms., none when not recorded — and a Bangla message's time is wholly Bangla |
| POST | `/opd/sms/send` | `{ date, language, previewSignature, confirmRepeat? }` + `X-Chamber` (as above) — refused before anything is reserved when: the day has passed (400), a `problem` stands (400), the gateway is not configured (**503**, `code: SMS_NOT_CONFIGURED`, "SMS gateway is not configured…" — in dev it would only log), nobody can be sent one (400), the queue or a message changed since the preview (409, `code: SMS_CHANGED`), a send of the same day and language is running (409, `SMS_SENDING`), a patient was sent this same message within 30 minutes and `confirmRepeat` is not `true` (409, `SMS_REPEAT`), the balance is short (400, `SMS_BALANCE`, "Not enough SMS balance."). Otherwise the cost is **reserved** (ledger `send`), each message sent one at a time, and what did not go is **refunded** (ledger `refund`). → `{ jobId, day, language, results: [{ visitId, serial, name, mobile, message, segments, status: "sent" \| "failed" \| "skipped", detail }], sent, failed, skipped, charged, balance }`. One job per (doctor, chamber, day, language), decided under an advisory lock. An assistant may preview and send (the queue is open to every assistant, `opd.addPatient`); the practice's wallet pays |
| GET | `/sms/wallet` | `{ balance }` (SMS) — anyone at the workstation; answers when the account is off |
| GET | `/sms/ledger` | the last 50 ledger rows `{ id, delta, reason: send \| refund \| topup \| adjust, ref, note, createdAt }`, newest first — **the doctor only** (an assistant → 403) |
| GET | `/sms/payment-requests` | the doctor's last 50 requests, newest first — the doctor only |
| POST | `/sms/payment-requests` | `{ kind: "sms" \| "renew", quantity?, amount?, note? }` — the doctor only. `sms` needs `quantity` (SMS to buy, a whole number ≥ 1); for `renew` — the doctor's MONTHLY subscription — `quantity` is the optional number of months; `amount` is what the doctor says they pay, in taka, as typed. The request goes to the admin. Kept for the requests still waiting; since 23/12/2026 the doctor's screen pays online instead (§5.12e). → the request, `status: "pending"` |

### 5.12c Payment requests (admin) — `/admin/payment-requests` (JWT + admin)

| Method | Path | Body / Notes |
|---|---|---|
| GET | `/admin/payment-requests` | optional `?status=pending\|credited\|rejected`; each row with `doctor { id, name, displayName, email, mobile }` and the wallet `balance` |
| PATCH | `/admin/payment-requests/:id/credit` | `{ credit?, note? }` — one transaction under the request's row lock: a `sms` request credits `credit` (default: its `quantity`) SMS to the doctor's wallet with a ledger `topup` line; a `renew` request (monthly subscription) is only marked — the app changes no subscription. Then `status: "credited"`. A request no longer pending → 409, so pressed twice it credits once |
| PATCH | `/admin/payment-requests/:id/reject` | `{ note? }` → `status: "rejected"`; not pending → 409 |

### 5.12e Online payment and the subscription — `/payments` (JWT + WS), `/admin/payments` (JWT + admin) (2026-12-23)

The monthly subscription and SMS, paid through EPS (owner, sheet of 11/12/2026 and answers of 23/12/2026). Rules: [`rules/sms-and-payment.md`](rules/sms-and-payment.md). `manual-online-payment.sql` must be applied **before** the release that reads it. ⚠️ No real EPS call has ever been made.

`subscription` below is worked out by `server/src/payments/subscription.ts`: `state` is `free` (the Free mark), `none` (no end day recorded), `active`, `grace` (days 1–5 after the end day, Dhaka; `graceDaysLeft` 5…1) or `off` (day 6 on).

| Method | Path | Body / Notes |
|---|---|---|
| GET | `/payments/summary` | anyone at the workstation, an off account too → `{ gatewayConfigured, isOwner, freeAccess, monthlyFee: number \| null, subscription: { state, endsOn: "yyyy-mm-dd" \| null, daysPast, graceDaysLeft }, smsBalance, smsPerTaka: 2, graceDays: 5 }` |
| POST | `/payments/checkout` | the doctor only (an assistant → 403), an off account too. `{ kind: "renew", months: 1..12 }` — the amount is the fee × months, worked out by the SERVER; `{ kind: "sms", amount: 1..1000000 }` (whole taka) — buys `amount × 2` SMS → **201** `{ id, redirectUrl }`: send the browser there. 400 `NO_FEE_SET`, `FREE_ACCOUNT` (renew only), `NO_MOBILE` (the gateway requires a number and none is made up). **503** `PAYMENT_NOT_CONFIGURED` while any `EPS_*`, `PUBLIC_URL` or `CLIENT_URL` is empty — nothing is recorded. **502** `PAYMENT_GATEWAY` when the gateway opened no payment page; the payment is recorded as failed |
| GET | `/payments/:id` | the doctor only; another practice's → 404 → `{ id, kind, months, sms, amount, status: "pending" \| "paid" \| "failed" \| "cancelled", failReason, paidAt, endsOn }` (`endsOn`: the end day a paid renewal reached, else null). Unless it is already paid, the gateway is asked first and a payment that was made is applied — so a lost return is recovered here |
| GET | `/payments/return/:outcome/:id` | **PUBLIC**: the gateway sends the doctor's browser here (`success` \| `fail` \| `cancel`, and OUR payment id). The query string is not read; the server asks the gateway itself, applies the answer, then **302** → `CLIENT_URL/settings/payment?payment=<id>` (`payment=unknown` for an id that does not exist) |
| GET | `/admin/payments` | optional `?status=`; the latest 200 `Payment` rows, newest first, each with `doctor { id, name, displayName, email, mobile } \| null` |
| POST | `/admin/payments/:id/recheck` | asks the gateway again about a payment that is not paid, and applies it if it was; **200** with the row exactly as the list gives it. 404 unknown; 503 `PAYMENT_NOT_CONFIGURED` |

### 5.12d Statistics — `/statistics` (JWT + WS) (physician's sheet 11/11/2026)

Settings → Statistics. **Read only**, no migration: it counts the practice's OPD queue rows (`OpdVisit`) and saved prescriptions. Scoped to `@WorkstationDoctorId()`; open to the practice's assistants (physician's decision) — they read the practice's numbers. A visit is **seen** when it is Completed in the queue: Done pressed OR `rxStatus = 'complete'` (the same rule as the Completed card, `client/src/lib/opdPresence.ts#isCompleted`). A visit's day is `queueDate`, else the Dhaka day its `createdAt` falls on. `chamber` (visits only) is a claim resolved by `ChambersService.resolve`: absent / empty / `all` = every chamber of the practice ("All chamber total"); the default chamber's own id = the default chamber (visits stored with no chamber); another live chamber of this practice = that one; another practice's, a removed one or a made-up id = **404**, never the total in its place; two values (`?chamber=a&chamber=b`) = 400.

| Method | Path | Body / Notes |
|---|---|---|
| GET | `/statistics/visits/days` | `?month=yyyy-mm&chamber=` (month defaults to the current Dhaka month; anything else is 400 `Choose a month written like 2026-11.`) → `{ month, days: [{ day: "yyyy-mm-dd", total, seen }] }` — EVERY day of the month, 0 and 0 where nobody was booked. `total` = every queue row of the day (the Total Serial card), `seen` as above |
| GET | `/statistics/visits/months` | `?year=yyyy&chamber=` (year defaults to the current Dhaka year; 1900–2200, else 400) → `{ year, months: [{ month: "yyyy-mm", total, seen }] }` — all twelve months |
| GET | `/statistics/visits/overall` | `?chamber=` → `{ totalVisits, averageMonthly, averageDaily, thisMonth, previousMonth, firstSeenDay, days, months, today }` (`today` = the Dhaka day it was counted on; the screen names "this month" / "previous month" from it, not from a PC clock). `totalVisits` = seen visits since the first one; `thisMonth` = seen this Dhaka month up to today; `previousMonth` = seen last calendar month. **Calendar averages** (physician, 11/11/2026): `averageDaily` = seen ÷ every day from the first seen visit to today (`days`), `averageMonthly` = seen ÷ every month from that visit's month to this one, this one included (`months`); one decimal place. Nobody seen → counts 0, averages and `firstSeenDay` `null` |
| GET | `/statistics/diseases` | → `{ diagnoses: [{ name, patients }] }` — every final diagnosis written on this practice's prescriptions with the number of DIFFERENT patients who have it (a patient on five prescriptions is one), most patients first then A to Z. Two writings are one only when they differ in capitals and spacing (`DM` / `dm`); `DM` and `Diabetes mellitus` are two. `name` is the newest wording, trimmed, otherwise as written. A prescription holds no chamber, so there is no `chamber` here |

### 5.12e Another practice's patient, opened with the patient's own code — `/patient-access` (JWT + WS) (physician's sheet 16/11/2026)

A doctor types the patient's mobile, the patient's phone receives a code, the doctor enters it: only then does the patient open for that practice — for good, as a supervising doctor's does (`server/src/patients/reach.ts`: own, supervising, or opened by code). Needs `prisma/manual-admin-settings-and-patient-access.sql` applied **before** the release (two tables and two `User` columns). The practice is `@WorkstationDoctorId()` — an assistant at the desk asks for the doctor; no permission key. The text goes through `SmsService` (the SMS gateway), is not charged to the wallet, and is **refused with 503 `SMS_NOT_CONFIGURED` before anything is stored** when the gateway is not set up (an unconfigured gateway would log the code and answer "sent"). Never in any answer: the code. Stored: only an HMAC of (patient, practice, code).

| Method | Path | Body / Notes |
|---|---|---|
| GET | `/patient-access/search?mobile=` | **20/min.** The patients of OTHER practices on that number (accepted as `01…`, `8801…`, `+8801…`; anything else 400 "Enter the patient's mobile number…") → `{ isolated, patients: [{ id, name, sex, age }] }` — only enough to tell family members on one phone apart (`age` worked out as the client does: DOB, else the manual age ticked up a year at a time); never the record, the address, the number, or whose patient it is. Not listed: the practice's own, supervised and already-opened patients; the patients of an ISOLATED practice; and nothing at all (`isolated: true`, `[]`) for an isolated practice. A patient with no owner (their doctor's account was deleted) is listed — the code is how they are claimed. At most 20, newest first |
| POST | `/patient-access/:patientId/code` | **10/min.** Texts a 6-digit code to the PATIENT'S number (never the doctor's) → `{ sentTo: "017*****678", expiresInSeconds: 600, resendAfterSeconds: 60 }`. 404 unknown / isolated owner's patient; 403 isolated practice; 409 already open; 422 the patient's number cannot receive a text (not a Bangladeshi mobile — never guessed); 503 `SMS_NOT_CONFIGURED`; 502 `SMS_FAILED` (the gateway refused — the code that never arrived is removed); 429 `CODE_COOLDOWN` (`retryInSeconds`; the same practice asks again no sooner than 60 s — read under an advisory lock, so two presses at once send one text) or 429 `CODE_LIMIT` (5 codes to one patient's phone in an hour, all practices together). A new code replaces this practice's earlier unused ones |
| POST | `/patient-access/:patientId/verify` | **20/min.** `{ code }` (a string ≤ 32; six digits, spaces ignored) → `{ ok: true, patientId }` and the patient now opens for this practice. Wrong → 400 `WRONG_CODE` with `triesLeft` (a malformed code is 400 too and costs no try); no live code (never asked, expired after 10 minutes, already used) → 400 `CODE_EXPIRED`; the 5th wrong try ends the code — the next, even the right one, is 429 `CODE_LOCKED`. The try is claimed atomically, so a burst of guesses counts five times, not more. Entering it for a patient that is already open is 200 (idempotent) |

**Isolation closes it in the query**, not at the door: a grant counts only while neither the practice holding it nor the patient's owner is isolated (`patientReachWhere`), so switching `isolated` on in the admin closes access already given and switching it off opens it again. What the practice then does is what a supervising doctor does — reads the patient, prescribes under its OWN `doctorId`, never sees the owner's prescriptions, cannot change the owner's record or delete the patient — and it is NOT in the owner's patient chat (`PatientSupervisor` only).

### 5.13 IPD — `/ipd` (JWT + WS)

| Method | Path | Body / Notes |
|---|---|---|
| GET | `/ipd` | the practice's admissions |
| POST | `/ipd` | `CreateAdmissionDto`. A `patientId` must be a patient this practice can reach (owner or supervising doctor) — otherwise 404, and nothing is admitted (18/10/2026). The doctor app always sends one: an admission is made from a patient chosen by mobile number |
| PATCH | `/ipd/:id` | `UpdateAdmissionDto` |
| PATCH | `/ipd/:id/status` | `{ status: "Stable" \| "Observation" \| "Critical" \| "Discharge" }` |
| GET | `/ipd/:id/events` | admission feed, oldest first |
| POST | `/ipd/:id/events` | `{ note, reportUrl? }` — attributed to the signed-in user, not the workstation doctor; `role` is set by the server from the workstation ("Assistant" for an assistant), a body `role` is ignored |

`CreateAdmissionDto`: `bed`, `name` (required), `patientId?`, `hospitalId?`,
`roomNo?`, `wardNo?`, `wardId?`, `floorBuilding?`, `mobile?` (11 digits),
`diagnosis?`, `status?`.

`UpdateAdmissionDto` adds `age?` (0–150), `sex?` and `clinical?` (an object:
`chiefComplaints` — displayed as "Sign" — `symptoms`, `investigation`,
`procedure`, `followUp`, `plan`, `adviceTests`, `rxItems`).

`wardId` is validated against the doctor's **own** wards and the ward's real name
is written back into `wardNo`; an unknown id is refused, never silently dropped.
`null` clears the link.

⚠️ **`clinical` is replaced wholesale.** A key the client omits is deleted, with no
error and nothing in the feed. The client builds the payload with
`mergeIpdClinical`; the server keeps `preserveAnalogueSheets` as a backstop for
stale tabs. There is no version check yet, so two writers can clobber each other —
**new per-admission data gets its own route rather than riding this PATCH.**

#### Analogue (paper) order sheet

The ward's own paper order sheet, photographed into the admission. Per-page routes
on purpose — each re-reads the admission inside a transaction, touches one entry,
and passes every other `clinical` key through.

| Method | Path | Body / Notes |
|---|---|---|
| POST | `/ipd/:id/analogue` | `{ sheets: [{ url, thumbUrl?, label? }] }`, 1–20 per call. Saved the moment they upload |
| PATCH | `/ipd/:id/analogue/:sheetId` | `{ label }` — an empty string clears the label, which is a real edit |
| DELETE | `/ipd/:id/analogue/:sheetId` | **soft** remove: sets `removedAt` / `removedBy`, nothing leaves disk |
| POST | `/ipd/:id/analogue/:sheetId/restore` | undo a soft removal |

Stored entry: `{ id, url, thumbUrl?, addedAt, addedBy?, label?, removedAt?, removedBy? }`.
**`id` and `addedAt` are assigned by the server** — a ward PC's clock is not
something a clinical timestamp may depend on. The list cannot be reordered: its
order is the chronology of the round. Every operation files an `IpdEvent` in the
same transaction, attributed to the person who acted.

### 5.14 Prescribing habits — `/rx-habits` (JWT + WS)

The ℞ pad's "your usual" suggestions, learned from this doctor's own completed
prescriptions.

| Method | Path | Notes |
|---|---|---|
| GET | `/rx-habits?q=` | `q` needs ≥2 chars; prefix match on the normalised medicine key |
| GET | `/rx-habits/all?for=ipd` | The "Add Bulk Medicine" list: every medicine this doctor has a visible habit for, one row each. See below. `?for=ipd` (the IPD sheet's box, 24/11/2026) lists first what this doctor ordered on the WARD — read from the practice's admissions' `clinical.rxItems`, most admissions first, usual instruction = the one written for the most admissions, ids `ipd:<drugKey>` — then the other OPD medicines; a medicine in both is listed once with its ward instruction; same shape, generic from the catalogue |
| PATCH | `/rx-habits/:id` | `{ hidden?, pinned? }` |

The response of `?q=` is grouped per medicine, not flat:

```ts
{
  drugKey, drugLabel,
  generic?,          // from the medicines catalogue — a SAFETY field: alert rules
                     // are written against generics while the ℞ line carries the brand
  items: [{ id, drugLabel, dose, food, duration, contLines, patientCount, lastUsedAt, pinned }],
  hidden: HabitItem[],   // so "N hidden — show" can restore them
  hiddenCount: number
}[]
```

Caps: ≤3 suggestions per medicine, ≤4 medicines per response, ≤20 hidden rows
returned per medicine (`hiddenCount` is the true number).

`GET /rx-habits/all` (2026-10-13) is not a search and takes no query. It returns
one row per medicine — the row `?q=` would offer first for it (pinned, then most
patients, then most recent), with hidden rows left out before that choice, so a
medicine whose doses are all hidden is not listed:

```ts
{
  medicines: [{ id, drugKey, drugLabel, generic?, dose, food, duration, contLines, patientCount, lastUsedAt,
                 recent: [{ id, dose, food, duration, contLines, patientCount, lastUsedAt }] }],
  truncated: boolean,  // the doctor has more than 2,000; the most used are returned
  unreadable: number   // medicines left out because their row could not be read
}
```

Ordered most patients first. `generic` is looked up as above. `recent` (15/10/2026,
the box's ▼) is the doctor's last three instructions for that medicine, newest
first, from the same rows (`hidden = false`, this doctor only); an instruction
whose `contLines` cannot be read is left out of it, the medicine is not. A
client that does not read it loses nothing — the medicine's own row is chosen
as before. ⚠️ **Unlike `?q=`,
a failure here is a 500, not an empty list** — the box that reads it was opened
on purpose and has to be able to say "could not be loaded". **That includes a
failed generic lookup**: `?q=` returns its suggestions without a generic,
because the ℞ pad has a second — partial — source for it, the medicine results
loaded for what was typed; this box has no second source, and a medicine offered without the generic the
catalogue holds for it goes onto the pad with its prescribing warning switched
off. A medicine the catalogue does not list simply has no `generic`. Read-only:
nothing is written or logged. An assistant in the workstation may read it with
no permission key, as with `?q=`; the key that matters (`rx.medicines`) is the
℞ pad's.

⚠️ **There is no DELETE route** — "deleting" a suggestion sets `hidden`, and the
prescription it was learned from stays byte-identical. `patientCount` is **distinct
patients**, not prescriptions. Nothing here is ever written back to
`Prescription` / `PrescriptionItem`, and the table is rebuildable with
`node server/scripts/rebuild-rx-habits.js`.

### 5.14b Learned phrases — `/doctor-phrases` (JWT + WS)

The free-text sibling of `/rx-habits`: the ADVICE lines and the free-typed ℞
note lines this doctor has written before, offered back as they type.

| Method | Path | Notes |
|---|---|---|
| GET | `/doctor-phrases?source=&q=` | `source` is `advice` or `rxNote`; an unknown source returns `[]`, not 400 — this feeds a dropdown while the doctor types. Blank `q` returns their most-used lines. Ordered by `patientCount` desc. At most 8 for `rxNote` (the ℞ note dropdown); for `advice` at most 1000 — the Advice popup offers every line the doctor wrote (physician, 31/10/2026). |
| PATCH | `/doctor-phrases/:id` | `{ hidden }` |

Scoped by `@WorkstationDoctorId()` — an assistant sees the doctor they are
assisting; **no doctor ever sees another's phrases**.

⚠️ Same rules as `/rx-habits`, and for the same reasons. **No DELETE route** —
"deleting" sets `hidden`, and a later save never un-hides it. `patientCount` is
**distinct patients**, not prescriptions. Only COMPLETED prescriptions teach
(drafts and "Save to complete later" never do). Nothing here is written back to
`Prescription` / `PrescriptionItem`, and the table is rebuildable with
`node server/scripts/rebuild-doctor-phrases.js`.

### 5.14c Special drug advice — `/drug-advice` (JWT + WS)

The doctor's OWN standing advice for a medicine, written in the ℞ pad's •••
box (2026-09-24), or for a final diagnosis, written in the ••• beside a Final
diagnosis line (15/10/2026). Not learned — every line is typed by the doctor.

| Method | Path | Notes |
|---|---|---|
| GET | `/drug-advice` | Every advice of the workstation doctor that still has lines: `[{ id, scope, key, label, lines, updatedAt }]`. |
| PUT | `/drug-advice` | `SaveDrugAdviceDto { scope: "medicine" \| "generic" \| "diagnosis", label, lines[] }` — replaces the lines for that key (upsert). An empty `lines` clears it. Blank `label` → 400. Assistant needs `rx.advice` (403 otherwise). |

`key` is computed on the server: scope `medicine` → `normaliseDrugKey(label)`
(strength INCLUDED — Napa 500 and Napa 665 are two medicines); scope `generic`
→ the generic name folded for case and spacing only; scope `diagnosis` → the
final diagnosis folded for case and spacing only (`Pregnant` = ` pregnant `,
never `Pregnant 32 weeks`). Scoped by
`@WorkstationDoctorId()` — **no doctor ever sees another's advice**. Nothing
here touches `Prescription`: the client copies the ticked lines into the
visit's Advice section, and `Prescription.advice` stays the record of what
printed. Table: `manual-drug-advice.sql`.

### 5.14d Personal patient notes — `/patient-notes` (JWT + WS)

"My Personal Note for This Patient" (2026-09-24). **Private to the signed-in
user.**

| Method | Path | Notes |
|---|---|---|
| GET | `/patient-notes/:patientId` | `{ note: { patientInfo, html, updatedAt } \| null, shared, blocks: [{ id, mine, earlier, anonymous, authorName, writtenAt, html }] }`, oldest first. `shared` is the CALLER's own tick. Another user's writing is included only while BOTH have ticked; its `html` comes without the text marked sensitive (removed on the server), and an entry left with no words is not sent. An anonymous entry has `authorName` and `writtenAt` null. `earlier` = the note written before entries (`note.html`). |
| PUT | `/patient-notes/:patientId/sharing` | `{ shared: boolean }` → `{ shared }` — the CALLER's own tick for this patient (physician, 30/12/2026). Table `PatientNoteShare`, `manual-patient-note-entries.sql`. |
| PUT | `/patient-notes/:patientId/entries/:entryId` | `SaveNoteEntryDto { html (≤200k), anonymous?, patientInfo }` → one block. `entryId` is a UUID made by the browser, so a repeated send is one entry. Creates it, or changes the caller's own `html`; `anonymous` and the time are set at creation only. Another user's id or another patient's is `404`. Table `PatientNoteEntry`. |
| PUT | `/patient-notes/:patientId` | `SavePatientNoteDto { html (≤200k), patientInfo { name?, age?, sex?, address?, mobile? } }` — upsert of the note written before entries (still edited in place). `patientInfo` is stored only when the row is first created. |

⚠️ The note is keyed by `@CurrentUser().id`, **never** `@WorkstationDoctorId()`:
an assistant or supervising doctor reads and writes their own note, never the
owner's, and vice versa. The workstation doctor is used only to prove the
patient is reachable (`PatientsService.get` → 404 otherwise). No permission key,
and nothing is written to the activity feed. Table: `manual-doctor-patient-note.sql`.

### 5.14e Revision Notes — `/revision-notes` (JWT)

"Revision Notes" (physician's sheet, 18/10/2026, item 4): the signed-in user's
own notebook, written like a Word page, printed and searched in the app.

| Method | Path | Notes |
|---|---|---|
| GET | `/revision-notes?expectedUserId=` | `{ note: { html, updatedAt } \| null }` — the CALLER's own notebook. `expectedUserId` is the user the page is for; anyone but `@CurrentUser().id` → **409** `{ message, code: "SIGNED_IN_USER_CHANGED" }`, and no notebook is read or sent. Absent (a page from before 18/10/2026's fix) → answered as before. |
| PUT | `/revision-notes` | `SaveRevisionNoteDto { html (≤2,000,000 characters — Bangla at 3 bytes each still fits the 8 MB body limit), baseUpdatedAt (ISO 8601 \| null), expectedUserId (string ≤64) }` → `{ html, updatedAt }`. `baseUpdatedAt` is the `updatedAt` of the copy the save was written from (`null` when the writer saw none). Any other copy → **409**, nothing written. `expectedUserId` is the user the page believes is signed in — whose notebook the text is; anyone but `@CurrentUser().id` → **409** `{ message, code: "SIGNED_IN_USER_CHANGED" }`, checked before anything is read, nothing written. Absent or null → **409** with no `code`, "This page is from before an update. Copy what you typed, reload the page, then paste it back. Do not press "Show that version" — it would replace what you typed.", nothing written. |

⚠️ Keyed by `@CurrentUser().id` and nothing else — no workstation, no permission
key: an assistant has their own notebook and never reads the doctor's, also with
`X-Workstation` set to the doctor. The stale-copy check and the write are one
conditional `UPDATE … WHERE updatedAt = base`, so a save landing in between is
refused too. Not logged to the activity feed; holds no patient data by design.
Table: `manual-revision-notes.sql` (applied 2026-10-18).

⚠️ `expectedUserId` closes a leak between two tabs of one browser, which share
one login cookie: a tab still showing doctor 1 sent its autosave (or its flush
of held text) under doctor 2's session, and where doctor 2 had no notebook yet
the stale-copy check had nothing to refuse — doctor 1's private text became
doctor 2's notebook (release review, 18/10/2026). The check is on the server so
it does not depend on the page; the client shows the refusal by its `code`
(never "Show that version") and keeps the typing. The READ carries the same
check: coming back to the tab after that refusal, the page asked for its
notebook under doctor 2's session and was answered with doctor 2's — shown
under "only you can see it", and offered in place of doctor 1's held typing
(release review of a2d7b93). An assistant names their OWN id, also inside a
doctor's workstation — naming the workstation's doctor is refused like any
other.

**Why a missing id is a 409 and not a 400:** a tab keeps the build it was
loaded with until a full reload (tabs switch by `history.pushState`). The build
before this check sends no `expectedUserId`; to a 400 it answers with its own
sentence and stops saving, and a reload throws away what was typed since the
deploy. A 409's message it shows as written, keeping the typing — so the
sentence says to copy it before reloading. A read from that build (no
parameter) is answered as before; its cross-tab read is not covered.

### 5.15 Medicines — `/medicines` (JWT)

| Method | Path | Notes |
|---|---|---|
| GET | `/medicines/search?q=` | ≥2 chars, max 10 hits |
| GET | `/medicines/generics?q=` | the ℞ pad's `#para`: `string[]`, each generic whose name holds `q` once, those starting with it first, ≤20 |
| GET | `/medicines/brands?generic=&company=` | `#generic#company`: brands of EXACTLY that generic (case ignored) whose company holds `company`, ≤100; `[]` unless both are given |
| POST | `/medicines/by-brand` | `{ words: string[] }` (≤100, each ≤100 chars) → the chart's rows for those brands; a read, `200` |

`search` → `{ id, brandName, genericName, dosageForm, strength, company, priceRaw }[]`,
ranked brand-prefix → brand-contains → generic-prefix → generic-contains, then by
dosage form.

`by-brand` (2026-10-14) → `{ rows: { brandName, genericName, dosageForm, strength, priceRaw }[] }` (`genericName` added 02/11/2026 for Drug history's generic names — additive):
every row whose brand's FIRST WORD is one of `words` (lower case; asked once
each), ordered brand, form, strength. It feeds the "Total monthly approximate
cost" box on the prescription header, and the generic names of the Drug history
modal and the Records page (`client/src/lib/drugHistoryGeneric.ts`): the client sends the first word of each
brand on the ℞ pad, decides which row IS each line's medicine by its own
comparison (`client/src/lib/medicineKey.ts#sameMedicine` — form and strength
included, so Sergel 20 mg is never priced as Sergel 40 mg), and reads `priceRaw`
itself (`client/src/lib/monthlyCost.ts`). The query is the one the generic
lookup of `rx-habits` uses (`server/src/medicines/catalogue.ts`): an equality on
the brand's first word, never a pattern. JWT only, no workstation — the chart is
not practice data. A failed lookup is a `500`, never an empty list.

⚠️ Backed by a raw Postgres table `medicines` that is **not in `schema.prisma`** —
queried with parameterised `$queryRaw`. Don't look for a Prisma model, and keep any
new query bound.

### 5.16 Activity feed — `/activity` (JWT + WS)

| Method | Path | Notes |
|---|---|---|
| GET | `/activity?limit=&patientId=` | shared per practice, newest first |
| POST | `/activity` | `{ section, detail, patientName?, patientId?, action?, imageUrl? }` |

`section` ≤60 chars, **`detail` ≤400 chars** — trim doctor-typed free text before
interpolating, or the whole log call 400s. `action` is `added` / `saved`.
`imageUrl` must be `http(s)`.

This is the doctor-facing audit trail behind "Notifications, Chats & Reports". When
you add a feature that records clinical input, log it here.

### 5.17 Research — `/research` (JWT, own)

| Method | Path | Notes |
|---|---|---|
| GET | `/research/patients?q=` | cohort search across the signed-in user's own patients; diagnoses come from their own prescriptions only |

### 5.18 Device mirroring — `/mirror` (JWT, own)

| Method | Path | Notes |
|---|---|---|
| GET | `/mirror/stream` | **SSE**. The first event is `{ type: "hello", payload: { connId } }` |
| POST | `/mirror/publish` | `{ connId, type, payload }` → `{ ok: true }`; fanned out to the user's *other* devices |

In-memory fan-out, scoped to one user — a user only ever mirrors their own
sessions. The stream sets `X-Accel-Buffering: no`; without it nginx buffers the
response in production and mirroring "stops working". Keep that header on any new
SSE route.

### 5.19 Uploads — `/uploads` (the POST is **public**, opening a file is not)

| Method | Path | Notes |
|---|---|---|
| POST | `/uploads/image` | `multipart/form-data`, field name `file` → `{ url }` |

**Opening a file — `GET /uploads/<name>`, outside `/api` — needs a session (2026-12-29).**
The `mhs_files` cookie, or `mhs_at`; without one a file that exists answers `401`
(`no-store`) and a plain name that is not on the disk `404`. A suspended, rejected or
removed account is refused. It is a sign-in check, **not** a per-patient one: any
signed-in user holding a file's address can open it. A caller that reads the bytes
sends its cookies (`credentials: "include"`). Served `Cache-Control: private,
max-age=31536000, immutable`. Rule: [`rules/uploads.md`](rules/uploads.md).

The POST is public on purpose: the registration flow uploads NID, certificate and profile
images **before any account exists**, so no JWT guard can apply. Abuse is bounded by
the global throttler, the 8 MB limit and a magic-byte check (iPhone report photos
are routinely 3–8 MB, so the limit is deliberately not lower).

**One part, named `file` (2026-10-16).** A text field is refused with `400`
(`limits.fields: 0`): the one caller sends none, and the multer advisories this
public route was exposed to are carried in text fields' names. `413` over 8 MB;
`400` for no file, a file under another field name, or a file that is not an
accepted image — never `500` for a malformed request
(`server/src/uploads/multer-error.filter.ts`; held in
`server/test/uploads.int-spec.ts`).

**Accepted formats (2026-09-20): JPEG, PNG, GIF, BMP, WEBP, AVIF, HEIC/HEIF, TIFF.**
Decided by the file's own signature — the multipart `Content-Type` is not consulted
at all (it is caller-supplied, and a HEIC picked on Windows arrives as
`application/octet-stream`). The stored filename's extension is derived from the
same bytes, because it is what `express.static` serves the `Content-Type` from.
**SVG and PDF are refused**: an SVG carries script and stored images render inline,
and a PDF is not an image. The client converts HEIC and TIFF to JPEG before upload
(`client/src/lib/decodeImage.ts`), so one reaching this route is a browser that
could not. `400` names every accepted format. The returned URL is absolute, built from `PUBLIC_URL`, and
the file is served from the API's own disk at `/uploads/<name>`; hosted URLs are
stored in the DB, never base64.

**`503` when `PUBLIC_URL` is localhost** (2026-09-20). That URL is written into a
patient's record verbatim and development used the live database until 2026-12-23, so an upload
from a developer's laptop used to put `http://localhost:4000/uploads/…` into
doctors' real records — unopenable anywhere else, showing as "Did not load" with
`ERR_CONNECTION_REFUSED` on the live site, and invisible to the developer who
created it. The upload is now refused **before the file is written**. Opt in with
`ALLOW_LOCALHOST_UPLOAD_URLS=true` only for a database that is genuinely local.
Pinned in `src/uploads/upload.service.spec.ts`; repair tool:
`server/scripts/repair-localhost-image-urls.js`.

### 5.20 Health — `/health` (**public**)

| Method | Path | Answer |
|---|---|---|
| GET | `/health` | `200 { status: "ok", database: "ok" }`; `503 { status: "error", database: "unreachable" }` when the database gives no answer within 3 s |

For an uptime monitor. It never says why: the reason is in the server's log
([`server-architecture.md`](rules/server-architecture.md)).

---

## 6. Environment variables

| Variable | Used for |
|---|---|
| `DATABASE_URL` | PostgreSQL (development: the local container on `127.0.0.1:5546`) |
| `JWT_SECRET` | access tokens — **must** be ≥32 random chars in production or boot fails |
| `NID_KEY` | the encrypted copy of every NID (32 random bytes, base64); empty = no copy is kept |
| `PORT` | default `4000` |
| `NODE_ENV` | enables HSTS, secure cookies, and the JWT-secret check |
| `CORS_ORIGIN` | comma-separated allowed origins |
| `COOKIE_SECURE`, `COOKIE_SAMESITE`, `COOKIE_DOMAIN` | cookie flags for cross-domain deployments |
| `PUBLIC_URL` | base of the URLs returned by `/uploads/image`. A localhost value **refuses every upload** — see 5.19 |
| `ALLOW_LOCALHOST_UPLOAD_URLS` | `true` lifts that refusal. Only for a genuinely local-only database |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` | OTP and notification email; unset → the transporter is null and OTPs don't send (configuration, not a bug) |
| `SMS_CUSTOMER_ID`, `SMS_API_KEY`, `SMS_API_URL` | SMS gateway (24bulksmsbd); unset → nothing is sent, and a day's send is refused |
| `EPS_BASE_URL`, `EPS_USERNAME`, `EPS_PASSWORD`, `EPS_HASH_KEY`, `EPS_MERCHANT_ID`, `EPS_STORE_ID` | payment gateway (§5.12e). Any one empty, or a base URL that is not https → online payment is off |
| `CLIENT_URL` | the doctor app's own address: where the browser goes after paying. Online payment is off without it, and without `PUBLIC_URL` |
| `ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD` | `npm run seed` |

---

## 7. Adding an endpoint — checklist

1. Does it touch patient data? Then `@UseGuards(JwtAuthGuard, WorkstationGuard)`
   and `@WorkstationDoctorId()` — never `req.user.id`, never a client-sent doctorId.
2. Which column of the §4 access table does it belong to? Mirror the matching
   `where` shape from `patients.service.ts`.
3. Every new field goes on a DTO, or `ValidationPipe({ whitelist: true })` drops it.
4. Does it record clinical input? Write an `ActivityLog` (and, for IPD, an `IpdEvent`).
5. New guarded module? Import `WorkstationsModule` — `npx tsc --noEmit` is green
   without it and the API then crash-loops at boot. **Start the server.**
6. Schema change? An idempotent `server/prisma/manual-<name>.sql`, applied to the
   local database, then to the live one with `npm run production -- sql …`. Prisma Migrate is not used.
7. Update this file and the relevant `CLAUDE.md` in the same commit.

### Patient files — Permissions and Imaging DICOM (07/11/2026)

`patients/:id/files` — read: anyone who reaches the patient; add / remove: the patient's OWNER practice only (403 for a supervising doctor; an assistant needs `pt.info`). Removal is soft (`removedAt`).

| Route | Body | Answer |
|---|---|---|
| `GET /patients/:id/files/:kind` (`permission` \| `dicom`) | — | `[{ id, kind, name, fileDate, url, size, addedByName, createdAt }]`, newest first, not removed |
| `POST /patients/:id/files/permission` | multipart: `file` (image, ≤ 8 MB, checked by its bytes), optional `name`, `fileDate` (dd/mm/yyyy) | the row |
| `POST /patients/:id/files/dicom` | multipart: `name` (required), `fileDate`, `file` (≤ 300 MB, must carry `DICM` at byte 128; streamed to disk) | the row |
| `DELETE /patients/:id/files/:fileId` | — | `{ ok: true }` (soft) |
