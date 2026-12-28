import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { NextFunction, Request, Response } from 'express';
import { createHmac } from 'crypto';
import { access } from 'fs/promises';
import { join } from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { accountBlocked, JwtPayload } from './strategies/jwt.strategy';

export const FILES_COOKIE = 'mhs_files';
const ACCESS_COOKIE = 'mhs_at';

/** How long one yes is remembered: a records page asks for dozens of images at once. */
const REMEMBER_MS = 60_000;
/** Rotation revokes the old refresh token a moment BEFORE it writes the next one. */
const ROTATION_MS = 60_000;

/**
 * ⚕️ Who may open a file under /uploads (patients' images, reports, scans; the
 * doctors' own NID): only a browser that is signed in. Until 2026-12-29 the
 * address alone was enough.
 *
 * An <img> cannot refresh a session as apiFetch does, and the access cookie dies
 * after 15 minutes, so it alone would leave broken images on a screen left open.
 * Hence a cookie of its own (`mhs_files`, sent to /uploads only), given at every
 * login and refresh and lasting as long as the refresh token beside it. It names
 * the SESSION (the token family), which is looked up: a logout, a new password or
 * a suspended account ends it within two minutes. It is signed with a key derived from
 * JWT_SECRET, so it is no access token, and an access token is not one of these.
 *
 * It asks "signed in?", not "is this patient yours?": a file's address says
 * nothing of whose it is. The address is given only by routes that do ask.
 */
@Injectable()
export class FileAccess {
  private readonly yes = new Map<
    string,
    { until: number; answer: Promise<boolean> }
  >();
  private readonly secret: string;

  constructor(
    config: ConfigService,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {
    this.secret = createHmac(
      'sha256',
      config.get<string>('JWT_SECRET') ?? 'dev-secret',
    )
      .update('uploads')
      .digest('hex');
  }

  sign(family: string, expiresAt: Date): string {
    const expiresIn = Math.floor((expiresAt.getTime() - Date.now()) / 1000);
    return this.jwt.sign({ family }, { secret: this.secret, expiresIn });
  }

  async allowed(cookies: Record<string, unknown> = {}): Promise<boolean> {
    const session = this.read<{ family: string }>(
      cookies[FILES_COOKIE],
      this.secret,
    );
    if (
      session?.family &&
      (await this.remembered(`s:${session.family}`, () =>
        this.sessionLives(session.family),
      ))
    )
      return true;
    // A session from before this cookie existed has only this one, until its
    // next refresh (15 minutes at most).
    const user = this.read<JwtPayload>(cookies[ACCESS_COOKIE]);
    return (
      !!user?.sub &&
      this.remembered(`u:${user.sub}`, () => this.userMay(user.sub))
    );
  }

  /** In front of the static /uploads handler (app.setup.ts). */
  guard(folder: string) {
    return async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (await this.allowed(req.cookies)) return next();
        // Refused HERE, always: the static handler tidies a path (`//x.png`,
        // `%61.png`) before it looks, so an odd name passed on would be served.
        // Never kept: the same address must work the moment they sign in.
        res.setHeader('Cache-Control', 'no-store');
        // A plain name that is not on the disk stays a 404, so that a 401 says it
        // is: scripts/repair-localhost-image-urls.js has no session, and asks that.
        const name = req.path.slice(1);
        const missing =
          /^[\w-][\w.-]*$/.test(name) &&
          (await access(join(folder, name)).then(
            () => false,
            () => true,
          ));
        if (missing)
          res.status(404).json({ statusCode: 404, message: 'Not Found' });
        else
          res.status(401).json({ statusCode: 401, message: 'Please sign in' });
      } catch (e) {
        next(e);
      }
    };
  }

  private read<T extends object>(raw: unknown, secret?: string): T | null {
    if (typeof raw !== 'string' || !raw) return null;
    try {
      return this.jwt.verify<T>(raw, secret ? { secret } : undefined);
    } catch {
      return null;
    }
  }

  private remembered(
    key: string,
    ask: () => Promise<boolean>,
  ): Promise<boolean> {
    const now = Date.now();
    const known = this.yes.get(key);
    if (known && known.until > now) return known.answer;
    if (this.yes.size > 2000)
      for (const [k, v] of this.yes) if (v.until <= now) this.yes.delete(k);
    const answer = ask();
    const entry = { until: now + REMEMBER_MS, answer };
    this.yes.set(key, entry);
    // Only a yes is remembered.
    const forget = () => {
      if (this.yes.get(key) === entry) this.yes.delete(key);
    };
    answer.then((ok) => ok || forget(), forget);
    return answer;
  }

  private async sessionLives(family: string): Promise<boolean> {
    const now = new Date();
    const token = await this.prisma.refreshToken.findFirst({
      where: {
        family,
        expiresAt: { gt: now },
        OR: [
          { revokedAt: null },
          { revokedAt: { gt: new Date(now.getTime() - ROTATION_MS) } },
        ],
      },
      select: { user: true },
    });
    return !!token && !accountBlocked(token.user);
  }

  private async userMay(id: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    return !!user && !accountBlocked(user);
  }
}
