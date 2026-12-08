import {
  API_URL, DIAGNOSIS, NAPA, addFieldLine, addMedicine, apiPatientsByMobile, apiPrescriptions,
  createPatient, expect, login, mobileLookup, newRxButton, padRow, test, uniqueMobile,
} from './helpers';

test('typed content survives a reload: the auto-saved draft restores patient and editor', async ({ page }) => {
  await login(page, 'restore');
  const name = 'Restore Test Patient';
  const mobile = uniqueMobile();
  await createPatient(page, mobile, name);

  // The debounced auto-save that carries everything typed below. Armed before
  // the edits so it cannot be missed.
  const autoSaved = page.waitForResponse((r) => {
    const body = r.request().postData() ?? '';
    return r.url() === `${API_URL}/prescription-draft`
      && r.request().method() === 'PUT'
      && r.ok()
      && body.includes(NAPA.label) && body.includes(NAPA.duration) && body.includes(DIAGNOSIS);
  }, { timeout: 60_000 });

  await addMedicine(page, 0, NAPA);
  await addFieldLine(page, 'Final diagnosis', DIAGNOSIS);
  await autoSaved;

  await page.reload();

  // The patient is back, locked in as the loaded patient…
  await expect(newRxButton(page)).toBeVisible();
  await expect(page.getByPlaceholder('Patient name')).toHaveValue(name);
  // BRITTLE: the locked mobile box has no label, placeholder or role of its own;
  // it is found as the input beside the "New Prescription" button.
  await expect(newRxButton(page).locator('xpath=preceding-sibling::input')).toHaveValue(mobile);
  // …and so is what was typed.
  const row = padRow(page, 0);
  await expect(row.locator('input').first()).toHaveValue(NAPA.label);
  await expect(row.getByPlaceholder('dose')).toHaveValue(NAPA.dose);
  await expect(row.getByPlaceholder('duration')).toHaveValue(NAPA.duration);
  // .first(): the activity feed lower on the page repeats the line once it has
  // been logged; the clinical column comes first in the document.
  await expect(page.getByText(DIAGNOSIS, { exact: true }).first()).toBeVisible();

  // A draft is not a prescription: nothing was saved as one.
  const [patient] = await apiPatientsByMobile(page, mobile);
  expect(await apiPrescriptions(page, patient.id)).toEqual([]);
});

// ⚕️ 09/12/2026. A page load that is not a fresh sign-in (a reload, a new tab,
// the app opened again with the session still valid) asks for the stored
// draft, and the mobile box is there before the draft arrives. On a slow
// connection a doctor types the NEXT patient's number in that moment; the late
// draft used to be laid over it and put the LAST patient back in its place.
// The draft's request is held here until the number is typed, so the order is
// the slow connection's every time (`MuqsitContext.test.tsx` G6c pins the same
// rule without a browser).
test('a number typed while the stored draft is on its way is not overwritten by it', async ({ page }) => {
  await login(page, 'restoreLate');
  // The stored draft names the patient itself, not only their name: the
  // reload has a patient to put back.
  const draftHoldsPatient = page.waitForResponse((r) => {
    const body = r.request().postData() ?? '';
    return r.url() === `${API_URL}/prescription-draft` && r.request().method() === 'PUT'
      && body.includes('"ptName":"Last Patient"') && /"currentPatientId":"[^"]+"/.test(body);
  });
  await createPatient(page, uniqueMobile(), 'Last Patient');
  await draftHoldsPatient;

  // The reload's request for the draft waits until the next number is typed.
  let release!: () => void;
  const typed = new Promise<void>((r) => { release = r; });
  await page.route(`${API_URL}/prescription-draft`, async (route) => {
    if (route.request().method() === 'GET') await typed;
    await route.fallback();
  });
  // The answer reaching the browser is not the draft being dealt with: the
  // code before this rule still read the draft's patient, a request later, and
  // only then put them back — every check below could pass in that gap. What
  // is waited for is the app's own word that the draft was dropped: nothing on
  // the screen changes when it is, and no write follows it (the dropped draft
  // stays stored until a patient is opened). Armed before the reload.
  const draftDropped = page.waitForEvent('console', (m) => m.text().startsWith('[draft] the editor moved on before the stored draft arrived'));
  await page.reload();
  const next = uniqueMobile();
  await mobileLookup(page).fill(next);
  release();
  await draftDropped;

  // The number stays, the lookup answers for it, and the last patient is not
  // put back in its place.
  await expect(page.getByRole('button', { name: /No patient on this number/ })).toBeVisible();
  await expect(mobileLookup(page)).toHaveValue(next);
  await expect(newRxButton(page)).toHaveCount(0);
  await expect(page.getByPlaceholder('Patient name')).not.toHaveValue('Last Patient');
});
