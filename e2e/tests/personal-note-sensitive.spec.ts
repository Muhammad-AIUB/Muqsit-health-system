import type { Locator, Page } from '@playwright/test';
import { API_URL, apiPatientsByMobile, createPatient, expect, login, test, uniqueMobile } from './helpers';

// ⚕️ What is pasted or dropped into a run marked "Sensitive information" stays
// marked: on the screen, in what is stored, and after the note is opened again
// and saved again. The server leaves out of a shared note only what is marked.
//
// It was not so until 23/12/2026. The mark is a link; a pasted link or a second
// paragraph ended it when the note was read back, and on a line of its own
// Chrome put the pasted words beside it. Only a real browser does either, so
// this is where it is held. Every name and every word here is made up.

const NOTE = 'My Personal Note for This Patient';
const MARK = 'a[href="mhs-sensitive:1"]';

/** The words of `html` that no mark holds, as a browser reads them. */
const unmarked = (page: Page, html: string) =>
  page.evaluate(([h, mark]) => {
    const body = new DOMParser().parseFromString(h, 'text/html').body;
    body.querySelectorAll(mark).forEach((a) => a.remove());
    return (body.textContent ?? '').replace(/\u200b/g, '').replace(/\s+/g, ' ').trim();
  }, [html, MARK]);

/** The words on the screen, in the editor, that no mark holds. */
const unmarkedNow = (editor: Locator) =>
  editor.evaluate((el, mark) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let out = '';
    for (let n = w.nextNode(); n; n = w.nextNode()) if (!n.parentElement!.closest(mark)) out += n.textContent;
    return out.replace(/\u200b/g, '').replace(/\s+/g, ' ').trim();
  }, MARK);

/** Copies `html` from a page of its own, as a doctor copies from a web page. */
async function copyFrom(page: Page, html: string) {
  const source = await page.context().newPage();
  await source.setContent(`<meta charset="utf-8"><div id="s">${html}</div>`);
  await source.evaluate(() => getSelection()!.selectAllChildren(document.querySelector('#s')!));
  await source.keyboard.press('Control+c');
  await source.close();
  await page.bringToFront();
}

async function openNote(page: Page): Promise<{ note: Locator; editor: Locator }> {
  await page.getByRole('button', { name: NOTE }).click();
  const note = page.getByRole('dialog', { name: NOTE });
  return { note, editor: note.locator('[contenteditable="true"]') };
}

const SOURCE = '<p>PASTEDONE <a href="https://x.test/a">PASTEDLINK</a> 10<sup>9</sup></p><p>PASTEDTWO</p>'
  + '<table><tr><td>PASTEDCELL</td><td><a href="https://x.test/b">PASTEDLAST</a></td></tr></table>';

test('⚕️ words pasted into sensitive text stay sensitive after the note is saved, opened and saved again', async ({ page }) => {
  const mobile = uniqueMobile();
  await login(page, 'notePaste');
  await createPatient(page, mobile, 'Note Patient Gamma');
  const [patient] = await apiPatientsByMobile(page, mobile);
  const stored = async () =>
    ((await (await page.request.get(`${API_URL}/patient-notes/${patient.id}`)).json()) as { blocks: { html: string }[] }).blocks[0].html;

  const { note, editor } = await openNote(page);
  const button = note.getByRole('button', { name: /Sensitive information/ });
  await editor.click();
  await page.keyboard.type('Open words');
  await page.keyboard.press('Enter'); // a line of its own: Chrome pastes beside the mark here
  await button.click();
  await page.keyboard.type('TYPEDBEFORE ');
  await copyFrom(page, SOURCE);
  await page.keyboard.press('Control+v');
  await page.keyboard.type(' TYPEDAFTER');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+Shift+v'); // as plain text
  await button.click();
  await page.keyboard.type(' open end');

  await expect(editor).toContainText('TYPEDAFTER');
  expect(await unmarkedNow(editor)).toBe('Open words open end');

  const save = async () => {
    await note.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor).toHaveCount(0);
  };
  await save();
  const first = await stored();
  expect(await unmarked(page, first)).toBe('Open words open end');
  for (const word of ['TYPEDBEFORE', 'PASTEDONE', 'PASTEDLINK', '10<sup>9</sup>', 'PASTEDTWO', 'PASTEDCELL', 'PASTEDLAST', 'TYPEDAFTER']) expect(first).toContain(word);
  await test.info().attach('saved note', { body: await note.screenshot(), contentType: 'image/png' });

  // Opened again, added to, saved again.
  await note.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: NOTE }).click();
  await note.getByRole('button', { name: '✎ Change' }).click();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' and more');
  await save();
  const second = await stored();
  expect(await unmarked(page, second)).toBe('Open words open end and more');
  expect(second).toContain('PASTEDLAST');
});

