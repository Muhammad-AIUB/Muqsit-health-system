# Authentication and sessions

> **Read this before changing the code it covers.** Named in these rules: `auth.service.ts#refresh`, `apiFetch`, `mhs_at`, `mhs_rt`, `publicUser()`, `revokeAllForUser`, `ROTATION_GRACE_MS`, `SMTP_HOST`, `SMTP_PASS`, `SMTP_USER`.
>
> "At a glance" is an index written on 2026-11-15: one line per entry, to find the one you need. **The entry itself, under "The rules, in full", is what counts** — it was moved here word for word from `server/CLAUDE.md`; nothing was reworded. Where an entry says "above", "below", or names a section of a `CLAUDE.md`, that text is now in one of the files of `docs/rules/` ([index](README.md)).

## At a glance

- Access `mhs_at` (15 min) + rotated refresh `mhs_rt` (path `/api/auth`), both httpOnly; `publicUser()` must keep returning `accountTier`.
- Keep the refresh rotation grace window (10 s, same User-Agent only) in `auth.service.ts#refresh`; a different/missing UA is theft; removing it logs everyone out on reload.
- A third cookie, `mhs_files` (path `/uploads`), is set and cleared with these two and opens stored files only ([`uploads.md`](uploads.md)).
- Client `apiFetch` refreshes once on 401 and logs out only on a definitive rejection; keep server semantics compatible.
- Password reset: same answer whether or not the account exists (one refusal message too), code kept under `reset:<userId>:<email>`, never for admin accounts, and a reset ends every session.
- Wrong passwords are counted per ACCOUNT (10 in 15 minutes → 429), not only per address; the try is counted before the password is compared, and an address the account signed in from in the last 30 days has its own count.
- How it works — `revokeAllForUser` is the admin evict path; sessions die within one access-token lifetime.
- How it works — Email (OTP, notifications) is nodemailer over SMTP env; without it the transporter is null and signup OTP won't arrive — configuration, not a bug.

---

# The rules, in full

## Auth architecture (don't regress these)

_From `server/CLAUDE.md`._

- Access token `mhs_at` (15 min) + refresh `mhs_rt` (rotated, path `/api/auth`), both httpOnly. `publicUser()` must keep returning `accountTier` — the client's tier gates read it from the login/refresh response.
- **Rotation grace window (10 s, same User-Agent only)** in `auth.service.ts#refresh` (`ROTATION_GRACE_MS`; was 30 s until the CSO pass): a just-rotated token presented again by the SAME browser while the family has a live successor is a benign concurrent-refresh race (multiple tabs / client+admin share the cookie) → issue a fresh token. A different or missing User-Agent inside the window is treated as theft. Only replay after the window, or against a dead family, revokes the family. Removing this brings back the "everyone logs out on reload" bug.
- Client `apiFetch` silently refreshes once on 401 and only logs out on a definitive rejection; keep server semantics compatible.
- `revokeAllForUser` is the admin evict path; sessions die within one access-token lifetime.

## Password reset (12/12/2026)

`auth/password-reset.service.ts`, `POST /auth/forgot-password` and `/auth/reset-password`.

- **Nothing says whether an account exists.** The request answers before the code is issued (so timing does not tell either), and every failed reset has one message.
- **Codes share the `EmailOtp` table with sign-up verification**, under `reset:<userId>:<email>`, which is not an email address: neither flow can spend or cancel the other's code, and no migration was needed.
- **Guessing is bounded per account, not only per IP:** 5 tries per code (claimed atomically), one code a minute, 5 codes an hour.
- **Admin accounts are left out** (a mailbox alone must not take over the back office), as are trashed and unverified ones.
- **A reset revokes every refresh token in the same transaction as the new hash.** An access token already issued lives until it expires (≤ 15 min).

## Login lock (28/12/2026)

`auth/login-lock.ts`, called by `auth.service.ts#login`. The throttler counts per address, so guesses spread over many addresses met no limit.

- **10 wrong passwords in 15 minutes, then 429 `LOGIN_LOCKED`** with the minutes left. The numbers are the builder's, not the owner's.
- **The try is counted before `bcrypt.compare`,** or guesses sent together would all pass one count. A right password and a password reset clear it. A refused try is not counted, so knocking never makes a lock longer.
- **An address the account had a session from in the last 30 days has its own count.** Otherwise anyone who knows a doctor's number could lock them out in clinic hours. Without such an address (a new phone) the doctor waits, or resets the password; sessions already open are never touched.
- **An identifier with no account is locked the same way,** or the lock would say which accounts exist.
- **In memory, like the throttler:** one API process. If the API is ever run as several, both have to move to a shared store.

## Gotchas

_From `server/CLAUDE.md`._

- Email (OTP verification, notifications) is nodemailer over SMTP — `SMTP_HOST/SMTP_USER/SMTP_PASS` env. Without them the transporter is null (dev): signup OTP won't arrive; that's configuration, not a bug.
