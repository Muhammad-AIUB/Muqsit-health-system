import { readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { Page } from '@playwright/test';
import {
  API_URL, DIAGNOSIS, NAPA, WEB_URL, addFieldLine, addMedicine, apiPatientsByMobile, createPatient, expect,
  login, mobileLookup, newRxButton, printFrame, saveAndOpenSheet, test, uniqueMobile,
} from './helpers';

// ⚕️ A stored file opens only for a signed-in browser (2026-12-29), and everything a
// doctor does with one still works — also when the 15-minute access cookie has run
// out on a screen left open, which is how every step here is run. Real browser,
// real API, throwaway database; the pictures and the scan are drawn here.

const UPLOADS = join(__dirname, '..', '..', 'server', 'uploads');
const FILES = `${new URL(API_URL).origin}/uploads`;
const mine: string[] = [];
test.afterEach(() => { for (const f of mine.splice(0)) rmSync(join(UPLOADS, f), { force: true }); });

/** A plain magenta picture on the API's disk; answers its address. */
async function picture(page: Page): Promise<string> {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 120; c.height = 60;
    const x = c.getContext('2d')!;
    x.fillStyle = '#ff00ff'; x.fillRect(0, 0, 120, 60);
    return c.toDataURL('image/png').split(',')[1];
  });
  const name = `e2e-${Date.now()}-${mine.length}.png`;
  writeFileSync(join(UPLOADS, name), Buffer.from(b64, 'base64'));
  mine.push(name);
  return `${FILES}/${name}`;
}

/** How many magenta pixels an image has: is the picture in it? */
const magenta = (page: Page, png: Buffer) => page.evaluate(async (b64) => {
  const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const x = c.getContext('2d')!;
  x.drawImage(bmp, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > 240 && d[i + 1] < 20 && d[i + 2] > 240) n += 1;
  return n;
}, png.toString('base64'));

/** A 16 × 16 greyscale slice, as a scanner writes it (explicit VR, little endian). */
function scan(): Buffer {
  const el = (g: number, e: number, vr: string, v: Buffer | string) => {
    let b = Buffer.isBuffer(v) ? v : Buffer.from(v, 'latin1');
    if (b.length % 2) b = Buffer.concat([b, Buffer.from(vr === 'UI' ? '\0' : ' ')]);
    const long = ['OB', 'OW'].includes(vr);
    const h = Buffer.alloc(long ? 12 : 8);
    h.writeUInt16LE(g, 0); h.writeUInt16LE(e, 2); h.write(vr, 4, 'latin1');
    if (long) h.writeUInt32LE(b.length, 8); else h.writeUInt16LE(b.length, 6);
    return Buffer.concat([h, b]);
  };
  const us = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
  const CT = '1.2.840.10008.5.1.4.1.1.2';
  const meta = Buffer.concat([
    el(2, 1, 'OB', Buffer.from([0, 1])), el(2, 2, 'UI', CT), el(2, 3, 'UI', '1.2.3.4'), el(2, 0x10, 'UI', '1.2.840.10008.1.2.1'),
  ]);
  const len = Buffer.alloc(4); len.writeUInt32LE(meta.length);
  const px = Buffer.alloc(512);
  for (let i = 0; i < 256; i += 1) px.writeUInt16LE(i * 4, i * 2);
  return Buffer.concat([
    Buffer.alloc(128), Buffer.from('DICM'), el(2, 0, 'UL', len), meta,
    el(8, 0x16, 'UI', CT), el(8, 0x18, 'UI', '1.2.3.4'), el(8, 0x60, 'CS', 'CT'),
    el(0x20, 0xd, 'UI', '1.2.3.1'), el(0x20, 0xe, 'UI', '1.2.3.2'), el(0x20, 0x13, 'IS', '1'),
    el(0x20, 0x32, 'DS', '0\\0\\0'), el(0x20, 0x37, 'DS', '1\\0\\0\\0\\1\\0'),
    el(0x28, 2, 'US', us(1)), el(0x28, 4, 'CS', 'MONOCHROME2'), el(0x28, 0x10, 'US', us(16)), el(0x28, 0x11, 'US', us(16)),
    el(0x28, 0x30, 'DS', '1\\1'), el(0x28, 0x100, 'US', us(16)), el(0x28, 0x101, 'US', us(16)), el(0x28, 0x102, 'US', us(15)),
    el(0x28, 0x103, 'US', us(0)), el(0x28, 0x1050, 'DS', '512'), el(0x28, 0x1051, 'DS', '1024'),
    el(0x7fe0, 0x10, 'OW', px),
  ]);
}

/** As after 15 minutes: the access cookie is gone, the session is not. */
const accessRunsOut = (page: Page) => page.context().clearCookies({ name: 'mhs_at' });

