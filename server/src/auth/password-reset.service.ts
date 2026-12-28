import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { randomInt } from 'crypto';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { ROW_LOCK_TX } from '../prisma/row-lock';
import { UsersService } from '../users/users.service';
import { LoginLock } from './login-lock';

// One answer for every request, whether or not an account matches.
export const RESET_REQUESTED_MESSAGE =
  'If an account matches, we have emailed a 6-digit code to its address.';
// One answer for every failed reset: a different one per cause would say which
// identifiers have an account.
export const RESET_REFUSED_MESSAGE =
  'That code is incorrect or has expired. Request a new one.';

const RESEND_COOLDOWN_MS = 60_000;
// With 5 tries per code, this bounds guessing to 25 tries per account per hour.
const MAX_CODES_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

// Compared against when there is no code to check, so a miss takes as long as a
// wrong code.
const DUMMY_HASH =
  '$2a$10$p07b2amPZs0HiNj06eC7JOhhoQwQWi2dpFXP6Y7oSOg/bkRiz4wdG';

// Reset codes share the EmailOtp table with sign-up verification. The key is not
// an email address, so neither flow can consume or cancel the other's code, and
// changing the account's email cancels a code sent to the old one.
export const resetKey = (user: Pick<User, 'id' | 'email'>) =>
  `reset:${user.id}:${user.email.toLowerCase()}`;

// Admin accounts are left out on purpose: a mailbox alone must not be enough to
// take over the back office.
const canReset = (user: User | null): user is User =>
  !!user && user.role !== 'admin' && !user.deletedAt && user.emailVerified;

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly lock: LoginLock,
  ) {}

  request(identifier: string) {
    // Not awaited: the time of the answer must not say whether an account exists.
    void this.issueCode(identifier).catch((e) => {
      this.logger.error(
        `Failed to issue a password reset code: ${e?.message ?? e}`,
      );
    });
    return { message: RESET_REQUESTED_MESSAGE };
  }

  async issueCode(identifier: string): Promise<void> {
    const user = await this.users.findByEmailOrMobile(identifier.trim());
    if (!canReset(user)) return;

    const email = resetKey(user);
    const now = Date.now();
    const recent = await this.prisma.emailOtp.findMany({
      where: { email, createdAt: { gt: new Date(now - 3_600_000) } },
      orderBy: { createdAt: 'desc' },
      take: MAX_CODES_PER_HOUR,
      select: { createdAt: true },
    });
    if (recent.length >= MAX_CODES_PER_HOUR) return;
    if (recent[0] && now - recent[0].createdAt.getTime() < RESEND_COOLDOWN_MS)
      return;

    const code = randomInt(100000, 1000000).toString();
    const codeHash = await bcrypt.hash(code, 10);
    const minutes = Number(this.config.get<string>('OTP_EXPIRES_MIN') ?? 10);

    await this.prisma.emailOtp.updateMany({
      where: { email, consumed: false },
      data: { consumed: true },
    });
    await this.prisma.emailOtp.create({
      data: {
        email,
        codeHash,
        expiresAt: new Date(now + minutes * 60_000),
        createdAt: new Date(now),
      },
    });
    await this.mail.sendPasswordResetOtp(user.email, code, minutes);
  }

  async reset(identifier: string, otp: string, password: string) {
    const user = await this.users.findByEmailOrMobile(identifier.trim());
    const record = canReset(user)
      ? await this.prisma.emailOtp.findFirst({
          where: { email: resetKey(user), consumed: false },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    if (!user || !record || record.expiresAt < new Date()) {
      await bcrypt.compare(otp, DUMMY_HASH);
      throw new BadRequestException(RESET_REFUSED_MESSAGE);
    }

    // The attempt is claimed before the compare, so parallel guesses cannot all
    // read the same count.
    const claimed = await this.prisma.emailOtp.updateMany({
      where: { id: record.id, consumed: false, attempts: { lt: MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (claimed.count === 0 || !(await bcrypt.compare(otp, record.codeHash))) {
      throw new BadRequestException(RESET_REFUSED_MESSAGE);
    }

    const passwordHash = await bcrypt.hash(password, 10);
    // All or nothing: the code is spent, the password changes and every session
    // ends together.
    await this.prisma.$transaction(async (tx) => {
      const spent = await tx.emailOtp.updateMany({
        where: { id: record.id, consumed: false },
        data: { consumed: true },
      });
      if (spent.count === 0)
        throw new BadRequestException(RESET_REFUSED_MESSAGE);
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }, ROW_LOCK_TX);
    this.lock.clearAccount(user.id);
    this.logger.log(`password-reset user=${user.id}`);

    void this.mail.sendPasswordChanged(user.email).catch((e) => {
      this.logger.error(
        `Failed to send the password-changed email: ${e?.message ?? e}`,
      );
    });

    return { message: 'Your password has been changed. You can sign in now.' };
  }
}