test('⚕️ one Ctrl+Z takes a paste out of sensitive text and nothing else, and words dropped there are marked', async ({ page }) => {
  await login(page, 'noteUndo');
  await createPatient(page, uniqueMobile(), 'Note Patient Delta');
  const { note, editor } = await openNote(page);
  await editor.click();
  await page.keyboard.type('MOVED stays');
  await page.keyboard.press('Enter');
  await note.getByRole('button', { name: /Sensitive information/ }).click();
  await page.keyboard.type('SECRETSECRET');

  await copyFrom(page, SOURCE);
  const before = await editor.innerText();
  await page.keyboard.press('Control+v');
  await expect(editor).toContainText('PASTEDLAST');
  await page.keyboard.press('Control+z');
  expect(await editor.innerText()).toBe(before);

  // MOVED, dragged into the middle of the sensitive word.
  const boxes = await editor.evaluate((el) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const find = (s: string) => {
      w.currentNode = el;
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.textContent!.includes(s)) return n;
      throw new Error(s);
    };
    const box = (s: string) => {
      const n = find(s);
      const r = document.createRange();
      const at = n.textContent!.indexOf(s);
      r.setStart(n, at); r.setEnd(n, at + s.length);
      const b = r.getBoundingClientRect();
      return { range: r, x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const from = box('MOVED');
    const to = box('SECRETSECRET');
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(from.range);
    return { from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y } };
  });
  await page.mouse.move(boxes.from.x, boxes.from.y);
  await page.mouse.down();
  await page.mouse.move(boxes.from.x + 8, boxes.from.y + 4, { steps: 4 });
  await page.mouse.move(boxes.to.x, boxes.to.y, { steps: 8 });
  await page.mouse.up();
  await expect(editor.locator(MARK).filter({ hasText: 'MOVED' }).first()).toBeVisible();
  expect(await unmarkedNow(editor)).toBe('stays');

  // Selected from before the dropped words into them, the button takes the mark off all of it.
  await editor.evaluate((el) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes: Node[] = [];
    for (let n = w.nextNode(); n; n = w.nextNode()) nodes.push(n);
    const moved = nodes.findIndex((n) => n.textContent!.includes('MOVED'));
    getSelection()!.setBaseAndExtent(nodes[moved - 1], nodes[moved - 1].textContent!.length - 2, nodes[moved], 3);
  });
  await note.getByRole('button', { name: /Sensitive information/ }).click();
  expect(await unmarkedNow(editor)).toMatch(/^stays ?[A-Z]{2}MOV$/);
});

test('⚕️ a note stored with a link inside sensitive text opens, and is saved again, marked to its end', async ({ page }) => {
  const mobile = uniqueMobile();
  await login(page, 'noteStored');
  await createPatient(page, mobile, 'Note Patient Epsilon');
  const [patient] = await apiPatientsByMobile(page, mobile);
  const url = `${API_URL}/patient-notes/${patient.id}`;
  const { note, editor } = await openNote(page);
  await editor.click();
  await page.keyboard.type('x');
  // The save is replaced on its way by a note as the old editor stored it.
  const old = 'Open <a href="mhs-sensitive:1">SECRET <a href="https://x.test/">LINKED</a> REST</a> end';
  const entries = `${url}/entries/*`;
  await page.route(entries, async (route) => {
    if (route.request().method() === 'GET') return route.continue();
    await route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), html: old }) });
  });
  await note.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.unroute(entries);
  await note.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Discard them' }).click({ timeout: 2000 }).catch(() => undefined);
  await expect(note).toHaveCount(0);

  await page.getByRole('button', { name: NOTE }).click();
  await expect(note.locator('.pn-view')).toContainText('REST');
  expect(await unmarked(page, await note.locator('.pn-view').innerHTML())).toBe('Open end');
  await note.getByRole('button', { name: '✎ Change' }).click();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('!');
  await note.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const saved = ((await (await page.request.get(url)).json()) as { blocks: { html: string }[] }).blocks[0];
  expect(await unmarked(page, saved.html)).toBe('Open end!');
  expect(saved.html).toContain('LINKED');
});
