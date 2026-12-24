import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { SubscriptionFacts, subscriptionState } from '../payments/subscription';
import { OPEN_WHEN_OFF } from './open-when-off.decorator';
import { WorkstationsService, type Workstation } from './workstations.service';

export const SUBSCRIPTION_OFF =
  'This account is turned off because the subscription has ended. Renew it in Settings → Payment.';

// Resolves the active workstation for a request from the `X-Workstation` header
// and attaches it to the request. MUST run after JwtAuthGuard (so req.user is
// set) — list it second: @UseGuards(JwtAuthGuard, WorkstationGuard).
//
// No header (or header === the user's own id) → the user's OWN context, so
// existing single-user behaviour is unchanged. A header naming a doctor the user
// actively assists → that doctor's context + the granted permissions. Any other
// value → 403 (handled inside WorkstationsService.resolve).
//
// A PRACTICE whose subscription ended more than the grace days ago is turned off
// (owner, 23/12/2026): 402 SUBSCRIPTION_OFF for the doctor and the assistants
// alike, except on routes marked `@OpenWhenOff()` and for an admin. Nothing is
// deleted; paying, or the admin moving the end day, opens it on the next request.
@Injectable()
export class WorkstationGuard implements CanActivate {
  constructor(
    private readonly workstations: WorkstationsService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<
      Request & {
        user?: Partial<AuthenticatedUser>;
        workstation?: Workstation;
        workstationDoctorId?: string;
      }
    >();

    const userId = req.user?.id;
    if (!userId) return true; // auth is enforced by JwtAuthGuard; nothing to scope

    const raw = req.headers['x-workstation'];
    const requested = Array.isArray(raw) ? raw[0] : raw;

    if (!requested || requested === userId) {
      req.workstation = {
        doctorId: userId,
        name: 'My workspace',
        role: 'owner',
        permissions: [],
      };
      req.workstationDoctorId = userId;
      // JwtStrategy has just read this doctor's own row: no second query.
      this.refuseWhenOff(ctx, req.user, req.user);
      return true;
    }

    const { subscription, ...ws } = await this.workstations.resolve(
      userId,
      requested,
    ); // throws 403 if not allowed
    req.workstation = ws;
    req.workstationDoctorId = ws.doctorId;
    this.refuseWhenOff(ctx, req.user, subscription);
    return true;
  }

  private refuseWhenOff(
    ctx: ExecutionContext,
    user: Partial<AuthenticatedUser>,
    practice: SubscriptionFacts,
  ): void {
    if (user.role === 'admin') return;
    if (subscriptionState(practice, new Date()).state !== 'off') return;
    const open = this.reflector.getAllAndOverride<boolean>(OPEN_WHEN_OFF, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (open) return;
    throw new HttpException(
      {
        statusCode: HttpStatus.PAYMENT_REQUIRED,
        code: 'SUBSCRIPTION_OFF',
        message: SUBSCRIPTION_OFF,
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}
