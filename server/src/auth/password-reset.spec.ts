import { LoginLock } from './login-lock';
import { PasswordResetService, resetKey } from './password-reset.service';

// Who is sent a reset code, and how often. Each refusal starts from an account
// that would be sent one without the single thing under test.

const doctor = {
  id: 'u1',
  email: 'Dr.Rahim@gmail.com',
  role: 'professional',
  emailVerified: true,
  deletedAt: null as Date | null,
};

const make = (user: unknown, earlier: { createdAt: Date }[] = []) => {
  const prisma = {
    emailOtp: {
      findMany: jest.fn().mockResolvedValue(earlier),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      create: jest.fn().mockResolvedValue({}),
    },
  };
  const users = { findByEmailOrMobile: jest.fn().mockResolvedValue(user) };
  const mail = { sendPasswordResetOtp: jest.fn().mockResolvedValue(undefined) };
  const service = new PasswordResetService(
    prisma as never,
    users as never,
    mail as never,
    { get: () => undefined } as never,
    new LoginLock(),
  );
  return { service, prisma, mail };
};

const ago = (ms: number) => ({ createdAt: new Date(Date.now() - ms) });

describe('PasswordResetService.issueCode', () => {
  it('sends the account a code, stored apart from sign-up codes', async () => {
    const { service, prisma, mail } = make(doctor);
    await service.issueCode('01700000000');
    expect(prisma.emailOtp.create.mock.calls[0][0].data.email).toBe(
      'reset:u1:dr.rahim@gmail.com',
    );
    expect(resetKey(doctor)).not.toBe(doctor.email);
    expect(mail.sendPasswordResetOtp).toHaveBeenCalledWith(
      'Dr.Rahim@gmail.com',
      expect.stringMatching(/^\d{6}$/),
      10,
    );
  });

  it.each([
    ['there is no account', null],
    ['the account is an admin', { ...doctor, role: 'admin' }],
    ['the account is in Trash', { ...doctor, deletedAt: new Date() }],
    ['the email was never verified', { ...doctor, emailVerified: false }],
  ])('sends nothing when %s', async (_why, user) => {
    const { service, prisma, mail } = make(user);
    await service.issueCode('dr.rahim@gmail.com');
    expect(prisma.emailOtp.create).not.toHaveBeenCalled();
    expect(mail.sendPasswordResetOtp).not.toHaveBeenCalled();
  });

  it('sends nothing within a minute of the last code', async () => {
    const { service, mail } = make(doctor, [ago(30_000)]);
    await service.issueCode(doctor.email);
    expect(mail.sendPasswordResetOtp).not.toHaveBeenCalled();
  });

  it('sends nothing after five codes in an hour, and does after four', async () => {
    const earlier = [2, 3, 4, 5, 6].map((m) => ago(m * 60_000));
    const full = make(doctor, earlier);
    await full.service.issueCode(doctor.email);
    expect(full.mail.sendPasswordResetOtp).not.toHaveBeenCalled();

    const room = make(doctor, earlier.slice(1));
    await room.service.issueCode(doctor.email);
    expect(room.mail.sendPasswordResetOtp).toHaveBeenCalled();
  });
});
