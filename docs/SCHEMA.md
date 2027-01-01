# Muqsit Health System — Database Schema

Source of truth: [`server/prisma/schema.prisma`](../server/prisma/schema.prisma) (35 models) plus one raw table, `medicines`, that is deliberately not in the schema file. Checked against `server/prisma/schema.prisma` on 2026-11-15 (`dev` @ 9be6e72); the live database is whatever the `manual-*.sql` files have actually been applied to (see [Migrations](#migrations)).

> ⚕️ The live database is **PostgreSQL on the VPS, reached from the owner's PC through an SSH tunnel**; development has its own local copy of the schema ([`rules/db-and-prisma.md`](rules/db-and-prisma.md), "Two databases"). "The shared database" below means the live one. Every change is additive and idempotent. Nothing here may be dropped, renamed or reshaped without the product owner (a physician) saying so.

Related: [PRD.md](PRD.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [DOMAIN.md](DOMAIN.md) (glossary; why each rule exists is in [`domain/`](domain/)) · [API.md](API.md) (how the tables are reached).

---

## 1. Entity map

```
                              ┌────────────┐
              ┌───────────────│    User    │───────────────────────────────┐
              │ owns          └─────┬──────┘                                │
              ▼                     │                                       │ per-user, 1:1 or 1:N
        ┌───────────┐     assistant │ link                                  ▼
        │  Patient  │◄──────┐  ┌────▼─────┐        ┌───────────────────────────────────────────┐
        └─┬──┬──┬───┘       │  │Assistant │        │ RefreshToken · Chamber · OtherCertificate │
          │  │  │           │  └──────────┘        │ PrescriptionLayout (1:1) · PrescriptionDraft (1:1)
          │  │  │           │                      │ PrescriptionTemplate · ActivityLog        │
          │  │  │      ┌────┴─────────┐            │ DoctorRxHabit · DoctorPhraseHabit         │
          │  │  │      │PatientSuper- │            │ DoctorDrugAdvice · DoctorPatientNote      │
          │  │  │      │visor (M:N)   │            │ DoctorRevisionNote (1:1) · SupervisedDraft│
          │  │  │      └──────────────┘            └───────────────────────────────────────────┘
          │  │  │
          │  │  ├──► PatientChatMessage
          │  │  ├──► PatientDrugSafety
          │  │  └──► PatientFile
          │  │
          │  ├──► Prescription ──► PrescriptionItem
          │  ├──► OpdVisit                                   Ward ──► IpdTeamMember ──► User
          │  └──► IpdAdmission ──► IpdEvent                   ▲
          │            └──────────── wardId ──────────────────┘
          ▼
   (JSON columns: drugHistory, investigationSummary, onExaminationSummary,
    familyMembers, incompleteRx, hmDrugDates, hmSymptomDates, imageThumbs)

   Keyed by doctorId with NO foreign key to User (plain columns):
     OpdChamber ··chamberId·· OpdChamberLayout (1:1)
     OpdChamber ··chamberId·· OpdVisit, OpdDaySetting, SmsSendJob   (NULL = the default chamber)
     SmsWallet (1 per doctor) · SmsLedger · SmsSendJob · PaymentRequest · Payment

   medicines  — raw table, no relations, read-only for the app
```

The dotted `chamberId` links are plain columns, not Prisma relations.

## 2. Conventions

| Convention | Rule |
|---|---|
| Ids | `String @id @default(cuid())` everywhere except `OpdChamberLayout`, whose id is `chamberId` (`String @id`, no default) |
| Timestamps | `createdAt @default(now())`, `updatedAt @updatedAt` on most models. `OpdVisit`, `IpdAdmission`, `IpdEvent`, `PatientChatMessage`, `ActivityLog`, `RefreshToken`, `PatientSupervisor`, `EmailOtp`, `SmsLedger`, `SmsSendJob`, `PaymentRequest`, `Payment`, `PatientFile` have `createdAt` only; `OpdChamberLayout` has `updatedAt` only |
| Clinical text | Stored as `String[]` (one line per entry) on `Prescription`, or as `Json` on `Patient` where a record outlives one visit |
| Clinical dates in strings | `dd/mm/yyyy`. Never parse with `new Date(str)`; use `client/src/lib/dateInput.ts` |
| Real dates | `DateTime` (`Patient.dob`, every `createdAt`) is ISO |
| Enums | **None.** Every closed set is a `String` with its values listed in a comment; validation lives in DTOs |
| Owner column | `doctorId` (practice owner) on patient-data tables; `userId` on tables private to one signed-in person |
| Scoping | Every patient-data query is filtered by the workstation doctor. See [ARCHITECTURE.md §5](ARCHITECTURE.md#5-access-control) and [`rules/access-and-scoping.md`](rules/access-and-scoping.md) |

## 3. Models

### 3.1 Identity and access

#### `User`
Every login. Doctors, nurses, technologists, computer operators and back-office admins share the table.

| Field | Type | Notes |
|---|---|---|
| `id` | String | cuid |
| `email` | String, **unique** | matched case-insensitively at the API |
| `passwordHash` | String | |
| `name` / `displayName?` | String | `displayName` is the editable signature; falls back to `name` |
| `role` | String, default `professional` | `admin` for back office |
| `mobile?` | String | exactly 11 digits, enforced by DTO |
| `profession?` | String | `doctor` · `intern_doctor` · `nurse` · `medical_technologist` · `computer_operator` |
| `registrationNo?`, `nidNo?`, `designation?`, `specialty?`, `institutionCode?` | String | `registrationNo` is null for `computer_operator` |
| `nidNoEnc?` | String | encrypted copy of `nidNo`, as `Patient.nidEnc`; never in an API answer |
| `profilePictureUrl?`, `registrationCertUrl?`, `nidFrontUrl?`, `nidBackUrl?` | String | URLs returned by `POST /uploads/image` |
| `emailVerified` | Boolean, default `false` | set by the OTP flow |
| `approvalStatus` | String, default `pending` | `pending` · `approved` · `suspended` · `rejected` |
| `rejectionReason?` | String | |
| `accountTier` | String, default `secondary` | `secondary` (new sign-ups; may only work as someone's assistant) · `primary` / `premium` (admin-promoted; own a practice) |
| `deletedAt?` | DateTime | non-null = in Trash, recoverable; an approve or tier change clears it (`manual-soft-delete.sql`) |
| `assistantDefaultPermissions` | String[] | applied to every new assistant this doctor adds |
| `favouriteInvestigations` | String[] | |
| `investigationUnitPrefs` | Json, default `{}` | `{ [testName]: "u1" \| "u2" }` |
| `fieldRecents` | Json, default `{}` | `{ [fieldLabel]: string[] }` — recently typed chip entries |
| `investigationGroups` | Json, default `[]` | `[{ name, tests: string[] }]` — the user's own test groups |
| `isolated` | Boolean, default `false` | set by the admin (Profile settings, 16/11/2026): this practice neither opens other practices' patients with the patient's code nor has its own opened that way; closes access already given (`manual-admin-settings-and-patient-access.sql`) |
| `hideMhsLogo` | Boolean, default `false` | set by the admin: the practice's screens and printed prescriptions leave the MHS mark off; "By EXHORT" stays (same file) |
| `freeAccess` | Boolean, default `false` | the admin's "Free" mark: no monthly subscription is asked of this doctor; independent of `accountTier` (`manual-free-access.sql`) |
| `monthlyFee?` | Int | the monthly subscription fee in taka, set by the admin; null = not set. Not read while `freeAccess` (`manual-online-payment.sql`) |
| `subscriptionEndsAt?` | DateTime | the day the subscription ends, stored as that Dhaka day's last instant; null = none recorded, and such an account is never warned and never turned off (same file; `src/payments/subscription.ts`) |

Indexes: `approvalStatus`, `deletedAt`.
Relations: owns `Patient`, `Prescription`, `Chamber`, `OtherCertificate`, `PrescriptionTemplate`, `ActivityLog`, `Ward`, the learned/advice tables below, and has at most one `PrescriptionLayout`, `PrescriptionDraft` and `DoctorRevisionNote`. Also `Assistant` (both sides), `RefreshToken`, `PatientChatMessage` (as author), `PatientSupervisor` (as supervising doctor), `IpdTeamMember`, `SupervisedDraft`, `DoctorPointScore`, `PatientAccessGrant` / `PatientAccessCode` (as the practice that asks). The OPD-chamber, SMS and payment tables carry a `doctorId` with no relation to `User`.

#### `RefreshToken`
Opaque tokens stored as SHA-256 hashes. A login starts a *family*; each rotation issues a new token in the family and revokes the old one. A revoked token presented again revokes the whole family — except inside the 10-second same-User-Agent grace window that stops concurrent tabs signing each other out.

| Field | Type | Notes |
|---|---|---|
| `tokenHash` | String, **unique** | |
| `family` | String | indexed |
| `expiresAt` / `revokedAt?` | DateTime | |
| `userAgent?`, `ip?` | String | |

Index: `userId`, `family`. Cascades with `User`.

#### `EmailOtp`
Six-digit sign-up codes. `codeHash`, `expiresAt`, `attempts` (max 5 per code, claimed atomically), `consumed`. Index `email`. No relation to `User` — a code exists before the account is verified.

#### `Assistant`
Links a doctor to a user who works in that doctor's practice.

| Field | Type | Notes |
|---|---|---|
| `doctorId` → `User` | String | cascade |
| `assistantId` → `User` | String | cascade |
| `permissions` | String[] | `rx.*`, `pt.*` keys — catalogue in `client/src/lib/permissions.ts`, enforced in the API |
| `status` | String, default `active` | `active` · `suspended` |

Unique `(doctorId, assistantId)`. Indexes on both ids.

#### `PatientSupervisor`
A **per-patient** link giving another doctor access to that one patient. Not a workstation.
`patientId` → `Patient`, `doctorId` → `User`, `createdAt`. Unique `(patientId, doctorId)`; indexes on `patientId` and `doctorId`. Cascades with `Patient` and `User`.

#### `PatientAccessGrant`, `PatientAccessCode` (16/11/2026)
Another practice's patient opened with the **patient's own code** (`server/src/patient-access/`, [API §5.12e](API.md)). A grant reaches the patient like a supervisor does (`patients/reach.ts`) but is NOT a `PatientSupervisor` — it never puts the practice in the owner's chat. Both need `manual-admin-settings-and-patient-access.sql`.

| Table | Fields | Notes |
|---|---|---|
| `PatientAccessGrant` | `patientId` → `Patient`, `doctorId` → `User` (the practice), `verifiedMobile`, `createdAt` | unique `(patientId, doctorId)`; index `doctorId`. One row = permanent access until removed; it counts only while neither the practice nor the patient's owner is `isolated` |
| `PatientAccessCode` | `patientId`, `doctorId`, `codeHash` (HMAC-SHA256 of patient, practice and code — never the code), `expiresAt` (10 min), `attempts` (max 5, claimed atomically), `usedAt?`, `createdAt` | indexes `(patientId, doctorId)`, `(patientId, createdAt)` (the hourly count). A new code deletes the practice's earlier unused ones |

#### `DoctorPointScore` (16/11/2026)
The admin's Point system for one doctor: `userId` (primary key, cascades with `User`), `scores` Json `{ [criterion]: 1..10 }` (only the criteria scored; ten fixed keys in `server/src/admin/point-system.ts`), `updatedAt`. Its own table — not a `User` column — so that no query returning the account (sign-in, workstations, assistants) can carry the admin's marks back to the doctor.

### 3.2 Patients

#### `Patient`
One person, found again by mobile number. **Not the property of a doctor** — deleting a doctor sets `doctorId` to null and keeps the row.

| Group | Fields |
|---|---|
| Identity | `name`, `hospitalId?`, `bloodGroup?`, `sex?`, `ethnicity?`, `religion?`, `nid?`, `pictureUrl?`, `tags String[]` |
| NID, encrypted | `nidEnc?` (AES-256-GCM copy of `nid`), `nidHash?` (HMAC that finds the whole number; index `(doctorId, nidHash)`). Written and read only by `server/src/prisma/nid-copies.ts`, never in an API answer. Rules: [`rules/patient-identity.md`](rules/patient-identity.md) |
| Age | `dob?` (DateTime), `age?` (Int), `ageAsOfYear?` (Int). With no `dob`, displayed age = `age + (currentYear − ageAsOfYear)`; null/0 means no auto-increment |
| Contact | `mobile?`, `spouseMobile?`, `relativeMobile?`, `relativeRelation?`, `district?`, `fullAddress?`, `monthlyIncome?` |
| Flags | `watched` (Boolean, "Keep eye on this patient") |
| Galleries | `prescriptionImages String[]`, `reportImages String[]` (self-hosted `/uploads` URLs; array order is the doctor's order), `imageThumbs Json?` (`{ [fullUrl]: thumbUrl }` side map, 400 px), `lastRxImageKey String?` (SHA-256 of the printed sheet behind the newest auto snapshot) |
| Durable history (Json) | `drugHistory` · `investigationSummary` · `onExaminationSummary` · `familyMembers` — see [§4](#4-json-column-shapes) |
| Health-trend chart | `hmSelectedDrugs String[]`, `hmDrugDates Json?`, `hmSymptomDates Json?` (display-only duration overrides; **owner only**) |
| Parked visit | `incompleteRx Json?` — the owner practice's unprinted editor snapshot; null = nothing pending |
| Owner | `doctorId String?` → `User`, `onDelete: SetNull` |

Indexes: `doctorId`, `name`.
Relations: `Prescription[]`, `OpdVisit[]`, `IpdAdmission[]`, `PatientChatMessage[]`, `PatientSupervisor[]`, `SupervisedDraft[]`, `DoctorPatientNote[]`, `PatientNoteEntry[]`, `PatientNoteShare[]`, `PatientDrugSafety[]`, `PatientFile[]` (`files`).

**Open gap:** a patient with `doctorId = null` is retained but unreachable, because the lookup matches owner-or-supervisor. Making it reachable exposes personal data across practices and needs a product decision ([`audit/access-and-scoping.md`](audit/access-and-scoping.md)).

#### `PatientChatMessage`
One message in a patient's team chat. `authorId` → `User` (cascade), `authorName` is a snapshot at send time, `body` (default `""`), `attachmentUrl?`. Index `patientId`. Cascades with `Patient`.

#### `SupervisedDraft`
A supervising practice's own unprinted visit for a patient it supervises — what `Patient.incompleteRx` is for the owner's practice. A supervisor may never write the owner's `incompleteRx`.
`doctorId` (the supervising *practice*), `patientId`, `data Json` (opaque editor snapshot). Unique `(doctorId, patientId)`; index `patientId`. Cascades with both.

#### `PatientDrugSafety`
"H/O drug hypersensitivity and High-Alert Medication" (31/10/2026): one entry of a patient's lifelong list. `kind` (`drug` | `text`), `brand`, `generic?` (the catalogue's, never guessed), `hypersensitive`, `highAlert`, `text`; `practiceDoctorId` (the practice that added it), `createdById` / `createdByName` snapshot — no FK to `User`, so deleting an account keeps the record; `removedAt?` / `removedById?` (soft removal, never deleted). Index `patientId`. Cascades with `Patient` only. `manual-patient-drug-safety.sql`.

#### `PatientViewLog` (28/12/2026)
Who opened a patient's record: `patientId`, `doctorId` (the practice it was opened in), `userId` (the person), `actorName` (as it was then), `createdAt`. Index `(patientId, createdAt)`. At most one row per person, practice and patient in 30 minutes. **No foreign keys on purpose:** the record of access outlives the patient and the account. `manual-patient-view-log.sql`. Rules: [`rules/access-and-scoping.md`](rules/access-and-scoping.md).

#### `PatientFile`
Files filed against a patient that are not one of the two image galleries on `Patient`: signed "permissions" (scanned images) and Imaging DICOM studies (physician's sheet 07/11/2026). The bytes live in `/uploads`; this row is the record. Removal is soft — never a hard delete of a clinical file. Rules: [`rules/records-page.md`](rules/records-page.md) (`patient-files`). `manual-patient-files.sql`.

| Field | Type | Notes |
|---|---|---|
| `patientId` → `Patient` | String | cascade |
| `kind` | String | `permission` \| `dicom` |
| `name` | String | what the doctor called it (e.g. "MRI whole abdomen") |
| `fileDate` | String | `dd/mm/yyyy` — the date of the permission / study |
| `url` | String | |
| `size` | Int, default 0 | purpose not documented |
| `originalName` | String, default `""` | purpose not documented |
| `practiceDoctorId?` | String | the practice (workstation doctor) that filed it |
| `addedById?`, `addedByName?` | String | the person who filed it |
| `removedAt?` / `removedById?` | DateTime / String | soft removal |
| `createdAt` | DateTime | |

Index `(patientId, kind)`. No FK to `User`. Imaging DICOM is premium-only, checked on the server; add / remove is the owner practice only.

### 3.3 Prescriptions

#### `Prescription`
One completed visit, created by Save & print (`POST /prescriptions`). The API exposes create and read only (`GET /prescriptions?patientId=`, `GET /prescriptions/:id`); there is no update or delete route.

| Field | Type | Notes |
|---|---|---|
| `patientId` → `Patient` | String | cascade |
| `doctorId` → `User` | String | cascade. For a supervising doctor this is **their own** id |
| `chiefComplaints`, `previousComplaints`, `history`, `investigation`, `drugHistory`, `onExamination`, `note`, `plan`, `provisionalDiagnosis`, `associatedIllness`, `finalDiagnosis` | String[] | one entry per line |
| `finalDiagnosisNotes` | String[], default `[]` | the doctor's "Additional information" beside a Final diagnosis: one `diagnosis<U+0001>note` per diagnosis that has one (07/12/2026, `manual-final-diagnosis-notes.sql`); its own list because `finalDiagnosis` is matched by exact text |
| `advice`, `adviceTest` | String[] | |
| `followUpNum?`, `followUpUnit?` | String | |
| `followUpMandatory` | Boolean, default `false` | |
| `items` | `PrescriptionItem[]` | |

`note` and `plan` were one field until 2026-09-07. Rows from before keep everything in `note`; nothing was moved, because which line was a plan is a clinical judgement.
Indexes: `patientId`, `doctorId`.

#### `PrescriptionItem`
One line of the ℞ pad.

| Field | Type | Notes |
|---|---|---|
| `prescriptionId` | String | cascade |
| `drug` | String | may be empty on a note line or a tapering line |
| `dose`, `duration`, `instruction` | String | `instruction` is the food/timing cell |
| `order` | Int, default 0 | |
| `isNote` | Boolean, default `false` | free-typed note line, not a medicine |
| `sf?` | String | "Start From" date (IPD pad), e.g. `17 June 2026` |
| `isCont` | **Boolean?** | this line is a `>>>` tapering continuation of the line above |

`isCont` is nullable on purpose. `null` means "written before the column existed" and must **not** be read as `false`: on those rows the only signal is a blank `drug`, and guessing would invent a tapering schedule nobody prescribed.
Index: `prescriptionId`.

#### `PrescriptionDraft`
The doctor's auto-saved editor state, one row per user. `userId` unique, `data Json` stored and returned verbatim. Deleted when the prescription is saved or the form is reset.

#### `PrescriptionTemplate`
`doctorId`, `category` (`opd` · `ipd` · `custom`), `name`, `items Json` (an `RxItem[]`, including `generic` so alerts keep working), `advice Json` and `adviceTest Json` (`string[]`, default `[]`; Advice lines and Advised tests of an OPD template, 24/11/2026 — `manual-template-advice.sql`), `order`. Index `(doctorId, category)`.

#### `PrescriptionLayout`
Print setup, one row per user (`userId` unique). Numbers are strings because they mirror form inputs.

| Group | Fields (defaults) |
|---|---|
| Page | `unit` `in`\|`cm` (`in`), `totalHeight` (11), `totalWidth` (8.25), `leftMargin` (0.3), `rightMargin` (0.2), `headerHeight` (1.7), `footerHeight` (0.8) — shown as **Top margin** / **Bottom margin** |
| Type | `rxType` `opd`\|`ipd` (`ipd`), `opdLayout` `single`\|`extra` (`single`; `extra` adds a privacy page) |
| Header | `headerSplit` (false), `headerAlign` `left`\|`center`\|`right` (`left`), `headerHtml`, `headerLeftHtml`, `headerRightHtml` (all `""`) |
| Footer | `footerHtml` (`""`) |
| Body | `bodySplit` (`""` = auto), `bodyLeftTopMargin` (0), `bodyRightTopMargin` (0), `bodyBottomLine` (false) |

HTML blocks are capped at 100 000 characters by the DTO and sanitised on the client before printing.

### 3.4 OPD and IPD

#### `OpdVisit`
A row in one DAY's queue (`queueDate`) of one chamber (`chamberId`). Rules: [`rules/opd.md`](rules/opd.md).

| Field | Type | Notes |
|---|---|---|
| `doctorId` | String | practice owner; no FK |
| `patientId?` → `Patient` | String | `onDelete: SetNull` |
| `name`, `phone?`, `age?`, `gender?` | String / Int (`age`) | snapshot, so the row survives without a saved patient |
| `type` | String, default `New` | `New` · `Follow-up` · `Urgent` |
| `token` | String | `T-01`, `T-02`… unique per doctor, chamber and `queueDate` (expression index in `manual-opd-chambers.sql`) |
| `status` | String, default `waiting` | `waiting` · `done` |
| `rxStatus?` | String | `incomplete` (started, not printed) · `complete` (Save & print done); null for manually queued visits |
| `queueDate?` | String | the Dhaka calendar day this visit is queued for, `yyyy-mm-dd`; today or a later day, a past day is never written. NULL only on a row an older build wrote before `manual-opd-queue-date.sql` — reads fall back to `createdAt`. The day is `queueDate`, never `createdAt` |
| `position?` | Int | its place in that day's queue (1, 2, 3 …; the serial the doctor sees) |
| `presentAt?` | DateTime | when reception marked the patient present (server clock); NULL = not present |
| `criticallyIll` | Boolean, default `false` | reception's mark, independent of `presentAt` |
| `urgent` | Boolean, default `false` | reception's mark, independent of `presentAt` |
| `chamberId?` | String | the `OpdChamber` it is queued in; NULL = the practice's DEFAULT chamber (every row from before chambers, and every new row of the default — never its id). No FK |
| `createdAt` | DateTime | |

Status, colour and counts are derived from the marks, never stored. Indexes `(doctorId, createdAt)`, `(doctorId, queueDate, position)`. Token uniqueness is the expression index `(doctorId, COALESCE(chamberId, ''), queueDate, token)` from `manual-opd-chambers.sql`, which Prisma cannot express; it replaces the `(doctorId, queueDate, token)` index of `manual-opd-queue-date.sql`, which itself replaced the per-`createdAt`-day index of `manual-opd-token-unique.sql`.

#### `OpdDaySetting`
One OPD day's chamber schedule: when the first patient is seen, an optional break, and the minutes set aside for each patient. The serial TIMES are worked out from these (`client/src/lib/opdSchedule.ts`), never stored. A day with no row takes the latest earlier day's (of the same chamber); the first patient added to a day saves what it took, so times already told to patients do not move.

| Field | Type | Notes |
|---|---|---|
| `doctorId` | String | no FK |
| `day` | String | `yyyy-mm-dd`, Dhaka |
| `startTime` | String | `HH:mm` |
| `breakStart?`, `breakEnd?` | String | `HH:mm`, both or neither |
| `minutesPerPatient` | Int | |
| `chamberId?` | String | NULL = the default chamber (as `OpdVisit.chamberId`). No FK |

Index `(doctorId, day)`. One row per doctor, chamber and day: unique expression index `(doctorId, COALESCE(chamberId, ''), day)` in `manual-opd-chambers.sql` (it replaced the per-doctor-and-day one).

#### `OpdChamber`
A chamber the doctor sits in for OPD (physician's sheet 28/10/2026, item 8: each chamber has its own OPD list, tokens, day schedule and OPD print settings). **Not the profile's `Chamber` list** (§3.6), whose rows are deleted and recreated on every profile save, so nothing may point at them.

| Field | Type | Notes |
|---|---|---|
| `doctorId` | String | the PRACTICE doctor (`@WorkstationDoctorId()`); no FK |
| `name` | String | the default is created named "Main chamber" |
| `address` | String, default `""` | |
| `isDefault` | Boolean, default `false` | one default per doctor (partial unique index in `manual-opd-chambers.sql`): the chamber of every visit from before chambers. It cannot be removed |
| `removedAt?` | DateTime | removal is soft |

Index `doctorId`. Chambers are resolved only by `ChambersService.resolve`; another practice's, a removed or a made-up id is 404.

#### `OpdChamberLayout`
A chamber's own prescription print settings (OPD only). The same fields as `PrescriptionLayout`, as JSON. No row = the doctor's own `PrescriptionLayout` is used.

| Field | Type | Notes |
|---|---|---|
| `chamberId` | String, **@id** | the `OpdChamber`; no FK |
| `doctorId` | String | purpose not documented |
| `layout` | Json | `PrescriptionLayout`'s fields |
| `updatedAt` | DateTime | |

#### `Ward`
A named group of admissions inside one practice. `doctorId` → `User` (cascade), `name`. Unique `(doctorId, name)`.

#### `IpdTeamMember`
One user on one ward's team. `wardId` (cascade), `userId` (cascade), `permissions String[]` (`ipd.*`), `status` `active`\|`suspended`. Unique `(wardId, userId)`. **Deliberately not `Assistant`**: an assistant link grants the whole practice; a ward team must never widen into that.

#### `IpdAdmission`

| Field | Type | Notes |
|---|---|---|
| `doctorId` | String | practice owner; no FK |
| `patientId?` → `Patient` | String | `SetNull`. Must be a patient the practice can reach |
| `bed`, `name` | String | `manual-ipd-bed-unique.sql` may be unapplied |
| `hospitalId?`, `roomNo?`, `floorBuilding?`, `mobile?`, `age?`, `sex?`, `diagnosis?` | | |
| `wardNo?` | String | the ward's *name* — what prints and displays |
| `wardId?` → `Ward` | String | `SetNull`; null on admissions that pre-date wards or free-typed a ward. Never derive access from `wardNo` |
| `status` | String, default `Stable` | `Stable` · `Observation` · `Critical` · `Discharge` |
| `clinical` | Json, default `{}` | the per-admission sheet — see [§4](#4-json-column-shapes) |
| `admittedAt`, `createdAt` | DateTime | |

Index `doctorId`.

#### `IpdEvent`
Admission feed. `admissionId` (cascade), `author`, `role?`, `note`, `reportUrl?`, `createdAt`. Index `(admissionId, createdAt)`. Every analogue-sheet operation files one in the same transaction.

### 3.5 Learned and personal tables

These are per signed-in person or per practice and **never shared across doctors**.

| Model | Key | What it holds | Derived? |
|---|---|---|---|
| `DoctorRxHabit` | unique `(doctorId, drugKey, signature)` | A doctor's repeated instruction block for a medicine **including strength**: `drugKey`, `searchKey`, `drugLabel`, `signature`, `algoVersion`, `dose`, `food`, `duration`, `contLines Json` (`[{dose, food, duration}]`), `patientCount`, `lastUsedAt`, `pinned`, `hidden` | Yes — rebuildable with `server/scripts/rebuild-rx-habits.js` |
| `DoctorPhraseHabit` | unique `(doctorId, source, signature)` | Free-text sibling: `source` = `advice` \| `rxNote`, `signature`, `text`, `patientCount`, `lastUsedAt`, `hidden` | Yes — `rebuild-doctor-phrases.js` |
| `DoctorDrugAdvice` | unique `(doctorId, scope, key)` | The doctor's own standing advice: `scope` = `medicine` \| `generic` \| `diagnosis`, `key`, `label`, `lines String[]` | No — typed by the doctor |
| `PatientNoteEntry` | PK `id` (UUID from the browser) | One dated piece of a personal note: `userId`, `patientId`, `html`, `anonymous` (set once), `createdAt`. `manual-patient-note-entries.sql` | No |
| `PatientNoteShare` | PK `(patientId, userId)` | A user's own tick: their writing on this patient is read by others who have ticked too (physician, 30/12/2026). `manual-patient-note-entries.sql` | No |
| `PatientNoteSharing` | PK `patientId` | Retired: the one flag per patient used until 30/12/2026. Kept, no longer read. `manual-patient-note-sharing.sql` | No |
| `DoctorPatientNote` | unique `(userId, patientId)` | `patientInfo Json` (name/age/sex/address/mobile, **frozen at first save**), `html` = the note written before entries | No |
| `DoctorRevisionNote` | `userId` unique | One notebook per user: `html`. No patient data. A save is accepted only over the copy it was written from (`updatedAt`) | No |

Indexes beyond the unique keys: `DoctorRxHabit` `(doctorId, searchKey)`; `DoctorPhraseHabit` `(doctorId, source, patientCount)`.

Rules that shape these tables (full reasoning in [`domain/prescribing.md`](domain/prescribing.md#what-the-app-learns-from-the-doctor); code rules in [`rules/habits-and-phrases.md`](rules/habits-and-phrases.md)):

- **`patientCount` counts distinct patients, never `increment: 1`.** It is the only signal separating routine practice from a one-off.
- **They never originate clinical content.** Every character is echoed from a prescription the doctor already saved and printed.
- **No DELETE route.** "Deleting" a suggestion sets `hidden`.
- **Only completed prescriptions teach.** Drafts and parked visits never count; an empty block is not a habit.
- `DoctorRxHabit` additionally relies on a `("doctorId","searchKey" text_pattern_ops)` index that Prisma cannot express; it is created in `manual-rx-habits.sql`. This database's collation is `C.UTF-8`, which Postgres does not treat as pattern-safe, so the plain btree does not serve `LIKE 'prefix%'`.

### 3.6 Practice settings and audit

| Model | Fields | Notes |
|---|---|---|
| `Chamber` | `userId`, `address`, `mapLink?`, `order` | Index `userId`. The profile's chamber list; its rows are deleted and recreated on every profile save. **Not** `OpdChamber` (§3.4), the practice's OPD chambers — the default `OpdChamber`'s address is copied once from the profile's first chamber, and nothing points at `Chamber` rows |
| `OtherCertificate` | `userId`, `url`, `details?`, `order` | Index `userId` |
| `ActivityLog` | `doctorId`, `actorName`, `patientId?`, `patientName?`, `section` (≤60), `detail` (≤400), `action` `added`\|`saved`, `imageUrl?`, `createdAt` | Index `(doctorId, createdAt)`. The audit trail behind "Notifications, Chats & Reports", shared per practice |

### 3.7 SMS wallet and payments

`manual-sms-wallet.sql` (2026-11-01); `Payment` is `manual-online-payment.sql` (2026-12-23). None of these tables has a foreign key; `doctorId` is the PRACTICE doctor (the workstation's doctor, never an assistant). Rules: [`rules/sms-and-payment.md`](rules/sms-and-payment.md).

#### `SmsWallet`
One wallet per practice doctor: how many SMS it can still send, never below 0. The unit was taka while 1 SMS was 1 taka; it is now 0.50 taka and the old balances were doubled (`src/sms/segments.ts`). Every change is one `SmsLedger` row, written in the same transaction as the balance, under the wallet's row lock.

| Field | Type | Notes |
|---|---|---|
| `doctorId` | String, **unique** | |
| `balance` | Int, default 0 | SMS; the SQL adds `CHECK ("balance" >= 0)`, which Prisma does not express |

#### `SmsLedger`

| Field | Type | Notes |
|---|---|---|
| `doctorId` | String | |
| `delta` | Int | + credit, − debit, in SMS |
| `reason` | String | `send` (an SMS job's reservation) · `refund` (what of it did not go) · `topup` (an admin credited a payment request, or a `Payment` was paid) · `adjust` (by hand; the doubling of 23/12/2026, whose `ref` is `rate-2026-12-23`) |
| `ref?` | String | the `SmsSendJob`, `PaymentRequest` or `Payment` behind it |
| `note?` | String | purpose not documented |
| `createdById?` | String | purpose not documented |
| `createdAt` | DateTime | |

Index `(doctorId, createdAt)`.

#### `SmsSendJob`
One send of the appointment SMS to a day's queue, in one language. Its cost is RESERVED from the wallet when it starts and what did not go is refunded when it ends; `results` is written after each message so a job cut short says what went.

| Field | Type | Notes |
|---|---|---|
| `doctorId` | String | |
| `chamberId?` | String | the chamber whose queue it sent to (`ChambersService.resolve`; NULL = the default) |
| `day` | String | `yyyy-mm-dd`, Dhaka |
| `language` | String | `en` · `bn` |
| `status` | String, default `sending` | `sending` · `done` |
| `reserved` | Int | the cost reserved from the wallet when it started |
| `charged?` | Int | purpose not documented |
| `results?` | Json | `[{ visitId, name, mobile, message, segments, status, detail }]` |
| `createdById?` | String | purpose not documented |
| `createdAt`, `finishedAt?` | DateTime | |

Index `(doctorId, chamberId, day, language, createdAt)`. One job per (doctor, chamber, day, language), decided under an advisory lock, not by a unique index.

#### `PaymentRequest`
A doctor's request to the admin: SMS to buy, or a renewal. The doctor's screen makes none since the online payment (23/12/2026); old ones may still be waiting for the admin, who credits the wallet (`sms`) or marks it handled (`renew`) after the payment is received.

| Field | Type | Notes |
|---|---|---|
| `doctorId` | String | |
| `kind` | String | `sms` · `renew` |
| `quantity?` | Int | `sms`: how many SMS, required. `renew`: the months of the monthly subscription to renew, optional (physician, 01/11/2026) |
| `amount?` | Int | what the doctor says they will pay or have paid, in taka, as typed |
| `note?` | String | purpose not documented |
| `status` | String, default `pending` | `pending` · `credited` · `rejected` |
| `credited?` | Int | how many SMS the admin credited (`sms`) |
| `adminNote?` | String | purpose not documented |
| `handledAt?` | DateTime | purpose not documented |
| `handledById?`, `createdById?` | String | purpose not documented |
| `createdAt` | DateTime | |

Indexes `(doctorId, createdAt)`, `(status, createdAt)`.

#### `Payment`
One online payment through the gateway: the monthly subscription, or SMS. Applied exactly once, under this row's lock, when the gateway itself says it was paid.

| Field | Type | Notes |
|---|---|---|
| `doctorId` | String | |
| `kind` | String | `renew` · `sms` |
| `months?`, `monthlyFee?` | Int | `renew`: the months, and the fee it was worked out from |
| `sms?` | Int | `sms`: how many it buys |
| `amount` | Int | taka, decided by the server |
| `status` | String, default `pending` | `pending` · `paid` · `failed` · `cancelled`. Only `paid` is final: any other is asked about again |
| `gateway` | String | `eps` |
| `merchantTxnId` | String, **unique** | ours, 25 digits, a new one for every attempt |
| `gatewayTxnId?` | String | the gateway's own id |
| `gatewayRaw?` | Json | the gateway's last answer about it, as it came |
| `failReason?` | String | plain words, shown to the doctor |
| `endsAtBefore?`, `endsAtAfter?` | DateTime | a paid `renew`: the subscription's end before and after |
| `createdById` | String | |
| `createdAt`, `paidAt?` | DateTime | |

Indexes `(doctorId, createdAt)`, `(status, createdAt)`. The table's COMMENT, `rate-2026-12-23`, marks that the old balances were doubled: do not remove it.

### 3.8 The `medicines` table (raw)

Not in `schema.prisma`, not managed by Prisma. Queried with parameterised `$queryRaw` only.

Columns the app reads: `id`, `"brandName"`, `"genericName"`, `"dosageForm"`, `strength`, `company`, `"priceRaw"` (the chart's own price text, read on the client in `lib/monthlyCost.ts`).

| Used by | Query shape |
|---|---|
| `GET /medicines/search` | `ILIKE` over brand/generic, ranked brand-prefix → brand-contains → generic-prefix → generic-contains |
| `POST /medicines/by-brand`, `rx-habits` generic lookup | **equality** on the brand's first word (`catalogue.ts`), never a per-brand pattern — a pattern is tried against every row and took 5–7 s at 35 000 rows |

The generic name is a safety field: prescribing-alert rules are written against generics, while the ℞ line carries a brand.
The physician's medicine chart has no drug-class column, and none is invented.

## 4. JSON column shapes

JSON columns are unknown at every boundary. Readers coerce what they can, drop what they cannot, and never read a missing value as a clinical "no".

| Column | Shape | Notes |
|---|---|---|
| `Patient.drugHistory` | `string[]` of date-stamped lines, `"dd/mm/yyyy: Drug — …"` | Current vs Distant past is **derived at read time** from the date (`lib/drugHistorySplit.ts`): Current = every entry of the latest dated visit before today plus what was added to Current today. `01/01/2000` is the no-date marker. Lines are appended by the server under the row lock (`POST /patients/:id/drug-history`), never replaced from a device. The one in-place change is `PATCH /patients/:id/drug-history` (07/11/2026, `server/src/patients/drug-history-edit.ts`): one block — a medicine line and its `(cont)` lines — found by its exact stored text under the row lock and replaced by the same number of lines of the same kind, where only the date and the duration may differ; 409 if the block is no longer there |
| `Patient.investigationSummary` | `[{ date, category, test, value }]` | Merged from saved prescriptions and the records-page Add. A multi-box result's parts are joined by a comma and nothing else |
| `Patient.onExaminationSummary` | `[{ date, text, by? }]`; a `Disease Hx:` / `Surgical Hx:` entry may also carry `removedAt` (ISO) and `removedBy` | Written by the server only, under the row lock (`server/src/patients/on-examination.ts`): `POST /patients/:id/on-examination` appends (an entry with the same date and text is not written twice; `by` is the practice doctor's name, on new entries only); `…/on-examination/remove` and `/restore` stamp or clear `removedAt` / `removedBy` on every entry of one `Disease Hx:` / `Surgical Hx:` item — soft, the entry stays. Readers leave a removed entry out |
| `Patient.familyMembers` | `[{ name, mobile, nid, sex, relation }]` | Reciprocal links are written under a row lock. In the table an entry with an NID also carries `nidEnc`; raw SQL that reads this column must pass it through `openFamily` (`nid-copies.ts`) |
| `Patient.incompleteRx` | opaque editor snapshot | Carries its own fingerprint of "what was printed" (`lib/visitSig.ts`). The owner practice's value only; a supervising practice reads `SupervisedDraft` instead |
| `Patient.hmDrugDates` / `hmSymptomDates` | `{ [name]: { sf, upto } }` | Blank side = keep the derived date. An override equal to the record is dropped, so "dashed" always means "moved away from the record" |
| `Patient.imageThumbs` | `{ [fullUrl]: thumbUrl }` | A URL with no entry falls back to the full image |
| `IpdAdmission.clinical` | `{ chiefComplaints` (shown as "Sign")`, symptoms, investigation, procedure, followUp, plan, adviceTests, rxItems, analogueSheets }` | **`PATCH /ipd/:id` replaces the whole column.** A key the client omits is deleted. New per-admission data gets its own route |
| `IpdAdmission.clinical.analogueSheets` | `[{ id, url, thumbUrl?, addedAt, addedBy?, label?, removedAt?, removedBy? }]` | Written only by `/ipd/:id/analogue*`. `id` and `addedAt` are assigned by the server. Soft removal. The order is the chronology of the round and cannot change |
| `User.investigationGroups` | `[{ name, tests: string[] }]` | |
| `User.investigationUnitPrefs` | `{ [testName]: "u1" \| "u2" }` | |
| `User.fieldRecents` | `{ [fieldLabel]: string[] }` | |
| `DoctorRxHabit.contLines` | `[{ dose, food, duration }]` | A block whose lines cannot be read is dropped **whole**, never partly |
| `OpdChamberLayout.layout` | `PrescriptionLayout`'s fields | OPD print settings of one chamber |
| `SmsSendJob.results` | `[{ visitId, name, mobile, message, segments, status, detail }]` | Written after each message |

## 5. Delete behaviour

| Parent | Child | On delete |
|---|---|---|
| `User` | `Prescription`, `ActivityLog`, `Assistant` (both sides), `Chamber`, `OtherCertificate`, `PrescriptionTemplate`, `PrescriptionLayout`, `PrescriptionDraft`, `RefreshToken`, `Ward`, `IpdTeamMember`, `PatientChatMessage`, `PatientSupervisor`, `PatientNoteEntry`, `PatientNoteShare`, all `Doctor*` tables (`DoctorPointScore` too), `SupervisedDraft`, `PatientAccessGrant`, `PatientAccessCode` | **Cascade** |
| `User` | `Patient.doctorId` | **SetNull** — the patient and their history survive |
| `Patient` | `Prescription`, `PatientChatMessage`, `PatientSupervisor`, `SupervisedDraft`, `DoctorPatientNote`, `PatientNoteEntry`, `PatientNoteShare`, `PatientDrugSafety`, `PatientFile`, `PatientAccessGrant`, `PatientAccessCode` | **Cascade** |
| `Patient` | `OpdVisit.patientId`, `IpdAdmission.patientId` | **SetNull** |
| `Ward` | `IpdTeamMember` | Cascade |
| `Ward` | `IpdAdmission.wardId` | SetNull |
| `IpdAdmission` | `IpdEvent` | Cascade |
| `Prescription` | `PrescriptionItem` | Cascade |
| — | `OpdDaySetting`, `OpdChamber`, `OpdChamberLayout`, `SmsWallet`, `SmsLedger`, `SmsSendJob`, `PaymentRequest`, `Payment`; `OpdVisit.chamberId` | No relation in `schema.prisma`: deleting a `User` or an `OpdChamber` deletes or nulls none of these. `PatientDrugSafety` has no FK to `User` on purpose; `PatientFile` has none either |

Deleting a **patient** is owner-only and answers 409 while another doctor (a supervisor) holds prescriptions for them, because those would cascade away unseen. A user "delete" from the admin app is first a soft delete (`deletedAt`); a hard delete is a separate admin action.

Clinical documents are never hard-deleted by a feature: analogue sheets use `removedAt`/`removedBy`, `PatientDrugSafety` and `PatientFile` use `removedAt`/`removedById`, History entries of `onExaminationSummary` use `removedAt`/`removedBy`, learned suggestions use `hidden`.

## Migrations

**Prisma Migrate is not used.** Against this database it finds a schema with no migration history and offers to reset it.

1. Edit `server/prisma/schema.prisma`.
2. Write an idempotent `server/prisma/manual-<name>.sql` (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`).
3. Table created as `postgres`? `ALTER TABLE "X" OWNER TO exhort_user;` — otherwise the app gets `42501 permission denied`.
4. Apply to the LOCAL database, from `server/`:
   ```bash
   npx prisma db execute --file prisma/manual-<name>.sql --schema prisma/schema.prisma
   ```
5. Stop the API on `:4000`, then `npx prisma generate` (Windows locks the query-engine DLL otherwise).
6. Additive only. The next deploy does **not** run migrations: with the owner's yes, `npm run production -- sql prisma/manual-<name>.sql` applies it to the live database, **before** the release that reads it.

Do not assume a `manual-*.sql` file was applied — check the database. `manual-opd-token-unique.sql` and `manual-ipd-bed-unique.sql` are noted in the repo as possibly unapplied; this document did not verify that against the live database.

### The `manual-*.sql` files (46)

Whether a file has been applied to the shared database is **not recorded in the repository**; check it against the database before a release that depends on it ([`rules/db-and-prisma.md`](rules/db-and-prisma.md)). Said to be unapplied when written (in `docs/rules/` or `docs/audit/`): `manual-opd-token-unique.sql`, `manual-ipd-bed-unique.sql`, `manual-opd-queue-date.sql`, `manual-opd-presence.sql`, `manual-opd-chambers.sql`, `manual-sms-wallet.sql`, `manual-patient-drug-safety.sql`, `manual-patient-files.sql`, `manual-admin-settings-and-patient-access.sql`.

| File | What it adds |
|---|---|
| `manual-admin-settings-and-patient-access.sql` | `User.isolated`, `User.hideMhsLogo`; `DoctorPointScore`, `PatientAccessGrant`, `PatientAccessCode` tables (16/11/2026). **Apply BEFORE the release**: every read of a `User` asks for the two columns |
| `manual-online-payment.sql` | `User.monthlyFee`, `User.subscriptionEndsAt`; `Payment` table; the old SMS balances doubled, once (23/12/2026). **Apply BEFORE the release**: every read of a `User` asks for the columns. Applied to the local database on 23/12/2026, NOT to the live one |
| `manual-patient-view-log.sql` | `PatientViewLog` table (28/12/2026). Apply before the release: without it patients open as before, but nothing is recorded and the Access log tab cannot be read |
| `manual-free-access.sql` | `User.freeAccess` (12/12/2026). Applied to the shared database on 12/12/2026 |
| `manual-activity-imageurl.sql` | `ActivityLog.imageUrl` |
| `manual-activity-log.sql` | `ActivityLog` table + `(doctorId, createdAt)` index |
| `manual-doctor-patient-note.sql` | `DoctorPatientNote` table (private note per user and patient) |
| `manual-patient-note-entries.sql` | `PatientNoteEntry` and `PatientNoteShare` (dated entries, sharing per user) |
| `manual-doctor-phrase-habit.sql` | `DoctorPhraseHabit` table |
| `manual-drug-advice.sql` | `DoctorDrugAdvice` table (the ℞ pad's ••• advice) |
| `manual-drug-history.sql` | `Patient.drugHistory` |
| `manual-field-recents.sql` | `User.fieldRecents` |
| `manual-incomplete-rx.sql` | `Patient.incompleteRx`, `OpdVisit.rxStatus` |
| `manual-investigation-groups.sql` | `User.investigationGroups` |
| `manual-investigation-prefs.sql` | `User.favouriteInvestigations`, `User.investigationUnitPrefs` |
| `manual-investigation-summary.sql` | `Patient.investigationSummary` |
| `manual-ipd-bed-unique.sql` | partial unique index: one non-discharged admission per doctor and bed |
| `manual-ipd-clinical.sql` | `IpdAdmission.age`, `sex`, `clinical` |
| `manual-ipd-teams.sql` | `Ward`, `IpdTeamMember` tables; `IpdAdmission.wardId` |
| `manual-on-examination-summary.sql` | `Patient.onExaminationSummary` |
| `manual-opd-chambers.sql` | `OpdChamber`, `OpdChamberLayout` tables; `chamberId` on `OpdVisit` and `OpdDaySetting`; per-chamber unique indexes replacing two older ones |
| `manual-opd-presence.sql` | `OpdVisit.presentAt`, `criticallyIll`, `urgent` |
| `manual-opd-queue-date.sql` | `OpdVisit.queueDate`, `position`; `OpdDaySetting` table; token-unique index on `(doctorId, queueDate, token)` replacing the older one |
| `manual-opd-token-unique.sql` | unique index on OPD tokens per doctor per day |
| `manual-patient-age-asof-year.sql` | `Patient.ageAsOfYear` |
| `manual-patient-chat.sql` | `PatientChatMessage`, `PatientSupervisor` tables |
| `manual-patient-drug-safety.sql` | `PatientDrugSafety` table |
| `manual-patient-family-hm.sql` | `Patient.hmSelectedDrugs`, `familyMembers` |
| `manual-patient-files.sql` | `PatientFile` table |
| `manual-patient-hm-symptom-dates.sql` | `Patient.hmSymptomDates` |
| `manual-patient-image-thumbs.sql` | `Patient.imageThumbs` |
| `manual-patient-images.sql` | `Patient.prescriptionImages`, `reportImages` |
| `manual-patient-last-rx-image-key.sql` | `Patient.lastRxImageKey` |
| `manual-patient-nid.sql` | `Patient.nid` |
| `manual-nid-encrypted.sql` | `Patient.nidEnc`, `nidHash` + index, `User.nidNoEnc` (applied to production 29/12/2026). Apply BEFORE the release that reads it: every read of a Patient or a User answers P2022 without it |
| `manual-final-diagnosis-notes.sql` | `Prescription.finalDiagnosisNotes` (applied 07/12/2026) |
| `manual-prescription-draft.sql` | `PrescriptionDraft` table |
| `manual-prescription-plan.sql` | `Prescription.plan` |
| `manual-revision-notes.sql` | `DoctorRevisionNote` table |
| `manual-rx-habits.sql` | `DoctorRxHabit` table + `text_pattern_ops` index; `PrescriptionItem(prescriptionId)` index |
| `manual-rxitem-iscont.sql` | `PrescriptionItem.isCont` |
| `manual-rxitem-sf-isnote.sql` | `PrescriptionItem.isNote`, `sf` |
| `manual-sms-wallet.sql` | `SmsWallet`, `SmsLedger`, `SmsSendJob`, `PaymentRequest` tables; balance `CHECK >= 0` |
| `manual-soft-delete.sql` | `User.deletedAt` + index |
| `manual-supervised-draft.sql` | `SupervisedDraft` table |
| `manual-wire-localstorage.sql` | `Prescription.previousComplaints`, `PrescriptionLayout.rxType` / `opdLayout`, `Patient.hmDrugDates`, `PrescriptionTemplate` table |

Tests never touch this database. Database-backed tests use the throwaway container on `127.0.0.1:5544`, built by `cd server && npm run test:db` (the one place `prisma db push` is allowed, forced to that container).

## Related

- [ARCHITECTURE.md](ARCHITECTURE.md) — how requests reach these tables and which guard decides whose rows they are
- [APP-FLOW.md](APP-FLOW.md) — which screen writes which table
- [DOMAIN.md](DOMAIN.md) (glossary) and [`domain/`](domain/) — the physician's decisions behind the shapes above
- [`rules/`](rules/README.md) — the rules per topic (`db-and-prisma.md`, `opd.md`, `sms-and-payment.md`, `records-page.md`, `rx-alerts.md`, …); [`FUNCTIONAL-AUDIT.md`](FUNCTIONAL-AUDIT.md) — index of the open threads in [`audit/`](audit/)