test('a signed-in doctor sees the photo, the reports, the PDF, the scan and the printed logo; nobody else opens them', async ({ page, browser }) => {
  await login(page, 'filesSignIn');
  const photo = await picture(page);
  const logo = await picture(page);
  const mobile = uniqueMobile();
  const made = await page.request.post(`${API_URL}/patients`, { data: { name: 'Files Patient', mobile } });
  expect(made.status(), await made.text()).toBe(201);
  const [{ id }] = await apiPatientsByMobile(page, mobile);
  const kept = await page.request.patch(`${API_URL}/patients/${id}`, { data: { pictureUrl: photo, reportImages: [photo, logo] } });
  expect(kept.status(), await kept.text()).toBe(200);
  const sent = await page.request.post(`${API_URL}/patients/${id}/files/dicom`, {
    multipart: { name: 'Test scan', fileDate: '01/12/2026', file: { name: 'a.dcm', mimeType: 'application/dicom', buffer: scan() } },
  });
  expect(sent.status(), await sent.text()).toBe(201);
  const dicomUrl = ((await sent.json()) as { url: string }).url;
  mine.push(dicomUrl.split('/').pop()!);
  const laid = await page.request.put(`${API_URL}/prescription-layout`, { data: { headerHtml: `<p>Test clinic <img src="${logo}" width="120" height="60"></p>` } });
  expect(laid.ok(), await laid.text()).toBe(true);

  // Somebody else, with the very same addresses.
  const stranger = await browser.newContext();
  for (const url of [photo, logo, dicomUrl]) expect((await stranger.request.get(url)).status(), url).toBe(401);
  await stranger.close();

  await page.reload();
  await expect(newRxButton(page).or(mobileLookup(page)).first()).toBeVisible();
  if (!(await mobileLookup(page).isVisible())) await newRxButton(page).click();
  await mobileLookup(page).fill(mobile);
  await page.getByRole('button', { name: /^Files Patient/ }).click();
  await expect(page.getByPlaceholder('Patient name')).toHaveValue('Files Patient');

  // The photo in the header.
  const drawn = (img: ReturnType<Page['locator']>) => expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(120);
  await drawn(page.getByRole('button', { name: /^Patient photo/ }).locator('img'));

  // The reports and their PDF.
  await page.getByRole('button', { name: /Patient's Prescriptions and reports/ }).click();
  await page.getByRole('button', { name: 'Expand All reports(image)', exact: true }).click();
  await accessRunsOut(page);
  await drawn(page.locator(`img[src="${logo}"]`).first());
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: '⤓ Download PDF' }).click();
  const pdf = readFileSync(await (await saved).path());
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(2);

  // The scan, in the viewer.
  const dicom = page.getByRole('region', { name: 'Imaging DICOM file' });
  const expand = page.getByRole('button', { name: /^Expand Imaging DICOM/ });
  await expand.click();
  await dicom.getByRole('button', { name: /^Open Test scan/ }).waitFor();
  await accessRunsOut(page);
  await dicom.getByRole('button', { name: /^Open Test scan/ }).click();
  const viewer = page.getByRole('dialog', { name: /DICOM viewer/ });
  await expect(viewer.getByRole('button', { name: 'Reset' })).toBeEnabled();
  await expect(viewer.getByRole('alert')).toHaveCount(0);
  await expect(viewer.locator('canvas').first()).toBeVisible();
  await viewer.getByRole('button', { name: 'Close viewer' }).click();

  // A scan that cannot be fetched says so: never an empty black screen.
  await page.route(dicomUrl, (route) => route.fulfill({
    status: 401, headers: { 'access-control-allow-origin': WEB_URL, 'access-control-allow-credentials': 'true' },
  }));
  await dicom.getByRole('button', { name: /^Open Test scan/ }).click();
  await expect(viewer.getByRole('alert')).toContainText('This scan could not be opened here.');
});

test('the printed sheet and the picture filed of it both carry the clinic\'s logo', async ({ page }) => {
  await login(page, 'filesLogo');
  const logo = await picture(page);
  const laid = await page.request.put(`${API_URL}/prescription-layout`, { data: { headerHtml: `<p>Test clinic <img src="${logo}" width="120" height="60"></p>` } });
  expect(laid.ok(), await laid.text()).toBe(true);
  // What Save & print files in the record: kept here instead of on the disk.
  const filed: Buffer[] = [];
  await page.route(`${API_URL}/uploads/image`, async (route) => {
    const body = route.request().postDataBuffer()!;
    const from = body.indexOf('\r\n\r\n') + 4;
    filed.push(body.subarray(from, body.lastIndexOf('\r\n--')));
    await route.fulfill({
      status: 201, contentType: 'application/json', body: JSON.stringify({ url: logo }),
      headers: { 'access-control-allow-origin': WEB_URL, 'access-control-allow-credentials': 'true' },
    });
  });
  await page.reload();
  await expect(newRxButton(page).or(mobileLookup(page)).first()).toBeVisible();
  if (!(await mobileLookup(page).isVisible())) await newRxButton(page).click();
  await createPatient(page, uniqueMobile(), 'Logo Patient');
  await addMedicine(page, 0, NAPA);
  await addFieldLine(page, 'Final diagnosis', DIAGNOSIS);
  await saveAndOpenSheet(page);
  const onSheet = printFrame(page).locator(`img[src="${logo}"]`);
  await expect.poll(() => onSheet.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(120);
  await expect.poll(() => filed.length, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(await magenta(page, filed[0]), 'the logo in the filed picture').toBeGreaterThan(5000);
});

test('the pictures chosen at sign-up are shown before any account exists', async ({ page }) => {
  await page.route(`${API_URL}/uploads/image`, (route) => route.fulfill({
    status: 201, contentType: 'application/json', body: JSON.stringify({ url: `${FILES}/not-openable.png` }),
    headers: { 'access-control-allow-origin': WEB_URL, 'access-control-allow-credentials': 'true' },
  }));
  await page.goto('/signup');
  await page.locator('input[type=file]').first().setInputFiles(join(__dirname, '..', '..', 'client', 'public', 'exort-logo.png'));
  const shown = page.locator('img[alt="profile"], img[alt="preview"]').first();
  await expect(shown).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => shown.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
});
