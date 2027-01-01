import type { User } from '@prisma/client';
import { createTestApp, TestApp } from './support/app';
import { loginAs, makeDoctor } from './support/fixtures';
import { resetDb } from './support/test-db';

// The ℞ pad's `#` writing (physician's sheet, 30/12/2026): `#para` offers
// generics, `#<generic>#<company>` that generic's brands of that company.
// ⚕️ What it has to hold: a brand list never carries another generic's brand —
// a combination is a different medicine from the generic alone. Made-up names.

const ROWS = [
  ['1', 'Zzbrand', 'Zzgeneric', 'Tablet', '500 mg', 'Zzmaker Pharma Ltd.'],
  ['2', 'Zzbrand', 'Zzgeneric', 'Syrup', '120 mg/5 ml', 'Zzmaker Pharma Ltd.'],
  [
    '3',
    'Zzbrand Plus',
    'Zzgeneric + Zzother',
    'Tablet',
    '500 mg',
    'Zzmaker Pharma Ltd.',
  ],
  ['4', 'Yybrand', 'Zzgeneric', 'Tablet', '500 mg', 'Yymaker Ltd.'],
  ['5', 'Xxbrand', 'Aazzgeneric', 'Tablet', '1 mg', 'Zzmaker Pharma Ltd.'],
];

describe('GET /api/medicines/generics and /brands', () => {
  let t: TestApp;
  let A: User;
  let a: ReturnType<TestApp['agent']>;

  const clear = () =>
    t.prisma.$executeRawUnsafe(
      `DELETE FROM medicines WHERE id LIKE 'hash-int-%'`,
    );

  beforeAll(async () => {
    t = await createTestApp();
    await resetDb(t.prisma);
    await clear();
    for (const [id, brand, generic, form, strength, company] of ROWS) {
      await t.prisma.$executeRaw`
        INSERT INTO medicines (id, "brandName", "genericName", "dosageForm", strength, company)
        VALUES (${'hash-int-' + id}, ${brand}, ${generic}, ${form}, ${strength}, ${company})`;
    }
    A = await makeDoctor(t.prisma);
    a = await loginAs(t, A);
  });
  afterAll(async () => {
    await clear();
    await t.close();
  });

  it('offers each matching generic once, those that start with the words first', async () => {
    const res = await a.get('/api/medicines/generics?q=zzgen');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      'Zzgeneric',
      'Zzgeneric + Zzother',
      'Aazzgeneric',
    ]);
  });

  it('⚕️ lists that exact generic’s brands of the company asked for, and no other', async () => {
    const res = await a.get(
      '/api/medicines/brands?generic=zzGENERIC&company=zzmak',
    );
    expect(res.status).toBe(200);
    expect(
      (res.body as { brandName: string; dosageForm: string }[]).map(
        (m) => `${m.dosageForm} ${m.brandName}`,
      ),
    ).toEqual(['Tablet Zzbrand', 'Syrup Zzbrand']);
  });

  it('lists nothing for a part of a generic’s name, or without a company', async () => {
    for (const q of [
      'generic=zzgen&company=zz',
      'generic=zzgeneric&company=',
    ]) {
      expect((await a.get(`/api/medicines/brands?${q}`)).body).toEqual([]);
    }
    expect((await a.get('/api/medicines/generics?q=')).body).toEqual([]);
  });

  it('reads % and _ as themselves', async () => {
    expect((await a.get('/api/medicines/generics?q=%25')).body).toEqual([]);
    expect(
      (await a.get('/api/medicines/brands?generic=zzgeneric&company=_')).body,
    ).toEqual([]);
  });

  it('is refused without a session', async () => {
    expect((await t.agent().get('/api/medicines/generics?q=zz')).status).toBe(
      401,
    );
    expect(
      (await t.agent().get('/api/medicines/brands?generic=a&company=b')).status,
    ).toBe(401);
  });
});
