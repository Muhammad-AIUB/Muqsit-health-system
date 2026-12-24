# Admin console

> **Read this before changing the code it covers.** Named in these rules: `admin.service.ts#hardDelete`, `accessibleWhere()`, `Patient.doctorId`.
>
> "At a glance" is an index written on 2026-11-15: one line per entry, to find the one you need. **The entry itself, under "The rules, in full", is what counts** — it was moved here word for word from `server/CLAUDE.md`; nothing was reworded. Where an entry says "above", "below", or names a section of a `CLAUDE.md`, that text is now in one of the files of `docs/rules/` ([index](README.md)).

## At a glance

- Deleting a doctor must not delete their patients: `hardDelete` relies on `onDelete: SetNull`; orphans are unreachable; findability needs its own access design, never bolted onto a delete path.
- Suspend has no end date: only Unsuspend (approve) or a move to a tier ends it; Trash and a second sign-up never do.

- "View details" opens the account's own page in the SAME tab (Back + Profile / Dr's patient data / Profile settings), not a print-only new tab; Back returns to the list the account is in (`?tab=`).
- Dr's patient data is the doctor's own Statistics, read only, through the same service and chamber rule (`chamber-scope.ts`); reading it never writes (no default chamber is made); the admin's copy of the helpers is held to the client's by `client/src/lib/adminCopies.test.ts`.
- Profile settings: `isolated` and `hideMhsLogo` are saved the moment they are ticked, after asking in the page's own `Dialog`, and the box shows what the SERVER answered; role, tier and approval cannot be set through the route.
- Monthly subscription: a dropdown (Free / 500 / 1000 / Other…) and an end date, set by the admin alone, each asked first and shown as the SERVER answered; an end date more than 5 days past turns the account off, and the question says so — also when an account leaves Free with an old date on record.
- The Point system is the admin's alone: its own table (`DoctorPointScore`), never a `User` column, never in a doctor-facing answer; ten fixed criteria, whole numbers 1–10, the save is the whole set, nothing rounded or clamped.

---

# The rules, in full

## Suspend has no end date (owner, 13/12/2026)

The owner: "Date limit nai. Ami suspend korle jotokhon remove or move to primary or secondary na korle suspend ei thakbe." Asked the same day whether a move to Premium ends it too: yes.

- Nothing ends a suspension by time.
- It ends by the admin's hand only: **Unsuspend** (the approve route), or a move to **Primary**, **Secondary** or **Premium** (`admin.service.ts#setTier`). Until this date a move kept the suspension (finding #30); the owner's rule replaces that. A rejection is still never lifted by a move.
- Restoring from Trash to a tier is such a move; moving to Trash is not.
- Signing up again with the same email (possible while the email was never verified) keeps `suspended` (`auth.service.ts#register`); it used to reset the account to `pending`.
- The confirm box of Suspend and of a move says which of these happens. Pinned by `server/test/admin-suspend.int-spec.ts`.

## Account page — Profile settings, Point system, Dr's patient data (physician's sheet, 16/11/2026)

