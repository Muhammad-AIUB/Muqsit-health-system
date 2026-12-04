// The pad alignment test page — Prescription settings → Page Setup → "Print
// test page" (physician's report, 04/12/2026: printed text lands on the line
// pre-printed on the pad, and the alignment does not match).
//
// The doctor prints this on their own pad and holds it to the light. It shows,
// on paper, the box the prescription prints inside: a dashed line at each of
// the four margins and at the line between the two columns, each labelled
// with the value that prints, and a ruler in real units. Three different
// causes look alike on a prescription and come apart here:
//   - the printer shifts the paper: every dashed line is off by the SAME
//     distance from the pad's line;
//   - the print dialog scales the page: the ruler does not measure what it
//     says (10 cm, 4 in) and the gaps grow across the page;
//   - the margins as measured are not the pad's: the gap differs per edge.
//
// ⚕️ Its lines are only worth anything if they fall where the prescription's
// printing starts and ends. So the page size and margins come from
// `pageBox` and the column line from `bodyShares` — the very answers
// `buildPrescriptionHtml` prints with — never a second derivation of them
// (pinned in `padTestPage.test.ts`: the `@page` rule is the prescription's,
// byte for byte). It carries no patient and nothing clinical.

import { bodyShares, pageBox, type PrescriptionBody, type PrescriptionDoc } from "./prescriptionDoc";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * A ruler in real units. `vertical` turns it to run down the page. The
 * drawing's own units are a hundredth of the page's unit, so its width or
 * height in `cm` / `in` is exact and nothing is scaled to fit.
 */
function ruler(unit: "in" | "cm", length: number, vertical: boolean): string {
  const H = unit === "cm" ? 80 : 32; // 0.8 cm, or 0.32 in, deep
  const sub = unit === "cm" ? 10 : 8; // mm, or eighths of an inch
  const step = 100 / sub;
  const sw = unit === "cm" ? 1.5 : 0.6; // ≈ 0.15 mm either way
  const fs = H * 0.3;
  const parts: string[] = [];
  for (let i = 0; i <= length * sub; i++) {
    const at = i * step;
    const len = i % sub === 0 ? H * 0.6 : i % (sub / 2) === 0 ? H * 0.42 : H * 0.25;
    parts.push(vertical
      ? `<line x1="0" y1="${at}" x2="${len}" y2="${at}" />`
      : `<line x1="${at}" y1="0" x2="${at}" y2="${len}" />`);
    if (i % sub === 0) {
      const n = i / sub;
      // the number sits beside its mark, nudged inside the drawing at either end
      const pos = Math.min(Math.max(at, fs * 0.4), length * 100 - fs * 0.4);
      parts.push(vertical
        ? `<text x="${H * 0.66}" y="${pos}" dominant-baseline="middle">${n}</text>`
        : `<text x="${pos}" y="${H * 0.92}" text-anchor="middle">${n}</text>`);
    }
  }
  const axis = vertical
    ? `<line x1="0" y1="0" x2="0" y2="${length * 100}" />`
    : `<line x1="0" y1="0" x2="${length * 100}" y2="0" />`;
  const g = `<g stroke="#000" stroke-width="${sw}">${axis}${parts.filter((p) => p.startsWith("<line")).join("")}</g>`;
  const t = `<g font-family="Arial, sans-serif" font-size="${fs}" fill="#000">${parts.filter((p) => p.startsWith("<text")).join("")}</g>`;
  return vertical
    ? `<svg class="ruler-v" height="${length}${unit}" width="${H / 100}${unit}" viewBox="0 0 ${H} ${length * 100}" xmlns="http://www.w3.org/2000/svg">${g}${t}</svg>`
    : `<svg class="ruler-h" width="${length}${unit}" height="${H / 100}${unit}" viewBox="0 0 ${length * 100} ${H}" xmlns="http://www.w3.org/2000/svg">${g}${t}</svg>`;
}

/** The longest whole-unit ruler that fits `room`, at most `cap`; 0 when none does. */
const rulerLength = (room: number, cap: number) =>
  Number.isFinite(room) ? Math.max(0, Math.min(cap, Math.floor(room))) : 0;

/**
 * The alignment test page for these page settings — the values on the Page
 * Setup screen (saved or not), so the doctor can try a margin before saving it.
 */
