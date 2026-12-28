# Build, deploy, dependencies — open threads, known limits, decisions

> Part of the functional audit ([index](../FUNCTIONAL-AUDIT.md)). The rules for this code are in [`docs/rules/deploy-and-ops.md`](../rules/deploy-and-ops.md).
>
> "At a glance" is an index written on 2026-11-15; **the thread itself, under "The threads, in full", is what counts** — moved here word for word from `FUNCTIONAL-AUDIT.md`, in its original order. A status below is how the thread reads, not a check of the code: before acting on one, read it.

## At a glance

**To do — engineering work that is known and not done**

- **Not timed, and not known — check nginx gzip** — Real list sizes, production catalogue, phones, Firefox/Safari, VPS compression not timed; for the operator: check that nginx gzips `application/json`.
- **Nest 10 → 12** — `@nestjs/core` (moderate), `body-parser` (low), `lodash` via `@nestjs/config`; the multer override is a stopgap that comes out with this upgrade.
- **nodemailer 6.10.1 → 10.1.2+** — Seventeen advisories; addresses pass `@IsEmail()` first so exposure is low; major version, needs a real SMTP send to verify.
- **Non-breaking fixes, applied 28/12/2026** — server `qs`, `proxy-addr`, `multer` 2.5.0, `semver`; client and admin `nanoid`, `source-map-js`. What `npm audit` still lists needs the majors above.

**Closed — kept as the record of what was done or decided**

- **The deploy restarted production onto a failed build** — `set -e` ignored `&&` failures; each build now runs in a subshell, API first, and a failure stops the script before `pm2 restart all` (`deploy.yml`).
- **Next.js 14.2.35 → 15.5.31, React 18 → 19, both apps** (2026-12-28) — No Next.js advisory is left in `npm audit --omit=dev`; the pins, the `postcss` override and what was run are in the thread.
- **The image optimizer is off in both Next apps** — `images.unoptimized` closes GHSA-2xp9-vwfh-vxw4 (critical RCE via AVIF), GHSA-h64f-5h5j-jqjh and GHSA-3x4c-7xq6-9pq8 on an unused endpoint.
- **The server build fails on a `.ts` outside `src/` (`rootDir`)** — Instead of moving its output and 502ing.
- **`xlsx` 0.18.5 is not exposed** — No npm fix; both advisories are in READING a sheet and the app only writes one (`InvestigationDownload.tsx`); recorded so it is not looked at again.

---

# The threads, in full

## Open threads — decisions owed, not bugs (2026-07-27)

### Add Bulk Medicine (2026-10-13) — what it does not do, for the physician

- [ ] **Not timed, and not known:** how many medicines a real doctor's list
  holds (it was not read — the dev database is production); the production
  catalogue; a phone or an old tablet, where drawing costs several times a
  laptop's; Firefox and Safari; and whether the VPS compresses the answer —
  2,000 medicines are 550 KB of JSON, the API does not compress by itself,
  and on a hospital's Wi-Fi that matters more than any of the above. **For
  the operator:** check that nginx gzips `application/json`.

### Dependency advisories and the deploy script (2026-10-16)

Fixed on `siam` (before release):
- **The deploy restarted production onto a failed build and reported success.** `set -e` ignores a failure inside an `&&` chain. Each build now runs in a subshell, the API first, and a failure stops the script before `pm2 restart all` (`deploy.yml`; the workflow's own script was run with stubbed commands for each failure, before and after).
- **The image optimizer is off in both Next apps** (`images.unoptimized`). It closes GHSA-2xp9-vwfh-vxw4 (critical, remote code execution when an AVIF file is optimized), GHSA-h64f-5h5j-jqjh and GHSA-3x4c-7xq6-9pq8 on an endpoint nothing used.

- **The server build fails on a `.ts` outside `src/`** (`rootDir`) instead of moving its output and 502ing.

Open — each needs its own upgrade and its own verification pass:
- [x] **Next 14 → 15.5 in both apps — done 2026-12-28** (15.5.31, React 19.2.9; not deployed when this was written). Next 14.2 had no fix for its open advisories: remote code execution on Windows (GHSA-p293-qw3h-jr36) and denial of service through server components (GHSA-h25m-26qc-wcjf, GHSA-q4gf-8mx6-v5v3, GHSA-8h8q-6873-q5fj) among them. `npm audit --omit=dev` now lists nothing for `admin/`, and only `xlsx` for `client/` (below).
  - **Changed in the code:** `params` awaited in the two server pages and unwrapped with `use()` in the admin's account page; one type in `HealthTrendsChart.tsx`; `devIndicators: false` and `outputFileTracingRoot` in both `next.config.mjs`. The rest of the config is as it was. What to know about the pair: `docs/rules/deploy-and-ops.md`.
  - **Run, all on the local or the throwaway database:** typecheck, lint and production build of both apps, the client's 3799 tests, the server's 657 integration tests, every browser journey on `next dev` and on a production build. By hand: sign-in, a made-up patient added and opened again, a prescription written, saved and read back from the table, its print sheet; the admin's sign-in and account page.
  - **Not verified:** the build on the VPS (Linux); Safari and Firefox; a real DICOM or HEIC file opened by hand; the picture of the sheet that Save & print puts in the gallery (the local server refuses uploads by design); real data; a printed page on paper.
- [ ] **Nest 10 → 12:** `@nestjs/core` (an injection advisory, moderate), `body-parser` (low), and `lodash` through `@nestjs/config` (`_.template` and `_.unset` / `_.omit`; this app hands `@nestjs/config` env-var names, not request data). The multer override is a stopgap that comes out with this upgrade.
- [ ] **nodemailer 6.10.1 → 10.1.2+.** Seventeen advisories. The high ones are DoS in its address parser, plus file read / SSRF through `raw` messages and OAuth2 TLS validation (neither is used here). Every address that reaches it has passed `@IsEmail()` first (register / verify-OTP DTOs), which turns away the crafted address lists the DoS needs. Exposure is low, but it is a major version, and it needs a real SMTP send to verify.
- [x] **Non-breaking fixes, applied 28/12/2026** (`file-type` excepted: it comes with Nest). As they were listed: `qs` (request-parsing DoS, moderate); `proxy-addr` (critical, but only with a trusted SUBNET — `trust proxy 1` is a hop count and does not reach that code); `file-type` (only `@nestjs/common`'s file validators use it, and this app has its own check); `nanoid` and `source-map-js` (build time). `npm audit fix` without `--force` takes them: one lockfile change per app, with its own verification.
- **`xlsx` 0.18.5 is not exposed; recorded so it is not looked at again.** npm has no fix. Both advisories (prototype pollution, ReDoS) are in READING a sheet, and the app only writes one (`InvestigationDownload.tsx`: `aoa_to_sheet`, `writeFile`). A feature that reads an uploaded spreadsheet in the browser would change that.
