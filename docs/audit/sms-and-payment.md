# SMS and payment — open threads, known limits, decisions

> Part of the functional audit ([index](../FUNCTIONAL-AUDIT.md)). The rules for this code are in [`docs/rules/sms-and-payment.md`](../rules/sms-and-payment.md).
>
> "At a glance" is an index written on 2026-11-15; **the thread itself, under "The threads, in full", is what counts** — moved here word for word from `FUNCTIONAL-AUDIT.md`, in its original order. A status below is how the thread reads, not a check of the code: before acting on one, read it.

## At a glance

**Open — a decision or a confirmation is owed**

- **Still to confirm about the words (`appointment-message.ts`)** — Physician to confirm: no title when sex not recorded or Other (+5 more: Mr./Ms., punctuation, names not respelled, `BANGLA_DAY_PERIODS`, after-midnight serials).
- **Who gets one** — Physician to confirm skipping the already-seen (Done or printed); missing or non-Bangladeshi mobile numbers are listed, never guessed.
- **The count** — GSM-7 160/153, UCS-2 70/67 per part, 1 taka per message; provider said 128 characters, the sample is 131 or 127 code points — 2 messages either way.
- **Assistants can send** — From the doctor's wallet; only the doctor sees the history and makes payment requests. To confirm.
- **Sending again** — A patient sent the same message in the last 30 minutes makes Send ask "Send these SMS again?"; nothing sent by itself; a lost answer is "may have been sent", not retried.
- **Online payment: the builder's decisions** — No end day = never off; Free = never off; what stays open when off; months counted from the later of today and the end; smallest purchase 1 taka (+3 more). The owner to confirm.

**To do — engineering work that is known and not done**

- **No EPS payment has been completed** — Keys are empty; written from public samples and found to agree with EPS's own guide; first sandbox calls made 23/12/2026 (token, page, status), but no payment paid to the end. One paid sandbox payment and one small real one before go-live; questions for EPS listed.
- **A paid payment nobody comes back to waits** — No scheduled re-check and no IPN: it is applied when someone looks at it.
- **No real SMS has been sent** — No SMS keys here; tests use a fake gateway; real answers only pattern-checked (`SmsService`); delivery reports are not read.
- **SMS per chamber is not built** — The address is stored for it.

**Known limits and defects, recorded on purpose**

- **Off does not close every route** — wards, assistants, templates, the draft and `/supervised` have no `WorkstationGuard`.
- **Paying in the same tab leaves the page** — Typing the server refused while off is lost; the last stored draft returns.
- **A send cut short keeps its reservation** — Stays "sending"; after 30 minutes a new send is allowed; the reservation of unsent messages is not returned and there is no admin adjustment route yet.

**Closed — kept as the record of what was done or decided**

- **Online payment and the subscription — built (23/12/2026)** — EPS, Renew and Buy SMS, 5 days of grace then off, balances in SMS and doubled.
- **Payment: no gateway, no prices** — Answered by the owner: EPS; a fee per doctor; 1 SMS = 0.50 taka; an unpaid subscription is turned off after 5 days.
- **SMS to the queue and Settings → Payment — built** — Bangla/English preview of what the SERVER would send, `N SMS × 1 taka`, balance, Buy SMS; per-patient results; Payment page with balance, Renew, requests, history.
- **Answered by the physician (01/11/2026)** — জনাব for male, জনাবা for female from recorded sex; Bangla time wholly in Bangla; Renew is the monthly subscription.
- **The chamber is the queue's (01/11/2026, with multi-chamber merged)** — The SMS names the chamber chosen on screen (name and address); with neither, nothing built and Settings → Chambers is asked for.

---

# The threads, in full

## Online payment and the subscription (23/12/2026)

- [x] **Built.** The owner's sheet (11/12/2026) and four answers (23/12/2026): the gateway is EPS; SMS stay with 24bulksmsbd; the old balances are doubled; "subscription end haoar por protidin warning dibe 5din er moddhe pay na korle off hoa jabe". The admin sets the fee (`Free / 500 / 1000 / Other`) and the end day; the doctor renews 1–12 months or buys SMS (twice the taka) on EPS's page, and what was paid for is added by itself; five days of warning after the end day, then the practice is off. Rules: `docs/rules/sms-and-payment.md`; routes: `docs/API.md` §5.12e.

