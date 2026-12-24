import type { User } from '@prisma/client';
import { createTestApp, TestApp } from './support/app';
import { loginAs, makeDoctor, TEST_PASSWORD } from './support/fixtures';
import { makeAdmin } from './support/fixtures-clinical';
import { resetDb } from './support/test-db';

// The owner's rule for Suspend (13/12/2026): there is no date limit. A
// suspended account stays suspended until the admin removes the suspension, or
// moves the account to Primary, Secondary or Premium. Nothing else ends it.

type Browser = ReturnType<TestApp['agent']>;

describe('admin → Suspend', () => {
  let t: TestApp;
  let adm: Browser;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDb(t.prisma);
    adm = await loginAs(t, await makeAdmin(t.prisma));
  });
  afterAll(async () => {
    await t.close();
  });

  const suspended = (over: Partial<User> = {}) =>
    makeDoctor(t.prisma, {
      approvalStatus: 'suspended',
      accountTier: 'premium',
      ...over,
    });
  const move = (id: string, tier: string) =>
    adm.patch(`/api/admin/registrations/${id}/tier`).send({ tier });
  const login = (identifier: string) =>
    t
      .agent()
      .post('/api/auth/login')
      .send({ identifier, password: TEST_PASSWORD });
  const row = (id: string) =>
    t.prisma.user.findUniqueOrThrow({ where: { id } });

  it.each(['primary', 'secondary', 'premium'])(
    'a move to %s ends the suspension and the doctor can sign in',
    async (tier) => {
      const doctor = await suspended({
        accountTier: tier === 'premium' ? 'primary' : 'premium',
      });
      expect((await login(doctor.email)).status).toBe(403);

      expect((await move(doctor.id, tier)).status).toBe(200);

      expect(await row(doctor.id)).toMatchObject({
        approvalStatus: 'approved',
        accountTier: tier,
      });
      expect((await login(doctor.email)).status).toBe(200);
    },
  );

  it('removing the suspension (approve) ends it and keeps the tier', async () => {
    const doctor = await suspended();

    expect(
      (await adm.patch(`/api/admin/registrations/${doctor.id}/approve`)).status,
    ).toBe(200);

    expect(await row(doctor.id)).toMatchObject({
      approvalStatus: 'approved',
      accountTier: 'premium',
    });
  });

  it('a move still does not lift a rejection', async () => {
    const doctor = await suspended({ approvalStatus: 'rejected' });

    await move(doctor.id, 'primary');

    expect(await row(doctor.id)).toMatchObject({ approvalStatus: 'rejected' });
  });

  it('moving to Trash does not end it', async () => {
    const doctor = await suspended();

    await adm.delete(`/api/admin/registrations/${doctor.id}`);

    expect(await row(doctor.id)).toMatchObject({ approvalStatus: 'suspended' });
  });

  it('signing up again with the same email does not end it', async () => {
    // Only an account that never verified its email can be re-registered.
    const doctor = await suspended({ emailVerified: false });

    const again = await t.agent().post('/api/auth/register').send({
      email: doctor.email,
      name: 'Dr Again',
      password: TEST_PASSWORD,
      mobile: doctor.mobile,
      profession: 'doctor',
      registrationNo: 'TEST-REG-1',
      profilePictureUrl: 'http://localhost:4100/uploads/test-picture.png',
      nidNo: '1234567890',
      designation: 'Medical Officer',
      specialty: 'Medicine',
      registrationCertUrl: 'http://localhost:4100/uploads/test-cert.png',
      nidFrontUrl: 'http://localhost:4100/uploads/test-nid-front.png',
      nidBackUrl: 'http://localhost:4100/uploads/test-nid-back.png',
    });

    expect(again.status).toBe(201);
    expect(await row(doctor.id)).toMatchObject({
      name: 'Dr Again',
      approvalStatus: 'suspended',
    });
  });
});
