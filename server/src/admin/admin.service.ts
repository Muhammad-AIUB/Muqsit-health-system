import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { endsOnKey } from '../payments/subscription';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { AuthService } from '../auth/auth.service';

// Public-safe shape of a registration: no password hash, and the subscription's
// end as the day it is (`yyyy-mm-dd`), not the instant that stores it.
export type Registration = Omit<User, 'passwordHash' | 'subscriptionEndsAt'> & {
  subscriptionEndsOn: string | null;
};

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private readonly users: UsersService,
    private readonly mail: MailService,
    private readonly auth: AuthService,
  ) {}

  private strip<T extends User>(user: T) {
    const { passwordHash, subscriptionEndsAt, ...rest } = user;
    return { ...rest, subscriptionEndsOn: endsOnKey(subscriptionEndsAt) };
  }

  async listRegistrations(status?: string): Promise<Registration[]> {
    const users = await this.users.listByStatus(status);
    return users.map((u) => this.strip(u));
  }

  // Single registration with its uploaded extra certificates, for the
  // admin "View details" print page.
  async getOne(id: string) {
    const user = await this.users.findByIdWithDocs(id);
    if (!user || user.role !== 'professional') {
      throw new NotFoundException('Registration not found');
    }
    return this.strip(user);
  }

  async approve(id: string): Promise<Registration> {
    const user = await this.users.findById(id);
    if (!user || user.role !== 'professional') {
      throw new NotFoundException('Registration not found');
    }
    const updated = await this.users.update(id, {
      approvalStatus: 'approved',
      rejectionReason: null,
      // Approving is restorative — pull it out of Trash if it was there.
      deletedAt: null,
    });

    // Fire-and-forget: tell the user their account is now active.
    void this.mail
      .sendAccountApproved(updated.email, updated.name)
      .catch((e) => {
        this.logger.error(
          `Failed to send approval email to ${updated.email}: ${e?.message ?? e}`,
        );
      });

    return this.strip(updated);
  }

  async reject(id: string, reason: string): Promise<Registration> {
    const user = await this.users.findById(id);
    if (!user || user.role !== 'professional') {
      throw new NotFoundException('Registration not found');
    }
    const updated = await this.users.update(id, {
      approvalStatus: 'rejected',
      rejectionReason: reason,
    });
    // A rejected user is no longer allowed in — kill any live session.
    await this.auth.revokeAllForUser(id);
    return this.strip(updated);
  }

  async suspend(id: string): Promise<Registration> {
    const user = await this.users.findById(id);
    if (!user || user.role !== 'professional') {
      throw new NotFoundException('Registration not found');
    }
    const updated = await this.users.update(id, {
      approvalStatus: 'suspended',
      // Suspending from Trash restores it to its tier (suspended badge).
      deletedAt: null,
    });
    // Suspension should take effect immediately, not on next sign-in.
    await this.auth.revokeAllForUser(id);
    return this.strip(updated);
  }

  async setTier(
    id: string,
    tier: 'primary' | 'secondary' | 'premium',
  ): Promise<Registration> {
    const user = await this.users.findById(id);
    if (!user || user.role !== 'professional') {
      throw new NotFoundException('Registration not found');
    }
    // Moving an account to a tier is restorative for a normal account: pull it
    // out of Trash and, if it was only pending, approve it so it isn't stranded
    // in a non-approved state (finding #30).
    // A suspension has no end date. It ends only when the admin removes it
    // (approve) or moves the account to a tier (owner, 13/12/2026). A rejection
    // is never lifted by a move.
    const denied = user.approvalStatus === 'rejected';
    const updated = await this.users.update(id, {
      accountTier: tier,
      deletedAt: null,
      ...(denied ? {} : { approvalStatus: 'approved', rejectionReason: null }),
    });
    return this.strip(updated);
  }

  // Soft-delete → Trash. Recoverable via approve / move-tier. A trashed
  // account must not keep a live session, so revoke everything.
  async softDelete(id: string): Promise<Registration> {
    const user = await this.users.findById(id);
    if (!user || user.role !== 'professional') {
      throw new NotFoundException('Registration not found');
    }
    const updated = await this.users.update(id, { deletedAt: new Date() });
    await this.auth.revokeAllForUser(id);
    return this.strip(updated);
  }

  // Permanent deletion from Trash — gone for good.
  async hardDelete(id: string): Promise<{ deleted: true }> {
    const user = await this.users.findById(id);
    if (!user || user.role !== 'professional') {
      throw new NotFoundException('Registration not found');
    }
    // Permanent deletion is a two-step safety: an account must first be moved
    // to Trash (soft-delete). Refuse to destroy a live account outright.
    if (!user.deletedAt) {
      throw new BadRequestException(
        'Account must be moved to Trash before it can be permanently deleted.',
      );
    }
    // PatientChatMessage.author cascades. Messages this account wrote in
    // OTHER practices' patient chats (as an assistant or supervisor) are part
    // of those practices' clinical conversation and would vanish unseen.
    const foreignMessages =
      await this.users.countChatMessagesInOtherPractices(id);
    if (foreignMessages > 0) {
      throw new ConflictException(
        `This account wrote ${foreignMessages} message(s) in other doctors' patient chats; deleting it permanently would erase them. Keep it in Trash instead.`,
      );
    }
    await this.auth.revokeAllForUser(id);
    // A patient is NOT the property of the account that first registered them:
    // the same person returns to a different doctor and is found again by
    // mobile number. So removing a doctor must never remove their patients.
    // Patient.doctorId is onDelete: SetNull — the patient row, its demographics
    // and its durable clinical history (investigationSummary,
    // onExaminationSummary, drugHistory, familyMembers) all survive with a null
    // owner. That doctor's own prescriptions cascade with the account, which is
    // consistent: they were never visible to any other doctor anyway.
    //
    // A patient left with doctorId = null is not reachable through the mobile
    // lookup of any practice (patientReachWhere: own, supervising, or opened
    // with a code). Since 16/11/2026 the way back in is the patient's own
    // code: another practice finds them by number and opens them with the code
    // sent to their phone (`patient-access`). Widening the lookup itself to
    // unowned patients would expose PII across practices — do not add it here
    // as a side effect of a delete.
    await this.users.remove(id);
    return { deleted: true };
  }

  // Explicit "force logout" for cases that don't change approval state —
  // suspected device theft, leaked password being rotated, etc.
  async revokeSessions(id: string): Promise<{ revoked: number }> {
    const user = await this.users.findById(id);
    // Same role guard as the other admin mutations — an admin must not be able
    // to force-logout a fellow admin.
    if (!user || user.role !== 'professional') {
      throw new NotFoundException('User not found');
    }
    const revoked = await this.auth.revokeAllForUser(id);
    return { revoked };
  }
}
