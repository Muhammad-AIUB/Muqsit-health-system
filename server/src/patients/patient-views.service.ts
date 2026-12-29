import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { describeError } from '../errors/safe-error';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { patientReachWhere } from './reach';

export const OWNER_ONLY_LOG =
  "Only the patient's own doctor can see who opened this record.";

// The app reads an open patient again and again (a tab change, a save): one row
// per person, practice and patient in this time.
export const VIEW_REPEAT_MS = 30 * 60_000;
const LIST_LIMIT = 200;

export interface PatientView {
  id: string;
  at: Date;
  name: string;
  /** The other practice's doctor, or null when it was opened in the owner's own. */
  practice: string | null;
}

// ⚕️ Who opened a patient's record (28/12/2026). See `PatientViewLog`.
@Injectable()
export class PatientViewsService {
  private readonly log = new Logger(PatientViewsService.name);

  // Being written now: opening a patient reads the record from several parts of
  // the screen at once, and each would find no row yet. One process (LoginLock).
  private readonly writing = new Set<string>();

  constructor(private readonly prisma: PrismaService) {}

  /** Never throws: a doctor is not refused a patient because a log line failed
   *  (or because manual-patient-view-log.sql is not applied yet). */
  async record(
    doctorId: string,
    user: Pick<AuthenticatedUser, 'id' | 'name' | 'displayName'>,
    patientId: string,
  ): Promise<void> {
    const key = `${patientId}:${doctorId}:${user.id}`;
    if (this.writing.has(key)) return;
    this.writing.add(key);
    try {
      const since = new Date(Date.now() - VIEW_REPEAT_MS);
      const seen = await this.prisma.patientViewLog.findFirst({
        where: {
          patientId,
          doctorId,
          userId: user.id,
          createdAt: { gt: since },
        },
        select: { id: true },
      });
      if (seen) return;
      await this.prisma.patientViewLog.create({
        data: {
          patientId,
          doctorId,
          userId: user.id,
          actorName: user.displayName?.trim() || user.name,
        },
      });
    } catch (e) {
      this.log.error(
        `opening not logged patient=${patientId} user=${user.id}: ${describeError(e)}`,
      );
    } finally {
      this.writing.delete(key);
    }
  }

  /** Newest first. For the practice the patient belongs to, and no other. */
  async list(doctorId: string, patientId: string): Promise<PatientView[]> {
    const patient = await this.prisma.patient.findFirst({
      where: { id: patientId, ...patientReachWhere(doctorId) },
      select: { doctorId: true },
    });
    if (!patient) throw new NotFoundException('Patient not found');
    if (patient.doctorId !== doctorId)
      throw new ForbiddenException(OWNER_ONLY_LOG);

    const rows = await this.prisma.patientViewLog.findMany({
      where: { patientId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: LIST_LIMIT,
    });
    const others = [
      ...new Set(rows.map((r) => r.doctorId).filter((d) => d !== doctorId)),
    ];
    const doctors = others.length
      ? await this.prisma.user.findMany({
          where: { id: { in: others } },
          select: { id: true, name: true, displayName: true },
        })
      : [];
    const nameOf = new Map(
      doctors.map((d) => [d.id, d.displayName?.trim() || d.name]),
    );
    return rows.map((r) => ({
      id: r.id,
      at: r.createdAt,
      name: r.actorName,
      practice:
        r.doctorId === doctorId
          ? null
          : (nameOf.get(r.doctorId) ?? 'A deleted account'),
    }));
  }
}
