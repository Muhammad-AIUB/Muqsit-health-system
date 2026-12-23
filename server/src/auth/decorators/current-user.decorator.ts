import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  displayName?: string | null;
  role: string;
  accountTier?: string;
  freeAccess?: boolean;
  // For WorkstationGuard only; `/auth/me` leaves it out.
  subscriptionEndsAt?: Date | null;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    return ctx.switchToHttp().getRequest().user;
  },
);
