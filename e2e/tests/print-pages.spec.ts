import type { Page } from '@playwright/test';
import { buildPrescriptionHtml, type PrescriptionDoc } from '../../client/src/lib/prescriptionDoc';
import { expect, test } from './helpers';

// ⚕️ How many sheets of paper a prescription takes. Only a browser that lays the
// page out and cuts it into PDF pages can say, so these print the real builder's
// document in Chromium and count the pages. No login and no server data: the
// document is set straight into a tab.
// (docs/rules/printing.md, "A page that holds only the foot".)

// What the header editor holds after a header is PASTED into it from a word
// processor, once PrescriptionView has sanitised it: paragraphs, which carry a
// top margin. (A TYPED header is bare text and <div>s, which do not.)
const PASTED_HEADER =
  '<p><b>Prof. Dr. Example Rahman</b></p><p>MBBS, FCPS (Medicine)</p><p>Consultant, Department of Medicine</p>';

const doc = (medicines: number, over: Partial<PrescriptionDoc> = {}): PrescriptionDoc => ({
  doctorName: 'Dr Test',
  patient: {
    name: 'Test Patient', age: '45', gender: 'Male', address: 'Test address', weight: '70',
    date: '10/12/2026', phone: '01500000000',
  },
  clinical: [{ label: 'Chief complaints', items: ['Test line one', 'Test line two'] }],
  rx: Array.from({ length: medicines }, (_, i) => ({
    drug: `Tablet. Medicine${i + 1} 500 mg`, dose: '1+0+1', duration: '7 days', instruction: 'After meal',
  })),
  advice: ['Advice line one', 'Advice line two'],
  adviceTest: ['Test line'],
  followUp: '7 days',
  ...over,
});

const header = (html: string) => ({ split: false, align: 'left', html, leftHtml: '', rightHtml: '' });

async function printed(page: Page, html: string) {
  await page.setContent(html, { waitUntil: 'load' });
  const k = await page.evaluate(() =>
    Number((document.querySelector('.sheet') as HTMLElement).style.getPropertyValue('--k')));
  const pdf = await page.pdf({ preferCSSPageSize: true });
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page(?![a-z])/g) ?? []).length;
  return { k, pages };
}

test('a header pasted as paragraphs: a sheet the fill factor grew prints on one page', async ({ page }) => {
  const sheets = [];
  for (let medicines = 7; medicines <= 14; medicines++) {
    const html = buildPrescriptionHtml(doc(medicines, { header: header(PASTED_HEADER) }));
    sheets.push({ medicines, ...(await printed(page, html)) });
  }
  // The sweep reaches the limit: somewhere the page's height held the type back,
  // and somewhere the prescription really does need a second page.
  expect(sheets.some((s) => s.k > 1 && s.k < 1.15), JSON.stringify(sheets)).toBe(true);
  expect(sheets.some((s) => s.pages > 1), JSON.stringify(sheets)).toBe(true);
  // The script only grows the type of a sheet it has measured as one page.
  expect(sheets.filter((s) => s.k > 1 && s.pages !== 1)).toEqual([]);
});

test('blank space left under the last line never prints a page holding only the foot', async ({ page }) => {
  // No follow-up line, so the sheet ends with a block and its bottom margin. The
  // type is held at its floor and one header line sets the height to the pixel.
  const build = (lineHeight: number) =>
    buildPrescriptionHtml(doc(3, { followUp: '', header: header(`<div style="line-height: ${lineHeight}px">Chamber</div>`) }))
      .replace(/data-kmax="[\d.]+"/, 'data-kmax="1"');
  const overshoot = async (lineHeight: number) => {
    await page.setContent(build(lineHeight), { waitUntil: 'load' });
    return page.evaluate(() => {
      const sheet = document.querySelector('.sheet') as HTMLElement;
      const h = (q: string) => (sheet.querySelector(q) as HTMLElement).getBoundingClientRect().height;
      return h('.pagecontent') + h('.pagefoot') - Number(sheet.dataset.availH);
    });
  };
  const base = await overshoot(100);
  // 6px over: less than the last block's bottom margin, so every line fits.
  expect((await printed(page, build(100 + Math.round(6 - base)))).pages).toBe(1);
  // 40px over: real lines do not fit, and the test can see a second page.
  expect((await printed(page, build(100 + Math.round(40 - base)))).pages).toBe(2);
});