- [ ] **⚠️ No real EPS call has ever been made.** _(As written on 23/12/2026 before the merchant pack came; since then the guide was read and the sandbox called — the three entries below. What is still owed is a PAID payment.)_ Every `EPS_*` is empty. The adapter was written from EPS's public samples (github.com/EPS-PG) and third-party integrations; its formal guide is not public, and the tests use a made-up `fetch` and a made-up gateway. **Before go-live:** all six keys, `PUBLIC_URL` and `CLIENT_URL` on the VPS; one whole payment in EPS's sandbox; one small real payment, seen to arrive.
- [x] **Read against EPS's own guide (23/12/2026).** The merchant pack arrived: the guide (V5 live, V4 sandbox), a sandbox Postman collection, the footer images, and two credential documents. The adapter agrees with the guide on the routes, the hash (the guide's sample is now a test), the mandatory fields and the status answer; no code changed. The "Pay with EPS" strip is on Settings → Payment.
- [x] **First call to EPS's sandbox (23/12/2026).** The sandbox credentials are in the local `server/.env` (never in the repo). Through the adapter itself: a token, a 10-taka payment page opened, and its status read — unpaid, it reads `Cancel`, and the adapter calls it pending. Settings → Payment was opened at :3000 and shows the strip. Then through the app itself, with the API restarted: Buy SMS for 10 taka went to EPS's sandbox page ("Demo Merchant Eps", BDT 10.00); cancelled there, the browser came back through `PUBLIC_URL`'s cancel address to Settings → Payment, which said "The payment was cancelled. Nothing was taken by this app and nothing was added.", the balance still 0 SMS.
- [ ] **No payment has been paid to the end, in the sandbox or for real.** Owed: Buy SMS for 10 taka at :3000, pay on EPS's sandbox page with EPS's test card or wallet (not in the guide — ask EPS), come back, and see "received" and 20 SMS. Until then a `Success` answer, the return through `PUBLIC_URL`, and the amount check have only been tested against made-up answers.
- [ ] **The LIVE credentials are not placed anywhere.** They go only in the VPS's `.env` (six `EPS_*` with `EPS_BASE_URL=https://pgapi.eps.com.bd`, plus `PUBLIC_URL` and `CLIENT_URL`), by the owner, after the sandbox payment and `manual-online-payment.sql` on the live database.
- [ ] **EPS's footer strip** ("Pay with … Verified by EPS", desktop and mobile, light and dark) is meant for the merchant's public website. The doctor app has no public footer; it is not placed anywhere. The owner to say whether the public site (or the sign-in page) should carry it — EPS may ask for it before going live.
- [ ] **To ask EPS:** the smallest and largest amount; whether our server's address must be listed; how long a token lasts; the "Merchant IPN Integration" guide; whether a status can still change after "Failed".
- [ ] **`manual-online-payment.sql` is applied to the local database only** (23/12/2026, twice: the second run changed nothing). The live one needs the owner's yes, before the release.
- [ ] **The builder's decisions, for the owner to confirm:**
  - An account with no end day recorded (every account today) is never warned and never turned off.
  - A Free account is never warned or turned off, and has no Renew. It can still buy SMS.
  - A doctor whose fee the admin has not set sees "not set" and cannot renew.
  - "Off" refuses the practice's work, for the doctor and the assistants, and keeps sign-in, the profile and Settings → Payment. Nothing is deleted; paying turns it on at once.
  - The admin can type or correct the end day by hand. A day more than 5 days past turns the practice off at once.
  - Renewal counts from the later of today and the end day, by calendar months. A doctor who pays on the third day of grace gets whole months from that day: the three days are not charged. A period that starts on the 31st and passes through February ends on the 28th from then on.
  - The smallest SMS purchase is 1 taka; EPS may refuse small amounts, and its reason is shown.
  - A doctor with no mobile number in the profile is asked to add one before paying: EPS requires it and none is made up. The doctor's name, email and mobile are sent to EPS; "Dhaka, 1000" stands in for the billing address the account does not hold.
- [ ] **A payment that was made but nobody comes back to waits.** If the browser closes on the bank's page, nothing is added until someone looks: the doctor's payment address (`?payment=<id>`), or **Check again** in the admin's Online payments. There is no scheduled re-check and no IPN (EPS's server-to-server notice; its format is not public — if added, it should only trigger the same check).
- [ ] **A failed payment with a different amount** is for a person: the admin sees the reason, and there is still no route to add SMS by hand (the end day can be typed). Refunds are made in EPS's own dashboard.
- [ ] **"Off" does not close every route.** The ones without `WorkstationGuard` still answer: wards and ward teams, assistants, templates, print settings, the editor's draft, the device mirror, revision notes, medicine search, research, and `/supervised` (the list of other doctors' patients this doctor supervises). The app's off screen covers them; the server does not refuse them.
- [ ] **Paying in the same tab leaves the page**, so what was typed while the server was refusing (off) is lost; the last stored draft returns.

## Open threads — decisions owed, not bugs (2026-07-27)

### SMS to a day's queue, and Settings → Payment (01/11/2026) - open for the physician