_New with this feature._ The sheet: "View details a click korle onne page a jabe na, click korle ai page a jabe" (Back; Profile · Dr's patient data · Profile settings).

- **Same tab, and a Back that knows where it came from.** `View details` is a `Link` to `/accounts/[id]` (it was `window.open(…, "_blank")`). Back goes to `/?tab=<list>`: Trash if the account is in Trash, else its tier. The list in `app/Dashboard.tsx` keeps which list is open in the address (`replaceState`, router state kept), so a reload and Back both return to it. Print / Save as PDF is on the Profile tab only; the print rules (everything outside `.doc` hidden) are unchanged.
- **Dr's patient data** ("11.11.26 ar moto dr jeita dekhbe oitai dekhbe") is the doctor's Settings → Statistics: Patient statistics (chamber, by days / by months, the bar chart, the five overall numbers) and Disease statistics. Read only and numbers only — no patient is named or opened. The routes are `GET /admin/users/:id/statistics/…`; they call `StatisticsService` and `resolveChamberScope` (the ONE copy of the chamber rule, also used by the doctor's own controller), so the admin and the doctor can never read a chamber differently. The chamber list is read straight from `OpdChamber` — `ChambersService.list` makes the default chamber on first read, and an admin looking at an account must not write into it. The admin's `lib/statistics.ts` and `BarChart.tsx` are COPIES of the client's (the admin is its own package) — edit one, edit both; `client/src/lib/adminCopies.test.ts` runs the same cases against both and the admin has no test runner of its own. Every answer is checked to BE the numbers before it is drawn, and a period is never shown under another's name (`useLoad` drops the old answer when the key changes).
- **Profile settings — two switches** (`PATCH /admin/users/:id/settings`). *Isolate this dr's system from others*: see `access-and-scoping.md` (it is read inside the reach query). *Remove MHS logo*: the practice's screens (`DesktopShell`, `MobileShell`) and the foot of every printed sheet leave the MHS mark off; "By EXHORT" stays — the physician's "developed by exhort thakbe", read as "stays as it is" (the wording "By" is unchanged; the app's name "Muqsit Health System" in the desktop header is not the logo and is not removed — the physician to say). Both reach the app through `GET /workstations` (the PRACTICE's setting: an assistant sees the practice's). Each change asks first, is logged with who made it, and is a boolean only: role, tier and approval cannot be set through it (pinned by an int test).
- **Point system** — ten criteria in the sheet's order (Integrity and honesty, Academic knowledge, Clinical competence, Communication, Professionalism, Empathy and behaviour, Clinical maturity, Teamwork and leadership, Accountability, Financial ethics), each `/10`: "Ami 1-10 er moddhe value boshaia save kore rakhbo". Decisions the builder took, for the physician to confirm (`docs/audit/admin.md`): whole numbers only (7.5 is refused, not rounded); a box left empty is "not scored", never 0; one Save for all ten, which replaces the whole set (so there is no read-modify-write to race on); the doctor never sees it. `server/src/admin/point-system.ts` is the one place the ten names and the range live; the admin's `lib/points.ts` only reads what was typed.

## Monthly subscription — the dropdown and the end date (owner's sheet of 11/12/2026, answers of 23/12/2026)

The sheet: the "Free" tick under Status becomes a dropdown, `Free / 500 / 1000 / Other`, and the date the subscription ends stands right after "Signed up". The answer of 23/12/2026: "subscription end haoar por protidin warning dibe 5din er moddhe pay na korle off hoa jabe".

- **The fee is the admin's alone to set.** Taka per month, a whole number from 1 to 1,000,000. The doctor sees it and pays fee × months; the server multiplies. `Other…` asks for the amount. A typed amount is refused when it is not a whole number, never rounded (thousands commas and Bangla digits are read). "Not set" is shown while no fee is set and cannot be chosen back. Choosing Free sends `freeAccess: true` alone, so the stored fee stays.
- **What a past date does.** Up to the end date: nothing. 1–5 days past: the doctor is warned every day ("ended" in the list). More than 5: the account is OFF for the doctor and their assistants until they pay or the date is changed ("off"). Nothing is deleted. No date, or a Free account: neither. The server decides (`server/src/payments/subscription.ts`); the word in the list is worked out from the date and today's Dhaka day, so `GRACE_DAYS` in `admin/src/lib/subscription.ts` must equal the server's.
- **The question says what will happen, for this account and this date.** Turning an account off is red. Two cases that are easy to miss, and why they have their own words: an account that LEAVES Free takes up whatever end date is on record, so an old one turns it off at that moment; and an account with no fee set cannot renew, so once it is off the doctor has no way back until the admin sets a fee.
- **What is shown is what the SERVER answered**, never what was chosen: the dropdown's value is always the saved one, and a change that failed leaves it and says why. The list takes the answer into its row and does not fetch every account again.
- **One copy.** The account list and Profile settings draw the same two controls (`admin/app/Subscription.tsx`) with the same words (`admin/src/lib/subscription.ts`). In Trash the date is shown without Edit.
- The word stands UNDER the date: beside it the list's four actions no longer fitted at 1280px (measured in a browser, 23/12/2026).
- **Online payments** (SMS payments page) are applied by the server. "Check again" asks the server to ask the gateway; the admin never marks a payment as paid.

## ⚠️ Rule 2 — the patient access model (do not widen casually)

_From `server/CLAUDE.md`._

**Deleting a doctor must not delete their patients.** A patient is not the property of the account that registered them: the same person returns to a different doctor and is found again by mobile. `admin.service.ts#hardDelete` therefore does a plain user delete and lets `Patient.doctorId`'s `onDelete: SetNull` keep the row, its demographics and its durable history (`investigationSummary`, `onExaminationSummary`, `drugHistory`, `familyMembers`). That doctor's own `Prescription` rows still cascade, which is consistent — they were never visible to another doctor. **Known gap:** `accessibleWhere()` matches `{ doctorId }` OR an assigned supervisor, so a patient left with `doctorId = null` is retained but **not reachable** through the mobile lookup. Making unowned patients findable exposes PII across practices and needs its own access design — do not bolt it onto a delete path. _(Closed 16/11/2026, not by this entry: the access design is the patient's own code — `docs/rules/access-and-scoping.md`, "Opened with the patient's own code". The lookup itself is still not widened.)_
