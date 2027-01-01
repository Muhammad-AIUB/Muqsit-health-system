import { NAPA, addMedicine, createPatient, expect, login, padRow, test, uniqueMobile } from './helpers';

// The app opens on the ℞ pad and fetches the other tabs' code afterwards
// (client/src/components/tabScreens.ts). ⚕️ What must hold: on a connection that
// drops that code, the tab says so in its own place and the prescription being
// written is still there. Real browser; the patient is made up.

// Code fetched after the page: `_app-pages-browser_…` on the dev server,
// `<id>.<hash>.js` in a production build (the page's own files are `<id>-<hash>.js`).
// Next's own dev-server client (`node_modules_next_dist_client_…`) is let through:
// it is not a tab's code, no production build has it, and refusing it is an
// uncaught error that says nothing about the app.
const LATER_CODE = /\/_next\/static\/chunks\/(_app-pages-browser_(?!node_modules_next_dist_client_)[^/]*|[0-9a-z]+\.[0-9a-f]+)\.js/;

test('a tab whose code does not arrive leaves the prescription being written alone, and opens on Try again', async ({ page, context }) => {
  let blocked = 0;
  await context.route(LATER_CODE, (route) => { blocked += 1; return route.abort(); });

  await login(page, 'lazyTabs');
  await createPatient(page, uniqueMobile(), 'Lazy Tabs Patient');
  await addMedicine(page, 0, NAPA);

  await page.getByRole('button', { name: 'Patients', exact: true }).click();
  const failed = page.getByRole('alert').filter({ hasText: 'Could not open Patients.' });
  await expect(failed).toBeVisible();
  expect(blocked, 'the code of the tab was asked for and refused').toBeGreaterThan(0);

  // Back at the pad: nothing written is gone.
  await page.getByRole('button', { name: 'Prescription', exact: true }).click();
  await expect(padRow(page, 0).locator('input').first()).toHaveValue(NAPA.label);

  // Still no connection, then it comes back.
  await page.getByRole('button', { name: 'Patients', exact: true }).click();
  await expect(failed).toBeVisible();
  await context.unroute(LATER_CODE);
  await failed.getByRole('button', { name: 'Try again' }).click();
  await expect(failed).toBeHidden();
  await expect(page.getByText('Lazy Tabs Patient').first()).toBeVisible();

  await page.getByRole('button', { name: 'Prescription', exact: true }).click();
  await expect(padRow(page, 0).locator('input').first()).toHaveValue(NAPA.label);
});
