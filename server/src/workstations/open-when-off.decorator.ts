import { SetMetadata } from '@nestjs/common';

export const OPEN_WHEN_OFF = 'openWhenOff';

/**
 * A route (or controller) `WorkstationGuard` still answers when the practice's
 * account is turned off for an unpaid subscription: what is needed to see that
 * and pay. Anything else stays refused.
 */
export const OpenWhenOff = () => SetMetadata(OPEN_WHEN_OFF, true);
