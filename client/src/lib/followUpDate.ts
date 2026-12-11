// The date a follow-up falls on: the visit date plus the number the doctor
// typed (a month counts as 30 days — physician's rule, 2026-12-12). The doctor
// can push it on a day at a time (+1) when that weekday is a day they do not sit.
// Pure calendar arithmetic in UTC, so the machine's time zone never moves a day.
import { toBnDigits } from "./rxLanguage";

const EN_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const BN_DAYS = ["রবিবার", "সোমবার", "মঙ্গলবার", "বুধবার", "বৃহস্পতিবার", "শুক্রবার", "শনিবার"];
const BN_MONTHS = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"];

/** Days from the visit to the follow-up, or null when the number is not a whole number above 0. */
export const followUpDays = (num: string, unit: string): number | null => {
  const n = Number(num);
  if (!num.trim() || !Number.isInteger(n) || n < 1) return null;
  return unit === "month" ? n * 30 : n;
};

/** `visitIso` is `yyyy-mm-dd`; returns the follow-up day (UTC midnight), or null if anything is unreadable. */
export const followUpDate = (visitIso: string, num: string, unit: string, shiftDays = 0): Date | null => {
  const days = followUpDays(num, unit);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(visitIso || "");
  if (days === null || !m) return null;
  const y = Number(m[1]), mo = Number(m[2]) - 1, d = Number(m[3]);
  const base = new Date(Date.UTC(y, mo, d));
  if (base.getUTCFullYear() !== y || base.getUTCMonth() !== mo || base.getUTCDate() !== d) return null;
  return new Date(base.getTime() + (days + shiftDays) * 86400000);
};

export const followUpDateText = (date: Date, lang: "en" | "bn"): string => {
  const wd = date.getUTCDay(), mo = date.getUTCMonth(), d = date.getUTCDate(), y = date.getUTCFullYear();
  if (lang === "bn") return `${BN_DAYS[wd]}, ${toBnDigits(String(d))} ${BN_MONTHS[mo]}, ${toBnDigits(String(y))}`;
  return `${EN_DAYS[wd]}, ${EN_MONTHS[mo]} ${d}, ${y}`;
};

export const followUpLine = (date: Date, lang: "en" | "bn"): string =>
  lang === "bn" ? `পরবর্তী ফলো-আপের তারিখ: ${followUpDateText(date, "bn")}` : `Next follow up date : ${followUpDateText(date, "en")}`;
