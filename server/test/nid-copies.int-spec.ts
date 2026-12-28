import { execFile } from 'child_process';
import { join } from 'path';
import type { User } from '@prisma/client';
import { nidKeys, openNid, sealNid } from '../src/prisma/nid-crypto';
import { createTestApp, TestApp } from './support/app';
import {
  loginAs,
  makeAssistantLink,
  makeDoctor,
  makePatient,
  makeSupervisor,
} from './support/fixtures';
import { rxBody } from './support/fixtures-clinical';
import { resetDb } from './support/test-db';

// ⚕️ The encrypted copy beside every NID (src/prisma/nid-copies.ts). The rows are
// read here with plain SQL, which shows what is really stored; the answers over
// HTTP, which show what a doctor sees. Every number is made up.

const NID = '1234567890';
const KEY = process.env.NID_KEY!;
const open = (sealed: string, key = KEY) => openNid(nidKeys(key)!, sealed);
const OTHER_KEY = Buffer.alloc(32, 'other').toString('base64');

describe('the encrypted copy of an NID', () => {
  let t: TestApp;
  let doctor: User;
  let browser: ReturnType<TestApp['agent']>;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDb(t.prisma);
    doctor = await makeDoctor(t.prisma);
    browser = await loginAs(t, doctor);
  });
  afterEach(async () => {
    process.env.NID_KEY = KEY;
    await t.prisma.$executeRaw`DELETE FROM "Patient"`;
  });
  afterAll(async () => {
    await t.close();
  });

  const row = async (id: string) =>
    (
      await t.prisma.$queryRaw<any[]>`
        SELECT "nid", "nidEnc", "nidHash", "familyMembers", "updatedAt" FROM "Patient" WHERE "id" = ${id}`
    )[0];
  const create = async (body: object = {}) =>
    (
      await browser
        .post('/api/patients')
        .send({ name: 'Made-up Patient', nid: NID, ...body })
        .expect(201)
    ).body;
  const get = async (id: string) =>
    (await browser.get(`/api/patients/${id}`).expect(200)).body;
  const search = async (q: string) =>
    (await browser.get('/api/patients').query({ search: q }).expect(200))
      .body as any[];
  /** The state after the plain column is emptied, which is a later step. */
  const emptyPlain = (id: string) =>
    t.prisma
      .$executeRaw`UPDATE "Patient" SET "nid" = NULL, "familyMembers" = (SELECT coalesce(jsonb_agg(e - 'nid'), '[]') FROM jsonb_array_elements("familyMembers") e) WHERE "id" = ${id}`;

  it('is made on a save, changed with the number and removed with it', async () => {
    const { id } = await create();
    let r = await row(id);
    expect(r.nid).toBe(NID);
    expect(open(r.nidEnc)).toBe(NID);
    expect(r.nidHash).toMatch(/^[0-9a-f]{64}$/);

    await browser
      .patch(`/api/patients/${id}`)
      .send({ nid: '99 88' })
      .expect(200);
    const changed = await row(id);
    expect(changed.nid).toBe('99 88');
    expect(open(changed.nidEnc)).toBe('99 88');
    expect(changed.nidHash).not.toBe(r.nidHash);

    // Another field: the copy stays as it is.
    await browser.patch(`/api/patients/${id}`).send({ name: 'X' }).expect(200);
    r = await row(id);
    expect([r.nid, r.nidEnc]).toEqual([changed.nid, changed.nidEnc]);

    await browser.patch(`/api/patients/${id}`).send({ nid: null }).expect(200);
    r = await row(id);
    expect([r.nid, r.nidEnc, r.nidHash]).toEqual([null, null, null]);
  });

  it('never reaches a browser, on any route that answers a patient or a doctor', async () => {
    const family = [
      { name: 'Rel', mobile: '', nid: '555', sex: '', relation: 'Son' },
    ];
    const created = await create({ watched: true });
    const { id } = created;
    const rx = await browser
      .post('/api/prescriptions')
      .send(rxBody(id))
      .expect(201);
    const admin = await loginAs(
      t,
      await makeDoctor(t.prisma, { role: 'admin' }),
    );
    await browser.patch('/api/users/me').send({ nidNo: '777' }).expect(200);
    const answers = [
      created,
      (
        await browser
          .patch(`/api/patients/${id}`)
          .send({ familyMembers: family })
          .expect(200)
      ).body,
      await get(id),
      await search('Made-up'),
      (await browser.get(`/api/prescriptions/${rx.body.id}`).expect(200)).body,
      (await browser.get('/api/users/me').expect(200)).body,
      (await browser.get('/api/auth/me').expect(200)).body,
      (await admin.get('/api/admin/registrations').expect(200)).body,
      (await admin.get(`/api/admin/registrations/${doctor.id}`).expect(200))
        .body,
    ];
    for (const a of answers)
      expect(JSON.stringify(a)).not.toMatch(/nidEnc|nidHash|nidNoEnc|v1\./);
    expect(answers[2].nid).toBe(NID);
    expect(answers[2].familyMembers).toEqual(family);
    expect(answers[4].patient?.nid ?? NID).toBe(NID);
    expect(answers[5].nidNo).toBe('777');
    expect(answers[8].nidNo).toBe('777');
  });

  it('is what is read once the plain number is gone: record, list, prescription, profile', async () => {
    const family = [
      { name: 'Rel', mobile: '017', nid: '555', sex: 'Male', relation: 'Son' },
      { name: 'No NID', mobile: '', nid: '', sex: '', relation: 'Wife' },
    ];
    const { id } = await create();
    await browser
      .patch(`/api/patients/${id}`)
      .send({ familyMembers: family })
      .expect(200);
    const rx = await browser
      .post('/api/prescriptions')
      .send(rxBody(id))
      .expect(201);
    await emptyPlain(id);
    expect((await row(id)).familyMembers[0].nid).toBeUndefined();

    const p = await get(id);
    expect(p.nid).toBe(NID);
    expect(p.familyMembers[0]).toEqual(family[0]);
    expect((await search('Made-up'))[0].nid).toBe(NID);
    const full = (
      await browser.get(`/api/prescriptions/${rx.body.id}`).expect(200)
    ).body;
    if (full.patient) expect(full.patient.nid).toBe(NID);

    await browser.patch('/api/users/me').send({ nidNo: '777' }).expect(200);
    await t.prisma
      .$executeRaw`UPDATE "User" SET "nidNo" = NULL WHERE "id" = ${doctor.id}`;
    expect((await browser.get('/api/users/me').expect(200)).body.nidNo).toBe(
      '777',
    );
  });

  it('finds the patient by the whole number, however typed, and only in the own practice', async () => {
    const { id } = await create();
    const other = await loginAs(t, await makeDoctor(t.prisma));
    expect((await search('4567')).map((p) => p.id)).toEqual([id]); // the plain column, still there
    await emptyPlain(id);
    for (const q of [NID, '123 456-7890', '১২৩৪৫৬৭৮৯০'])
      expect((await search(q)).map((p) => p.id)).toEqual([id]);
    expect(await search('4567')).toEqual([]);
    const theirs = await other
      .get('/api/patients')
      .query({ search: NID })
      .expect(200);
    expect(theirs.body).toEqual([]);
  });

  it("is read by an assistant and a supervising doctor as by the patient's own", async () => {
    const { id } = await create();
    await emptyPlain(id);
    const [helper, colleague] = [
      await makeDoctor(t.prisma),
      await makeDoctor(t.prisma),
    ];
    await makeAssistantLink(t.prisma, doctor.id, helper.id);
    await makeSupervisor(t.prisma, id, colleague.id);
    const h = await (await loginAs(t, helper))
      .get(`/api/patients/${id}`)
      .set('X-Workstation', doctor.id);
    expect([h.status, h.body.nid]).toEqual([200, NID]);
    const c = await (await loginAs(t, colleague)).get(`/api/patients/${id}`);
    expect([c.status, c.body.nid]).toEqual([200, NID]);
  });

  it('keeps every relative and their number when a new one is linked', async () => {
    const { id } = await create({ sex: 'Male' });
    const relative = {
      name: 'Rel',
      mobile: '',
      nid: '555',
      sex: '',
      relation: 'Son',
    };
    await browser
      .patch(`/api/patients/${id}`)
      .send({ familyMembers: [relative] })
      .expect(200);
    await emptyPlain(id);
    const res = await browser
      .post('/api/patients/link')
      .send({ existingId: id, name: 'New Son', relation: 'Son' })
      .expect(201);
    expect(res.body.existing.familyMembers[0]).toEqual(relative);
    const stored = (await row(id)).familyMembers;
    expect(stored).toHaveLength(2);
    expect(open(stored[0].nidEnc)).toBe('555');
  });

  it('takes no copy from a client', async () => {
    const mine = sealNid(nidKeys(KEY)!, '666');
    const { id } = await create({ nidEnc: mine, nidHash: 'x' });
    expect(open((await row(id)).nidEnc)).toBe(NID);
    const fm = { name: 'R', mobile: '', nid: '', sex: '', relation: 'Son' };
    await browser
      .patch(`/api/patients/${id}`)
      .send({ familyMembers: [{ ...fm, nidEnc: mine }] })
      .expect(200);
    expect((await row(id)).familyMembers).toEqual([fm]);
  });

  it('without a key, or with another, the number is saved and read as before', async () => {
    const before = await create();
    for (const key of ['', 'not-a-key']) {
      process.env.NID_KEY = key;
      expect((await get(before.id)).nid).toBe(NID);
      // No key, no copy: an old one left behind would be a wrong number.
      await browser
        .patch(`/api/patients/${before.id}`)
        .send({ nid: NID })
        .expect(200);
      const r = await row(before.id);
      expect([r.nid, r.nidEnc, r.nidHash]).toEqual([NID, null, null]);
    }
    process.env.NID_KEY = KEY;
    const { id } = await create();
    process.env.NID_KEY = OTHER_KEY;
    expect((await get(id)).nid).toBe(NID);
  });

  it('the plain number wins while it is there: an older release may have written it', async () => {
    const { id } = await create();
    await t.prisma
      .$executeRaw`UPDATE "Patient" SET "nid" = '42' WHERE "id" = ${id}`;
    expect((await get(id)).nid).toBe('42');
  });

  describe('scripts/encrypt-nids.js', () => {
    const run = (...flags: string[]) =>
      new Promise<{ code: number; out: string }>((done) =>
        execFile(
          process.execPath,
          [join(__dirname, '..', 'scripts', 'encrypt-nids.js'), ...flags],
          { cwd: join(__dirname, '..'), env: process.env },
          (e, out, err) =>
            done({ code: e ? ((e as any).code ?? 1) : 0, out: out + err }),
        ),
      );
    const reset = () =>
      t.prisma.$executeRaw`UPDATE "User" SET "nidNo" = NULL, "nidNoEnc" = NULL`;

    it('makes every missing copy, repairs a wrong one, and changes nothing else', async () => {
      await reset();
      const odd = [
        {
          name: 'রহিম',
          mobile: '017',
          nid: '555',
          sex: '',
          relation: 'Son',
          patientId: 'p1',
        },
        'not an entry',
        { name: 'No NID', nid: '' },
      ];
      const p = await makePatient(t.prisma, doctor.id);
      const q = await makePatient(t.prisma, doctor.id);
      const stale = sealNid(nidKeys(KEY)!, 'old');
      await t.prisma
        .$executeRaw`UPDATE "Patient" SET "nid" = ${NID}, "familyMembers" = ${JSON.stringify(odd)}::jsonb WHERE "id" = ${p.id}`;
      await t.prisma
        .$executeRaw`UPDATE "Patient" SET "nid" = ' 77 ', "nidEnc" = ${stale} WHERE "id" = ${q.id}`;
      await t.prisma
        .$executeRaw`UPDATE "User" SET "nidNo" = '888' WHERE "id" = ${doctor.id}`;
      const before = await row(p.id);

      const look = await run();
      expect(look.code).toBe(1);
      expect(look.out).toMatch(/missing\/wrong {2}: 4/);
      expect(await row(p.id)).toEqual(before);

      const wrote = await run('--write');
      expect(wrote.out).toMatch(/copies made {4}: 4/);
      expect(wrote.out).toMatch(/copy is right {2}: 4/);
      expect(wrote.code).toBe(0);
      expect(wrote.out).not.toContain(NID);

      const after = await row(p.id);
      expect([after.nid, after.updatedAt]).toEqual([
        before.nid,
        before.updatedAt,
      ]);
      expect(open(after.nidEnc)).toBe(NID);
      expect(open(after.familyMembers[0].nidEnc)).toBe('555');
      delete after.familyMembers[0].nidEnc;
      expect(after.familyMembers).toEqual(odd);
      expect(open((await row(q.id)).nidEnc)).toBe(' 77 ');

      const again = await run('--write');
      expect(again.out).toMatch(/copies made {4}: 0/);
    }, 60_000);

    it('reports a copy whose number is gone, and leaves it', async () => {
      await reset();
      const { id } = await create();
      await emptyPlain(id);
      const r = await run('--write');
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/copy, no NID {3}: 1/);
      expect(open((await row(id)).nidEnc)).toBe(NID);
    }, 60_000);
  });
});
