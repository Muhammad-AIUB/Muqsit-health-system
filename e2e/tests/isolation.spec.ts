import {
  API_URL, DIAGNOSIS, NAPA, addFieldLine, addMedicine, apiPatientsByMobile, apiPrescriptions,
  assertGuard, createPatient, expect, guardContext, login, mobileLookup, newRxButton, saveAndOpenSheet, saveAndPrint, test,
  uniqueMobile,
} from './helpers';

// Another practice's patient on the number a doctor types (physician's sheet
// 16/11/2026, `docs/rules/access-and-scoping.md`): listed APART, under "Other
// doctors' patients on this number", by name (age and sex when known) and
// nothing else, marked as needing the patient's code — and nothing of the
// patient opens, on screen or through the API, until that code is entered.
// The code itself is never sent here: the test API has no SMS gateway, and a
// grant is pinned by `server/test/patient-access.int-spec.ts`.

test("another doctor looking up the same mobile sees the first doctor's patient only as one that needs the patient's code", async ({ page, browser }) => {
  // Doctor A: a patient with a saved prescription.
  await login(page, 'isoA');
  const name = 'Isolation Patient Of A';
  const mobile = uniqueMobile();
  await createPatient(page, mobile, name);
  await addMedicine(page, 0, NAPA);
  await addFieldLine(page, 'Final diagnosis', DIAGNOSIS);
  await saveAndOpenSheet(page);
  const [patientOfA] = await apiPatientsByMobile(page, mobile);
  expect(await apiPrescriptions(page, patientOfA.id)).toHaveLength(1);

  // Doctor B: a separate browser (own cookies, own storage).
  const contextB = await browser.newContext();
  const guardB = await guardContext(contextB);
  try {
    const pageB = await contextB.newPage();
    await login(pageB, 'isoB');

    await mobileLookup(pageB).fill(mobile);

    // B has no patient of its own on this number: still offered as new, and A's
    // patient is no anchor for a relative.
    await expect(pageB.getByRole('button', { name: /No patient on this number/ })).toBeVisible();
    await expect(pageB.getByRole('button', { name: /Add person related to/ })).toHaveCount(0);

    // A's patient is listed in the other doctors' section only, with the badge —
    // never among B's own patients — and the row carries nothing but the name
    // (no number, no doctor: `{ id, name, sex, age }` is all the server gives).
    const others = pageB.getByRole('group', { name: "Other doctors' patients on this number" });
    await expect(others).toBeVisible();
    const row = others.getByRole('button', { name: new RegExp(name) });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(/needs the patient's code/i);
    await expect(row).not.toContainText(mobile);
    await expect(pageB.getByText(name)).toHaveCount(1);

    // Pressing it opens the code box, not the patient.
    await row.click();
    const dialog = pageB.getByRole('dialog', { name: `Open ${name} with the patient's code` });
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toContainText(mobile);
    await expect(newRxButton(pageB)).toHaveCount(0);
    await expect(pageB.getByPlaceholder('Patient name')).not.toHaveValue(name);
    await expect(saveAndPrint(pageB)).toBeDisabled(); // the editor is still gated
    // A made-up code is refused (none was ever sent) and still opens nothing.
    await dialog.getByRole('button', { name: 'I already have a code' }).click();
    await dialog.getByLabel('Code from the patient').fill('123456');
    await dialog.getByRole('button', { name: 'Open patient' }).click();
    await expect(dialog.getByRole('alert')).toContainText('There is no code to check');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(newRxButton(pageB)).toHaveCount(0);
    await expect(pageB.getByPlaceholder('Patient name')).not.toHaveValue(name);
    await expect(saveAndPrint(pageB)).toBeDisabled(); // the editor is still gated

    // The same through the API with B's session: the candidate list says no more
    // than the screen did, and nothing of A's record is readable.
    const search = await pageB.request.get(`${API_URL}/patient-access/search?mobile=${mobile}`);
    expect(search.status()).toBe(200);
    const found = (await search.json()) as { isolated: boolean; patients: Record<string, unknown>[] };
    expect(found.isolated).toBe(false);
    expect(found.patients).toHaveLength(1);
    expect(Object.keys(found.patients[0]).sort()).toEqual(['age', 'id', 'name', 'sex']);
    expect(found.patients[0]).toMatchObject({ id: patientOfA.id, name });

    expect(await apiPatientsByMobile(pageB, mobile)).toEqual([]);
    const relatives = await pageB.request.get(`${API_URL}/patients/relatives-by-mobile?mobile=${mobile}`);
    expect(relatives.status()).toBe(200);
    expect(await relatives.json()).toEqual([]);

    const direct = await pageB.request.get(`${API_URL}/patients/${patientOfA.id}`);
    expect([403, 404]).toContain(direct.status());
    expect(await direct.text()).not.toContain(name);

    const rx = await pageB.request.get(`${API_URL}/prescriptions?patientId=${patientOfA.id}`);
    const rxBody = await rx.text();
    expect(rxBody).not.toContain(DIAGNOSIS);
    expect(rxBody).not.toContain(NAPA.label);
    if (rx.status() === 200) expect(JSON.parse(rxBody)).toEqual([]);
    else expect([403, 404]).toContain(rx.status());

    const list = await pageB.request.get(`${API_URL}/patients`);
    expect(list.status()).toBe(200);
    expect(await list.text()).not.toContain(name);
  } finally {
    await contextB.close();
  }
  assertGuard(guardB);
});
