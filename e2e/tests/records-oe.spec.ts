import { API_URL, apiPatientsByMobile, createPatient, expect, login, mobileLookup, newRxButton, seed, test, uniqueMobile } from './helpers';

// The records page (physician's sheets 28/10 item 7, 31/10 item 3): each
// On-examination date says who wrote it, there is no Edit, Download is in its
// place, and the history sections follow the Investigation summary. Real
// browser, real API, throwaway database; names made up.

test('On examination names its author on the records page; the history sections follow', async ({ page }) => {
  await login(page, 'recordsOe');
  const mobile = uniqueMobile();
  await createPatient(page, mobile, 'Records Patient');
  const [p] = await apiPatientsByMobile(page, mobile);

  // A saved visit's findings, appended through the route Save & print uses.
  const res = await page.request.post(`${API_URL}/patients/${p.id}/on-examination`, {
    data: { entries: [{ date: '28/10/2026', text: 'BP: 120/80 mmHg' }, { date: '28/10/2026', text: 'Disease Hx: DM 10/01/2020' }] },
  });
  expect(res.status()).toBe(201);
  // The page shows the history as loaded with the patient: open them again, as
  // a doctor does (New Prescription, then the number). Not a reload: after one,
  // the page shows the patient restored from the auto-saved draft or the gate,
  // by whether the draft came first. A draft landing after the number was typed
  // took the lookup box away — an app defect, fixed 2026-12-09 (noteGateTyping,
  // G6c in docs/rules/editor-lifecycle.md; the race is restore.spec.ts's journey).
  await newRxButton(page).click();
  await mobileLookup(page).fill(mobile);
  await page.getByRole('button', { name: new RegExp(`^Records Patient ${mobile}`) }).click();
  await expect(page.getByPlaceholder('Patient name')).toHaveValue('Records Patient');

  await page.getByRole('button', { name: /Patient's Prescriptions and reports/ }).click();
  // Every section starts collapsed (physician's sheet 07/11/2026): the findings
  // are not on the page until the doctor opens the section with its arrow.
  const name = seed().doctors.recordsOe.name;
  const openOe = page.getByRole('button', { name: 'Expand On examination', exact: true });
  await expect(openOe).toBeVisible();
  await expect(openOe).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('BP: 120/80 mmHg')).toHaveCount(0);
  await openOe.click();
  await expect(page.getByRole('button', { name: 'Collapse On examination', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText(`by Dr. ${name}`).first()).toBeVisible();
  await expect(page.getByText('BP: 120/80 mmHg')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download On examination' })).toBeEnabled();
  // On examination has no Edit (31/10/2026). The one ✎ Edit on the page is the
  // Drug history's, which the owner has since 07/11/2026 (it is where a start
  // date or a duration is put right, and a medicine added).
  await expect(page.getByRole('button', { name: '✎ Edit' })).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Drug history' }).getByRole('button', { name: '✎ Edit' })).toHaveCount(1);

  const sections = page.getByRole('region');
  // Permissions, Imaging DICOM and the Total summary come after Diagnosis
  // history (physician's sheet 07/11/2026, `docs/rules/records-page.md`).
  await expect(sections).toHaveText([
    /Drug history/, /Patient's input/, /Disease and surgical history/, /Chief complaints history/, /Diagnosis history/,
    /Permissions/, /Imaging DICOM/, /Total summary of this patient/,
  ]);
  const history = page.getByRole('region', { name: 'Disease and surgical history' });
  await history.getByRole('button', { name: 'Expand Disease and surgical history', exact: true }).click();
  await expect(history).toContainText('DM 10/01/2020');
});
