import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomInt, randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { JwtPayload } from './strategies/jwt.strategy';
import { LoginLock } from './login-lock';

export interface SessionTokens {
  accessToken: string;
  // The session (token family) this belongs to: what the files cookie names.
  family: string;
  refreshToken: string;
  accessExpiresInSec: number;
  refreshExpiresAt: Date;
  // When false, the controller should set the refresh cookie WITHOUT an
  // expires attribute so it dies when the browser closes ("don't remember").
  persistent: boolean;
}

export interface SessionResult {
  tokens: SessionTokens;
  user: { id: string; email: string; name: string; role: string };
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  // Grace window during which a just-rotated (already-revoked) refresh token is
  // accepted as a concurrent-refresh race rather than treated as theft. Covers
  // client + admin + multi-tab firing /auth/refresh together. Short on purpose
  // so a genuine stolen-token replay is still caught once the window passes.
  // Shortened from 30s to 10s (finding #17): a legitimate multi-tab race
  // resolves in well under a second, so 10s is ample, while a shorter window
  // narrows the interval in which a stolen token can be replayed as a "race".
  private static readonly ROTATION_GRACE_MS = 10_000;

  // A fixed, valid bcrypt hash compared against when no user matches on login,
  // so the response takes the same time whether or not the identifier exists
  // (defeats timing-based account enumeration). It is a hash of a random
  // string; nobody knows the plaintext, so it never matches a real password.
  private static readonly DUMMY_PASSWORD_HASH =
    '$2a$10$p07b2amPZs0HiNj06eC7JOhhoQwQWi2dpFXP6Y7oSOg/bkRiz4wdG';

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly mail: MailService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly lock: LoginLock,
  ) {}

  // ── Registration ──────────────────────────────────────────
  async register(dto: RegisterDto) {
    const existing = await this.users.findByEmail(dto.email);
    // A VERIFIED (or admin) account already owns this email. We keep the 409
    // because the client relies on it to route the user to sign-in.
    // Tradeoff: this confirms account existence to an unauthenticated caller
    // (enumeration of verified accounts) — accepted to preserve the client
    // contract. See finding #31.
    if (existing && (existing.emailVerified || existing.role === 'admin')) {
      throw new ConflictException('An account with this email already exists');
    }
    // Sign-in accepts the mobile number too, so two accounts sharing one would
    // make phone sign-in pick either row and reject a correct password.
    if (
      dto.mobile &&
      (await this.users.mobileTakenByOther(dto.mobile, existing?.id))
    ) {
      throw new ConflictException(
        'An account with this mobile number already exists',
      );
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);

    // Fields shared by the create and the update-in-place paths.
    const accountData = {
      name: dto.name,
      passwordHash,
      mobile: dto.mobile,
      profession: dto.profession,
      registrationNo: dto.registrationNo ?? null,
      nidNo: dto.nidNo,
      designation: dto.designation,
      specialty: dto.specialty,
      institutionCode: dto.institutionCode ?? null,
      registrationCertUrl: dto.registrationCertUrl,
      nidFrontUrl: dto.nidFrontUrl,
      nidBackUrl: dto.nidBackUrl,
      profilePictureUrl: dto.profilePictureUrl ?? null,
      emailVerified: false,
      // Signing up again never ends a suspension: only the admin does that.
      approvalStatus:
        existing?.approvalStatus === 'suspended' ? 'suspended' : 'pending',
      accountTier: 'secondary', // every new sign-up starts as secondary
    };

    if (existing) {
      // An existing but still-unverified, non-admin account: reset it in place
      // and re-issue OTP rather than hard-deleting the pending row. The old
      // delete+recreate let anyone wipe or hijack a not-yet-verified
      // registration by re-submitting the same email (griefing). See #31.
      await this.users.update(existing.id, accountData);
    } else {
      await this.users.create({
        email: dto.email,
        role: 'professional',
        ...accountData,
      });
    }

    // The OTP is keyed by the STORED spelling of the address: the lookup above
    // is case-insensitive, so a re-register as "dr.x@…" can match a row stored
    // as "Dr.X@…", and verification must land on that same row.
    const email = existing?.email ?? dto.email;

    // Fire-and-forget: OTP hashing + DB writes + email happen in the
    // background so the user gets their response immediately.
    void this.issueOtp(email).catch((e) => {
      this.logger.error(`Failed to issue OTP for ${email}: ${e?.message ?? e}`);
    });

    return {
      message:
        'Registration received. We emailed a 6-digit verification code to your address.',
      email,
    };
  }

  // ── OTP issuing / verification ────────────────────────────
  private async issueOtp(email: string) {
    // Use a CSPRNG (crypto.randomInt) so the 6-digit code can't be predicted
    // from a recoverable Math.random() PRNG state. Upper bound is exclusive.
    const code = randomInt(100000, 1000000).toString();
    const codeHash = await bcrypt.hash(code, 10);
    const minutes = Number(this.config.get<string>('OTP_EXPIRES_MIN') ?? 10);
    const expiresAt = new Date(Date.now() + minutes * 60 * 1000);

    // Invalidate any previous unconsumed codes for this email.
    await this.prisma.emailOtp.updateMany({
      where: { email, consumed: false },
      data: { consumed: true },
    });

    await this.prisma.emailOtp.create({
      data: { email, codeHash, expiresAt },
    });

    // Fire-and-forget: don't make the HTTP response wait 3–5s for SMTP.
    // If delivery fails the user can hit "Resend code".
    void this.mail.sendVerificationOtp(email, code).catch((e) => {
      this.logger.error(
        `Failed to send OTP email to ${email}: ${e?.message ?? e}`,
      );
    });
  }

  async resendOtp(email: string) {
    const user = await this.users.findByEmail(email);
    if (!user) throw new BadRequestException('No account found for this email');
    if (user.emailVerified) {
      return { message: 'Email already verified. You can sign in.' };
    }
    await this.issueOtp(user.email);
    return { message: 'A new verification code has been sent.' };
  }

  async verifyEmail(typedEmail: string, otp: string) {
    // Resolve the account the same case-insensitive way register/resend do,
    // then work with its stored address and id — an exact-match update used
    // to verify 0 rows while still answering "Email verified".
    const user = await this.users.findByEmail(typedEmail);
    const email = user?.email ?? typedEmail;
    const record = await this.prisma.emailOtp.findFirst({
      where: { email, consumed: false },
      orderBy: { createdAt: 'desc' },
    });
    if (!record) {
      throw new BadRequestException(
        'No active code. Please request a new one.',
      );
    }
    if (record.expiresAt < new Date()) {
      throw new BadRequestException('Code expired. Please request a new one.');
    }
    // Claim an attempt ATOMICALLY before comparing. Read-then-increment let
    // parallel guesses all read attempts=0 and each get a compare.
    const claimed = await this.prisma.emailOtp.updateMany({
      where: { id: record.id, consumed: false, attempts: { lt: 5 } },
      data: { attempts: { increment: 1 } },
    });
    if (claimed.count === 0) {
      throw new BadRequestException('Too many attempts. Request a new code.');
    }

    const ok = await bcrypt.compare(otp, record.codeHash);
    if (!ok) {
      throw new BadRequestException('Incorrect code.');
    }

    await this.prisma.emailOtp.update({
      where: { id: record.id },
      data: { consumed: true },
    });
    if (user) await this.users.update(user.id, { emailVerified: true });
    else await this.users.setEmailVerified(email);

    return {
      message:
        'Email verified. Your account is now awaiting admin approval before you can sign in.',
    };
  }

  // ── Login ─────────────────────────────────────────────────
  async login(
    dto: LoginDto,
    meta: { ip?: string; userAgent?: string } = {},
  ): Promise<SessionResult> {
    const user = await this.users.findByEmailOrMobile(dto.identifier.trim());
    // The try is counted BEFORE the password is compared, so guesses sent
    // together cannot all pass one count. An identifier with no account is
    // counted the same way: the lock must not say which ones exist.
    const lockKey = user
      ? LoginLock.accountKey(user.id, await this.knownAddress(user.id, meta.ip))
      : LoginLock.unknownKey(dto.identifier);
    this.lock.claim(lockKey);
    if (!user) {
      // Still run a bcrypt.compare against a fixed dummy hash so the response
      // takes the same time whether or not the identifier is registered —
      // otherwise the early return would leak account existence via timing.
      await bcrypt.compare(dto.password, AuthService.DUMMY_PASSWORD_HASH);
      throw new UnauthorizedException('Invalid email/phone or password');
    }

    const ok = await bcrypt.compare(dto.password, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Invalid email/phone or password');
    this.lock.clear(lockKey);

    // Admins skip the verification/approval gates.
    if (user.role !== 'admin') {
      // A soft-deleted (Trash) account must not be able to obtain a new
      // session. softDelete only sets deletedAt (approvalStatus stays
      // 'approved'), so this is the gate that actually enforces Trash.
      if (user.deletedAt) {
        throw new ForbiddenException('Your account has been disabled.');
      }
      if (!user.emailVerified) {
        throw new ForbiddenException(
          'Your registration was not completed. Please sign up again.',
        );
      }
      if (user.approvalStatus === 'pending') {
        throw new ForbiddenException(
          'Your account is awaiting admin approval.',
        );
      }
      if (user.approvalStatus === 'suspended') {
        throw new ForbiddenException(
          'Your account is temporarily suspended. Please contact support.',
        );
      }
      if (user.approvalStatus === 'rejected') {
        throw new ForbiddenException(
          user.rejectionReason
            ? `Your registration was rejected: ${user.rejectionReason}`
            : 'Your registration was rejected. Please contact support.',
        );
      }
    }

    const remember = dto.remember !== false; // default to remembering
    const tokens = await this.startSession(user, randomUUID(), meta, remember);
    this.logger.log(
      `login user=${user.id} ip=${meta.ip ?? '-'} remember=${remember}`,
    );
    return { tokens, user: this.publicUser(user) };
  }

  // Has this account had a session from this address in the last 30 days? Such an
  // address has its own count of wrong passwords, so a stranger guessing from
  // elsewhere cannot lock a doctor out of the clinic they always sign in from.
  private async knownAddress(userId: string, ip?: string): Promise<boolean> {
    if (!ip) return false;
    const row = await this.prisma.refreshToken.findFirst({
      where: {
        userId,
        ip: ip.slice(0, 64),
        createdAt: { gt: new Date(Date.now() - 30 * 86_400_000) },
      },
      select: { id: true },
    });
    return !!row;
  }

  // ── Refresh token rotation ────────────────────────────────
  // The client presents the opaque refresh string from its cookie. We hash
  // it the same way it was stored and look it up. Three outcomes:
  //   • valid + unrevoked → rotate (revoke old, issue new in same family)
  //   • token unknown / expired → 401, force re-login
  //   • token *was* valid but is already revoked → assume theft, revoke the
  //     entire family so neither the attacker nor the victim can refresh
  async refresh(
    rawToken: string,
    meta: { ip?: string; userAgent?: string } = {},
  ): Promise<SessionResult> {
    if (!rawToken) throw new UnauthorizedException('No refresh token');
    const tokenHash = this.hashToken(rawToken);
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!record) throw new UnauthorizedException('Invalid refresh token');

    if (record.revokedAt) {
      // A revoked token was presented. Usually that means theft — but a very
      // common BENIGN case is a concurrent-rotation race: the client app and
      // the admin app (and multiple tabs) share ONE refresh cookie because
      // they all call the same API host. When two of them refresh at almost
      // the same moment, the first rotates the token and the second arrives a
      // beat later still holding the just-revoked one. Nuking the whole family
      // here logs every device out on an ordinary reload.
      //
      // So: if this token was revoked only moments ago AND the family still
      // has a live successor (i.e. it was rotated, not logged out / evicted),
      // treat it as that harmless race and issue a fresh token instead of
      // killing the session. A genuine replay long after rotation — or any
      // replay against an already dead family (logout / admin evict / prior
      // theft kill) — still falls through to the family-revoke below.
      const sinceRevokedMs = Date.now() - record.revokedAt.getTime();
      // Bind the grace acceptance to the client that the token was minted for
      // (finding #17): a genuine concurrent-refresh race comes from the SAME
      // browser (same User-Agent) that just rotated. A stolen token replayed
      // from a different client won't match, so it falls through to the
      // family-revoke below and theft detection fires. We require both sides to
      // be present so a missing/empty UA can't be used to bypass the binding.
      const sameClient =
        !!record.userAgent &&
        !!meta.userAgent &&
        record.userAgent === meta.userAgent;
      if (
        sinceRevokedMs <= AuthService.ROTATION_GRACE_MS &&
        record.expiresAt > new Date() &&
        sameClient
      ) {
        const liveSuccessor = await this.prisma.refreshToken.findFirst({
          where: {
            family: record.family,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
          select: { id: true },
        });
        if (liveSuccessor) {
          const persistent = this.wasPersistent(
            record.createdAt,
            record.expiresAt,
          );
          const tokens = await this.startSession(
            record.user,
            record.family,
            meta,
            persistent,
          );
          return { tokens, user: this.publicUser(record.user) };
        }
      }
      // NOTE (residual risk, finding #17): within the 10s window a token
      // replayed from the SAME browser+UA (e.g. an XSS foothold in the victim's
      // origin) is still accepted as a race and can mint a fresh token. Fully
      // bounding this — "grace each revoked token at most once" — needs a
      // per-token replay marker (e.g. a RefreshToken.graceUsedAt column), which
      // is a schema migration deliberately avoided here. UA-binding + the
      // shortened window are the robust mitigations available without one.

      // Reuse of a revoked token → kill the whole family.
      await this.prisma.refreshToken.updateMany({
        where: { family: record.family, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.logger.warn(
        `refresh-reuse user=${record.userId} family=${record.family} ip=${meta.ip ?? '-'} — family revoked`,
      );
      throw new UnauthorizedException('Session revoked');
    }

    if (record.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token expired');
    }

    // Rotation: mark the presented token as revoked and issue a new one
    // sharing the same family id. Whether the family is "remember me" was
    // decided at login — preserve that by comparing the original TTL.
    await this.prisma.refreshToken.update({
      where: { id: record.id },
      data: { revokedAt: new Date() },
    });

    const persistent = this.wasPersistent(record.createdAt, record.expiresAt);
    const tokens = await this.startSession(
      record.user,
      record.family,
      meta,
      persistent,
    );
    return { tokens, user: this.publicUser(record.user) };
  }

  async revoke(rawToken: string | undefined) {
    if (!rawToken) return;
    const tokenHash = this.hashToken(rawToken);
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  // Force every device this user is signed in on to re-authenticate. The
  // access token (mhs_at) stays valid until it expires on its own (≤ 15
  // min by default), but every refresh attempt will fail, so sessions die
  // within at most one access-token lifetime. Use this when an admin
  // suspends, rejects, or otherwise needs to evict a user immediately.
  async revokeAllForUser(userId: string): Promise<number> {
    const res = await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (res.count > 0) {
      this.logger.log(`revoke-all user=${userId} sessions=${res.count}`);
    }
    return res.count;
  }

  // ── Internals ─────────────────────────────────────────────
  private async startSession(
    user: User,
    family: string,
    meta: { ip?: string; userAgent?: string },
    persistent: boolean,
  ): Promise<SessionTokens> {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };
    const accessExpiresIn = this.config.get<string>('JWT_EXPIRES_IN') ?? '15m';
    const accessToken = this.jwt.sign(payload, { expiresIn: accessExpiresIn });
    const accessExpiresInSec = this.parseDurationSec(accessExpiresIn);

    const refreshMs = persistent
      ? Number(this.config.get<string>('REFRESH_EXPIRES_DAYS') ?? 30) *
        86_400_000
      : Number(this.config.get<string>('SESSION_EXPIRES_HOURS') ?? 12) *
        3_600_000;
    const refreshToken = randomBytes(48).toString('base64url');
    const refreshExpiresAt = new Date(Date.now() + refreshMs);

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hashToken(refreshToken),
        family,
        expiresAt: refreshExpiresAt,
        ip: meta.ip?.slice(0, 64) ?? null,
        userAgent: meta.userAgent?.slice(0, 256) ?? null,
      },
    });

    return {
      accessToken,
      family,
      refreshToken,
      accessExpiresInSec,
      refreshExpiresAt,
      persistent,
    };
  }

  // A "remember me" token has a TTL > 24h on creation. We infer this from
  // the stored record so rotation keeps the same semantics without us
  // having to add a column.
  private wasPersistent(createdAt: Date, expiresAt: Date): boolean {
    return expiresAt.getTime() - createdAt.getTime() > 24 * 60 * 60 * 1000;
  }

  private hashToken(raw: string): string {
    // SHA-256 is fine here — the input is 48 random bytes (≈ 384 bits of
    // entropy), so brute-force is infeasible and bcrypt's slowness adds no
    // security, only latency on every authenticated request.
    return createHash('sha256').update(raw).digest('hex');
  }

  private publicUser(user: User) {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      displayName: user.displayName,
      role: user.role,
      accountTier: user.accountTier,
      freeAccess: user.freeAccess,
    };
  }

  private parseDurationSec(input: string): number {
    // Best-effort parse of "15m" / "1h" / "30s" / "7d" / plain seconds —
    // matches @nestjs/jwt's `ms`-style accepted formats.
    const m = /^(\d+)\s*(s|m|h|d)?$/i.exec(input.trim());
    if (!m) return 900;
    const n = Number(m[1]);
    const unit = (m[2] ?? 's').toLowerCase();
    const mult =
      unit === 's' ? 1 : unit === 'm' ? 60 : unit === 'h' ? 3600 : 86400;
    return n * mult;
  }
}
