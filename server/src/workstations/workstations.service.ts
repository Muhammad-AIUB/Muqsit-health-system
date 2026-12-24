import { ForbiddenException, Injectable } from '@nestjs/common';
import type { SubscriptionFacts } from '../payments/subscription';
import { PrismaService } from '../prisma/prisma.service';

// A "workstation" is a practice a user can work inside: their OWN account
// (purchased tiers only) or any doctor they are an active assistant of. The
// active workstation decides whose data the user sees and which permissions
// apply.
export interface Workstation {
  doctorId: string;
  name: string;
  role: 'owner' | 'assistant';
  // Owner → [] (full access). Assistant → the keys the doctor granted them.
  permissions: string[];
}

// What the practice's own settings say (admin Profile settings, 16/11/2026), read
// by the app to draw itself: no MHS mark where `hideMhsLogo`, and no search for
// other practices' patients where `isolated`. Only the LISTING carries them — a
// request's workstation (`resolve`) is about who may act, not how the app looks.
export interface WorkstationListing extends Workstation {
  hideMhsLogo: boolean;
  isolated: boolean;
}

// A resolved workstation with what decides whether the PRACTICE is turned off for
// an unpaid subscription (WorkstationGuard) — read in the same query.
export interface ResolvedWorkstation extends Workstation {
  subscription: SubscriptionFacts;
}

@Injectable()
export class WorkstationsService {
  constructor(private readonly prisma: PrismaService) {}

  async listForUser(userId: string): Promise<WorkstationListing[]> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        displayName: true,
        accountTier: true,
        hideMhsLogo: true,
        isolated: true,
      },
    });
    if (!user) return [];

    const out: WorkstationListing[] = [];

    // Own workstation — only for purchased tiers (primary/premium). A secondary
    // account can't work on its own, so it has no own workstation (→ shows the
    // upgrade gate instead).
    if (user.accountTier === 'primary' || user.accountTier === 'premium') {
      out.push({
        doctorId: user.id,
        name: user.displayName?.trim() || user.name,
        role: 'owner',
        permissions: [],
        hideMhsLogo: user.hideMhsLogo,
        isolated: user.isolated,
      });
    }

    // Practices this user assists (active links only), oldest first.
    const links = await this.prisma.assistant.findMany({
      where: { assistantId: userId, status: 'active' },
      select: {
        doctorId: true,
        permissions: true,
        doctor: {
          select: {
            name: true,
            displayName: true,
            hideMhsLogo: true,
            isolated: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    for (const l of links) {
      out.push({
        doctorId: l.doctorId,
        name: l.doctor.displayName?.trim() || l.doctor.name,
        role: 'assistant',
        permissions: l.permissions,
        hideMhsLogo: l.doctor.hideMhsLogo,
        isolated: l.doctor.isolated,
      });
    }
    return out;
  }

  // Resolve the effective workstation for a request. `requested` is the
  // doctorId the client wants to act under (from the X-Workstation header).
  // Falls back to the user's own context when absent — so existing single-user
  // behaviour is unchanged until a workstation is explicitly chosen.
  async resolve(
    userId: string,
    requested?: string,
  ): Promise<ResolvedWorkstation> {
    if (!requested || requested === userId) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          name: true,
          displayName: true,
          freeAccess: true,
          subscriptionEndsAt: true,
        },
      });
      return {
        doctorId: userId,
        name: user?.displayName?.trim() || user?.name || 'My workspace',
        role: 'owner',
        permissions: [],
        subscription: {
          freeAccess: user?.freeAccess,
          subscriptionEndsAt: user?.subscriptionEndsAt,
        },
      };
    }

    const link = await this.prisma.assistant.findFirst({
      where: { assistantId: userId, doctorId: requested, status: 'active' },
      select: {
        permissions: true,
        doctor: {
          select: {
            name: true,
            displayName: true,
            freeAccess: true,
            subscriptionEndsAt: true,
          },
        },
      },
    });
    if (!link) {
      throw new ForbiddenException(
        'You do not have access to this workstation',
      );
    }
    return {
      doctorId: requested,
      name: link.doctor.displayName?.trim() || link.doctor.name,
      role: 'assistant',
      permissions: link.permissions,
      subscription: link.doctor,
    };
  }
}