export function buildPadTestHtml(page?: PrescriptionDoc["page"], body?: PrescriptionBody): string {
  const b = pageBox(page);
  const u = b.unit;
  const val = (v: string) => `${esc(v)} ${u}`;
  const css = (v: string) => `${v}${u}`;

  const left = bodyShares(page, body).left;
  const printableW = parseFloat(b.width) - parseFloat(b.left) - parseFloat(b.right);
  const printableH = parseFloat(b.height) - parseFloat(b.top) - parseFloat(b.bottom);
  const cap = u === "cm" ? 10 : 4;
  const hLen = rulerLength(printableW, cap);
  // The vertical ruler starts below the top label and must stop above the
  // horizontal one at the foot (≈ 1.3 cm / 0.5 in from the bottom edge).
  const vLen = rulerLength(printableH - (u === "cm" ? 2 : 1), cap);
  const sizeWord = u === "cm" ? `${hLen} cm` : `${hLen} in`;

  return `<!doctype html>
<html><head><meta charset="utf-8" />
<title>Pad alignment test page</title>
<style>
  * { box-sizing: border-box; }
  @page { size: ${css(b.width)} ${css(b.height)}; margin: ${css(b.top)} ${css(b.right)} ${css(b.bottom)} ${css(b.left)}; }
  html, body { margin: 0; }
  body { font-family: Arial, sans-serif; color: #000; background: #f0f0f0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  /* On screen: the paper, with the margins shaded (nothing prints there). */
  .sheet { position: relative; width: ${css(b.width)}; height: ${css(b.height)}; margin: 16px auto; background: #e6e6e6; box-shadow: 0 2px 12px rgba(0,0,0,.15); }
  .area { position: absolute; top: ${css(b.top)}; right: ${css(b.right)}; bottom: ${css(b.bottom)}; left: ${css(b.left)}; background: #fff; border: 1px dashed #000; overflow: hidden; }
  /* On paper: the @page margins above place the box; it fills what they leave,
     so its dashed edge IS the edge of the prescription's printing. Fixed, so
     the page has no flow content and prints exactly one sheet. */
  @media print {
    body { background: #fff; }
    .sheet { position: static; width: auto; height: auto; margin: 0; background: none; box-shadow: none; }
    .area { position: fixed; inset: 0; }
  }
  .col-line { position: absolute; top: 0; bottom: 0; border-left: 1px dashed #000; }
  .col-tag { position: absolute; top: 22px; transform: translateX(4px); font-size: 9px; white-space: nowrap; }
  /* Labels sit on white so the column line never runs through their words; the
     side labels sit below the instructions, which are on white too. */
  .edge { position: absolute; font-size: 10px; font-weight: 700; white-space: nowrap; background: #fff; padding: 0 3px; }
  .edge.top { top: 3px; left: 50%; transform: translateX(-50%); }
  .edge.bottom { bottom: 3px; left: 50%; transform: translateX(-50%); }
  .edge.left { top: 72%; left: ${u === "cm" ? "0.9cm" : "0.36in"}; } /* clear of the vertical ruler */
  .edge.right { top: 72%; right: 3px; }
  .ruler-h { position: absolute; left: 0; bottom: 18px; }
  .ruler-v { position: absolute; left: 0; top: 18px; }
  .note { position: absolute; top: 34%; left: 12%; right: 12%; font-size: 10.5px; line-height: 1.45; background: #fff; }
  .note h1 { font-size: 13px; margin: 0 0 4px; }
  .note p { margin: 0 0 3px; }
</style></head>
<body>
<div class="sheet"><div class="area">
  <div class="edge top">&uarr; Top margin: ${val(b.top)} &mdash; printing starts at this line</div>
  <div class="edge bottom">&darr; Bottom margin: ${val(b.bottom)} &mdash; printing ends at this line</div>
  <div class="edge left">&larr; Left margin: ${val(b.left)}</div>
  <div class="edge right">Right margin: ${val(b.right)} &rarr;</div>
  <div class="col-line" style="left: ${(left * 100).toFixed(4)}%"></div>
  <div class="col-tag" style="left: ${(left * 100).toFixed(4)}%">column line</div>
  ${hLen > 0 ? ruler(u, hLen, false) : ""}
  ${vLen > 0 ? ruler(u, vLen, true) : ""}
  <div class="note">
    <h1>Pad alignment test page</h1>
    <p>Page: ${esc(b.width)} × ${esc(b.height)} ${u}. Nothing on this page is a prescription.</p>
    <p>1. Print this page on your prescription pad.</p>
    <p>2. Measure the ruler${hLen > 0 ? ` with a scale: it must be exactly ${sizeWord}` : ""}. If it is not, the print dialog is resizing the page: set Scale to 100 (or Default), Margins to Default, and Paper size to your pad.</p>
    <p>3. The dashed box is where a prescription prints. If a dashed line sits on or past a line printed on your pad, change that margin in Page Setup by the gap you measure, and print this page again.</p>
  </div>
</div></div>
</body></html>`;
}
