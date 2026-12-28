import { MAX_TRIES } from '../src/auth/login-lock';
import { createTestApp, TestApp } from './support/app';
import { makeDoctor, TEST_PASSWORD } from './support/fixtures';
import { resetDb } from './support/test-db';

// Wrong passwords counted per account. The app trusts one proxy, so
// X-Forwarded-For names the address a request comes from.
const CLINIC = '203.0.113.10';
const stranger = (i: number) => `198.51.100.${i + 1}`;

describe('login lock', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
    await resetDb(t.prisma);
  });
  afterAll(async () => {
    await t.close();
  });

  const login = (identifier: string, password: string, ip: string) =>
    t
      .agent()
      .post('/api/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ identifier, password });

  // All at once and each from its own address: neither may slip past the count.
  const guess = (identifier: string, n = MAX_TRIES) =>
    Promise.all(
      Array.from({ length: n }, (_, i) =>
        login(identifier, 'Wrong-Passw0rd!', stranger(i)),
      ),
    );

  it('refuses even the right password after ten wrong ones from many addresses', async () => {
    const doctor = await makeDoctor(t.prisma);
    const tries = await guess(doctor.email, MAX_TRIES + 5);
    expect(tries.filter((r) => r.status === 401)).toHaveLength(MAX_TRIES);
    expect(tries.filter((r) => r.status === 429)).toHaveLength(5);

    const right = await login(doctor.email, TEST_PASSWORD, stranger(99));
    expect(right.status).toBe(429);
    expect(right.body.code).toBe('LOGIN_LOCKED');
    // The number is the same account, not a second set of tries.
    const byMobile = await login(doctor.mobile!, TEST_PASSWORD, stranger(99));
    expect(byMobile.status).toBe(429);
  });

  it('leaves the doctor able to sign in from the clinic, and their session alone', async () => {
    const doctor = await makeDoctor(t.prisma);
    const first = await login(doctor.email, TEST_PASSWORD, CLINIC);
    expect(first.status).toBe(200);
    await guess(doctor.email);
    expect(
      (await login(doctor.email, TEST_PASSWORD, stranger(99))).status,
    ).toBe(429);

    expect((await login(doctor.email, TEST_PASSWORD, CLINIC)).status).toBe(200);
    const at = (first.headers['set-cookie'] as unknown as string[])[0];
    const me = await t.agent().get('/api/auth/me').set('Cookie', at);
    expect(me.status).toBe(200);
  });

  it('a right password clears the count', async () => {
    const doctor = await makeDoctor(t.prisma);
    for (let round = 0; round < 2; round++) {
      await guess(doctor.email, MAX_TRIES - 1);
      const ok = await login(doctor.email, TEST_PASSWORD, stranger(round));
      expect(ok.status).toBe(200);
    }
  });

  it('answers the same for an identifier with no account', async () => {
    const tries = await guess('nobody@test.invalid', MAX_TRIES + 1);
    expect(tries.filter((r) => r.status === 429)).toHaveLength(1);
    expect(tries.filter((r) => r.status === 401)).toHaveLength(MAX_TRIES);
  });

  it('a password reset opens the account again', async () => {
    const doctor = await makeDoctor(t.prisma);
    await guess(doctor.email);
    await t
      .agent()
      .post('/api/auth/forgot-password')
      .send({ identifier: doctor.email })
      .expect(200);
    const otp = await t.mail.waitForResetCode(doctor.email);
    const password = 'Another-Passw0rd!';
    await t
      .agent()
      .post('/api/auth/reset-password')
      .send({ identifier: doctor.email, otp, password })
      .expect(200);
    expect((await login(doctor.email, password, stranger(99))).status).toBe(
      200,
    );
  });
});
