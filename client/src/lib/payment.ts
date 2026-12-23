import { toEnDigits } from "./rxLanguage";

// The most one payment can be, as the server has it (POST /payments/checkout).
export const MAX_TAKA = 1_000_000;

/**
 * An amount of taka as typed: a whole number, in English or Bangla digits (a
 * phone's own Bangla keyboard types ১০০). null for anything else — never the
 * start of what was typed, and never digits picked out of it: `100.50` read so
 * would be 10050 taka.
 */
export function readTaka(text: string): number | null {
  const t = toEnDigits(text.trim());
  return /^\d+$/.test(t) ? Number(t) : null;
}

/** What is wrong with the amount, in words; null when it can be paid. */
export function takaProblem(text: string): string | null {
  if (text.trim() === "") return "Enter the amount you pay.";
  const n = readTaka(text);
  if (n === null || n < 1) return "The amount must be a whole number of taka, in digits only.";
  if (n > MAX_TAKA) return `The most that can be paid at one time is ${MAX_TAKA} taka.`;
  return null;
}