- [x] **Built:** "Send SMS to all patients" beside Print Queue (today or a later day with someone queued) asks Bangla or English, then shows what the SERVER would send — each patient, the number as it will be sent, the exact message, how many SMS it counts as — the total (`N SMS × 1 taka`), the balance and Send; with the balance short it says "Not enough SMS balance." and offers "Buy SMS" (Settings → Payment) instead of Send. Results are shown per patient in words (sent / failed / not sent, with the gateway's reason). Settings → Payment, right after Profile: the balance, Renew and Buy SMS, the requests with their status, and the SMS history (`server/CLAUDE.md`, `opd`; `client/CLAUDE.md`, OPD queue).

- [ ] **No real SMS has been sent.** There are no SMS keys in this environment: every test uses a fake gateway. The gateway's real answers (what "success" looks like, whether a long Bangla message is accepted whole) are still only pattern-checked (`SmsService`); "sent" means the gateway accepted it — delivery reports are not read.
- [x] **Answered by the physician (01/11/2026):** the title — জনাব for a male patient, জনাবা for a female one, from the recorded sex; the Bangla time is written wholly in Bangla (Bangla digits and a part-of-day word, no AM/PM); Renew is the monthly subscription.
- [ ] **Still to confirm about the words** (`server/src/sms/appointment-message.ts`, both samples pinned in its spec, the Bangla one with জনাব):
  - A sex **not recorded, or Other**: no title at all, just the name (a title is never guessed). Is that right?
  - English uses **Mr. / Ms.** by the same rule — an assumption; the physician named only the Bangla words.
  - "Mr.jubayer" is written "Mr. jubayer," (a space after the title, a comma after the name); "dr." is kept in lower case as in the sample; " ." at the end is ".".
  - In Bangla, a name from the profile is not respelled: "Labaid-এ ডাক্তার Shahariar-এর সাথে…" where the sample has "ল্যাবএইড-এ ডাক্তার শাহরিয়ারের". A leading "Dr." in the profile's name is left off.
  - **Bangla part of the day:** only সন্ধ্যা (for 6:10 PM) was given. Used: ভোর 4:00–5:59, সকাল 6:00–11:59, দুপুর 12:00–14:59, বিকাল 15:00–17:59, সন্ধ্যা 18:00–19:59, রাত 20:00–3:59 (`BANGLA_DAY_PERIODS`). Still to confirm.
  - A serial whose time is after midnight is not sent (listed "The serial time falls after midnight") — no sample words it.
- [x] **The chamber is the queue's (01/11/2026, with multi-chamber merged):** the SMS reads the queue and schedule of the chamber chosen on the screen and names THAT chamber — its own name and address ("Ibn Sina, Kalabagan"); the main chamber, whose name the app gave it, by its address (copied from the profile's first chamber when it was made). No separate chamber is picked for the message. Neither name nor address → "Add this chamber's name or address in Settings → Chambers", nothing built. A long address makes every message longer (and may cost more); the preview shows it.
- [ ] **Who gets one:** every patient of the day in the queue's order, except a patient already seen (Done, or the prescription printed) and a number that is missing or not a Bangladeshi mobile (listed, never guessed). The physician to confirm skipping the already-seen.
- [ ] **The count:** GSM-7 160 / 153 per part, anything not in the GSM alphabet (all Bangla) UCS-2 70 / 67 per part; 1 taka per message counted. The provider's Bangla screenshot said 128 characters; the sample as typed here is 131 code points (য় as য + nukta) or 127 (one character) — 2 messages either way, which is what is charged.
- [ ] **Assistants can send** (the OPD queue is open to every assistant), from the doctor's wallet; only the doctor sees the history and makes payment requests. To confirm.
- [ ] **Sending again:** a patient sent the very same message in the last 30 minutes makes Send ask "Send these SMS again?" (patients would get it twice). Nothing is ever sent by itself; an answer that does not arrive is said as "may have been sent" and not retried.
- [x] _(Answered by the owner, 11/12 and 23/12/2026: the section below.)_ **Payment: no gateway, no prices.** No payment provider was named, and none is built (no bKash / Nagad). Buy SMS asks for the number of SMS and, optionally, the amount and a note; **Renew is the doctor's monthly subscription** (physician, 01/11/2026) and asks for an optional number of months, amount and note. The request goes to the admin (admin console → SMS payments), who adds the SMS after the payment has come in, or marks a renewal done. **No fee was given** (per month or per SMS package), and the account has no subscription expiry in the app — marking a renewal done changes nothing else. The physician / product owner to give the fee and say whether an unpaid subscription should do anything.
- [ ] **A send cut short** (the API restarting in the middle) keeps its reservation: it stays "sending", its results say what went so far, and after 30 minutes a new send is allowed. The reservation of the messages that did not go is not returned by itself, and there is no route for an admin adjustment yet.

### Multiple chambers (01/11/2026) - open for the physician

- [ ] **SMS per chamber** is not built (the address is stored for it).
