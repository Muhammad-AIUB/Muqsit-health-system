import { createTestApp, TestApp } from './support/app';
import { makeDoctor, TEST_PASSWORD } from './support/fixtures';
import { resetDb } from './support/test-db';

const NEW_PASSWORD = 'New-Passw0rd!';
const REFUSED = 'That code is incorrect or has expired. Request a new one.';
const wrongCode = (code: string) => (code === '111111' ? '222222' : '111111');

describe('password reset', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDb(t.prisma);
  });
  afterAll(async () => {
    await t.close();
  });

  const post = (path: string, body: object) =>
    t.agent().post(`/api/auth/${path}`).send(body);
  const login = (identifier: string, password: string) =>
    post('login', { identifier, password });

  async function codeFor(identifier: string, email: string) {
    await post('forgot-password', { identifier }).expect(200);
    return t.mail.waitForResetCode(email);
  }

  it('sets the new password, ends every session, and spends the code', async () => {
    const doctor = await makeDoctor(t.prisma);
    const browser = t.agent();
    await browser
      .post('/api/auth/login')
      .send({ identifier: doctor.email, password: TEST_PASSWORD })
      .expect(200);

    const otp = await codeFor(doctor.mobile!, doctor.email);
    const body = { identifier: doctor.mobile, otp, password: NEW_PASSWORD };
    await post('reset-password', body).expect(200);

    await login(doctor.email, TEST_PASSWORD).expect(401);
    await login(doctor.email, NEW_PASSWORD).expect(200);
    await browser.post('/api/auth/refresh').send().expect(401);
    expect(t.mail.passwordChanged).toContain(doctor.email);

    const again = await post('reset-password', {
      ...body,
      password: 'Other-Passw0rd!',
    }).expect(400);
    expect(again.body.message).toBe(REFUSED);
    await login(doctor.email, NEW_PASSWORD).expect(200);
  });

  it('answers the same whether or not the account exists', async () => {
    const doctor = await makeDoctor(t.prisma);
    const known = await post('forgot-password', {
      identifier: doctor.email,
    }).expect(200);
    const unknown = await post('forgot-password', {
      identifier: 'nobody@test.invalid',
    }).expect(200);
    expect(unknown.body).toEqual(known.body);

    const otp = await t.mail.waitForResetCode(doctor.email);
    const miss = await post('reset-password', {
      identifier: 'nobody@test.invalid',
      otp,
      password: NEW_PASSWORD,
    }).expect(400);
    const wrong = await post('reset-password', {
      identifier: doctor.email,
      otp: wrongCode(otp),
      password: NEW_PASSWORD,
    }).expect(400);
    expect(miss.body).toEqual(wrong.body);
  });

  it('refuses the right code after five wrong ones', async () => {
    const doctor = await makeDoctor(t.prisma);
    const otp = await codeFor(doctor.email, doctor.email);
    for (let i = 0; i < 5; i++) {
      await post('reset-password', {
        identifier: doctor.email,
        otp: wrongCode(otp),
        password: NEW_PASSWORD,
      }).expect(400);
    }
    await post('reset-password', {
      identifier: doctor.email,
      otp,
      password: NEW_PASSWORD,
    }).expect(400);
    await login(doctor.email, TEST_PASSWORD).expect(200);
  });

  it('refuses an expired code', async () => {
    const doctor = await makeDoctor(t.prisma);
    const otp = await codeFor(doctor.email, doctor.email);
    await t.prisma.emailOtp.updateMany({
      where: { email: { startsWith: `reset:${doctor.id}:` } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await post('reset-password', {
      identifier: doctor.email,
      otp,
      password: NEW_PASSWORD,
    }).expect(400);
    await login(doctor.email, TEST_PASSWORD).expect(200);
  });

  it('holds the new password to the sign-up rule', async () => {
    const doctor = await makeDoctor(t.prisma);
    const otp = await codeFor(doctor.email, doctor.email);
    await post('reset-password', {
      identifier: doctor.email,
      otp,
      password: 'weakpass',
    }).expect(400);
    await login(doctor.email, TEST_PASSWORD).expect(200);
  });

  it('does not let a reset code verify an email', async () => {
    const doctor = await makeDoctor(t.prisma);
    const otp = await codeFor(doctor.email, doctor.email);
    await post('verify-email', { email: doctor.email, otp }).expect(400);
    await post('reset-password', {
      identifier: doctor.email,
      otp,
      password: NEW_PASSWORD,
    }).expect(200);
  });
});
