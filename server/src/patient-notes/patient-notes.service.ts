import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describeError } from '../errors/safe-error';
import { PrismaService } from '../prisma/prisma.service';
import { PatientsService } from '../patients/patients.service';
import {
  PatientInfoDto,
  SaveNoteEntryDto,
  SavePatientNoteDto,
} from './dto/patient-note.dto';
import { withoutSensitive } from './without-sensitive';

export interface PatientNoteView {
  patientInfo: PatientInfoDto;
  html: string;
  updatedAt: Date;
}

/** One piece of writing as the CALLER may read it. */
export interface NoteBlock {
  /** The entry's id; `earlier…` for a note written before entries. */
  id: string;
  mine: boolean;
  /** Written before entries existed: saved through `PUT /:patientId`. */
  earlier: boolean;
  anonymous: boolean;
  /** Both null for an anonymous entry: what is not shown is not sent. */
  authorName: string | null;
  writtenAt: Date | null;
  html: string;
}

export interface PatientNotesBundle {
  note: PatientNoteView | null;
  /** The CALLER has ticked sharing for this patient. */
  shared: boolean;
  /** Oldest first. */
  blocks: NoteBlock[];
}

/** Anything left to read once the sensitive text is out of it. */
const hasWords = (html: string) =>
  html.replace(/<[^>]*>|&nbsp;|[\s\u00a0\u200b]/g, '') !== '';

const details = (p: PatientInfoDto) =>
  ({
    name: p.name ?? '',
    age: p.age ?? '',
    sex: p.sex ?? '',
    address: p.address ?? '',
    mobile: p.mobile ?? '',
  }) as unknown as Prisma.InputJsonValue;

const AUTHOR = { select: { name: true, displayName: true } } as const;

/**
 * ⚕️ "My Personal Note for This Patient" — private to the SIGNED-IN USER.
 *
 * Two ids, two jobs, and they must never be swapped:
 *  • `workstationDoctorId` only proves the caller can reach this patient at
 *    all (the same `PatientsService.get` every patient route uses) — without
 *    it, a user could write a note against any patient id they guessed;
 *  • `userId` (the authenticated user) is the ONLY key the note is read or
 *    written under. An assistant inside Dr. X's workstation reads their own
 *    note, never Dr. X's; Dr. X never reads theirs.
 */
@Injectable()
export class PatientNotesService implements OnModuleInit {
  private readonly log = new Logger(PatientNotesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly patients: PatientsService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.prisma.$queryRaw`SELECT 1 FROM "DoctorPatientNote" LIMIT 1`;
    } catch (e) {
      this.log.error(
        'DoctorPatientNote is unreadable — personal patient notes are DEAD. Apply ' +
          `server/prisma/manual-doctor-patient-note.sql through the tunnel. Cause: ${describeError(e)}`,
      );
    }
  }

  async get(
    userId: string,
    workstationDoctorId: string,
    patientId: string,
  ): Promise<PatientNoteView | null> {
    await this.patients.get(workstationDoctorId, patientId); // 404 when unreachable
    const row = await this.prisma.doctorPatientNote.findUnique({
      where: { userId_patientId: { userId, patientId } },
      select: { patientInfo: true, html: true, updatedAt: true },
    });
    return row
      ? {
          patientInfo: row.patientInfo as PatientInfoDto,
          html: row.html,
          updatedAt: row.updatedAt,
        }
      : null;
  }

  /**
   * The caller's own note and entries, and — only for a user who has ticked
   * sharing — the writing of every OTHER user who has ticked it too, WITHOUT
   * the text its author marked sensitive (`withoutSensitive`: it must not leave
   * the server) and, for an anonymous entry, without name or time. Reaching the
   * patient (`patients.get`) is the only door. A missing sharing table must not
   * break the private note: it reads as "not shared".
   */
  async bundle(
    userId: string,
    workstationDoctorId: string,
    patientId: string,
  ): Promise<PatientNotesBundle> {
    const note = await this.get(userId, workstationDoctorId, patientId);
    let sharers: string[] = [];
    try {
      const rows = await this.prisma.patientNoteShare.findMany({
        where: { patientId },
        select: { userId: true },
      });
      sharers = rows.map((r) => r.userId);
    } catch (e) {
      this.log.error(
        `PatientNoteShare unreadable — notes stay private. Apply manual-patient-note-entries.sql. Cause: ${describeError(e)}`,
      );
    }
    const shared = sharers.includes(userId);
    const authors = shared ? sharers : [userId];
    const [earlier, entries] = await Promise.all([
      this.prisma.doctorPatientNote.findMany({
        where: { patientId, userId: { in: authors }, NOT: { html: '' } },
        select: { userId: true, html: true, updatedAt: true, user: AUTHOR },
      }),
      this.prisma.patientNoteEntry.findMany({
        where: { patientId, userId: { in: authors }, NOT: { html: '' } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          userId: true,
          html: true,
          anonymous: true,
          createdAt: true,
          user: AUTHOR,
        },
      }),
    ]);
    const all = [
      ...earlier.map((r, i) => ({
        ...r,
        id: r.userId === userId ? 'earlier' : `earlier-${i}`,
        earlier: true,
        anonymous: false,
        at: r.updatedAt,
      })),
      ...entries.map((r) => ({ ...r, earlier: false, at: r.createdAt })),
    ].sort((x, y) => x.at.getTime() - y.at.getTime());
    const blocks: NoteBlock[] = [];
    for (const r of all) {
      const mine = r.userId === userId;
      const html = mine ? r.html : withoutSensitive(r.html);
      if (!mine && !hasWords(html)) continue;
      blocks.push({
        id: r.id,
        mine,
        earlier: r.earlier,
        anonymous: r.anonymous,
        authorName: r.anonymous ? null : r.user.displayName || r.user.name,
        writtenAt: r.anonymous ? null : r.at,
        html,
      });
    }
    return { note, shared, blocks };
  }

  /**
   * A new entry, or a change to the caller's own. Keyed by the id the browser
   * made, so a send repeated after a lost answer is one entry. Another user's
   * id, or an id of another patient, is "not found": nothing says it exists.
   */
  async saveEntry(
    userId: string,
    workstationDoctorId: string,
    patientId: string,
    entryId: string,
    dto: SaveNoteEntryDto,
  ): Promise<NoteBlock> {
    await this.patients.get(workstationDoctorId, patientId);
    const found = () =>
      this.prisma.patientNoteEntry.findUnique({
        where: { id: entryId },
        select: { userId: true, patientId: true },
      });
    let row = await found();
    if (!row) {
      // The patient's details are kept from the first thing this user writes
      // here; an existing note is left exactly as it is.
      await this.prisma.doctorPatientNote.upsert({
        where: { userId_patientId: { userId, patientId } },
        create: { userId, patientId, patientInfo: details(dto.patientInfo) },
        update: {},
      });
      try {
        await this.prisma.patientNoteEntry.create({
          data: {
            id: entryId,
            userId,
            patientId,
            html: dto.html,
            anonymous: dto.anonymous === true,
          },
        });
      } catch (e) {
        // The same send, arriving twice at once: the other one made the row.
        if ((e as { code?: string }).code !== 'P2002') throw e;
      }
      row = await found();
    }
    if (!row || row.userId !== userId || row.patientId !== patientId) {
      throw new NotFoundException('Note entry not found');
    }
    const saved = await this.prisma.patientNoteEntry.update({
      where: { id: entryId },
      data: { html: dto.html },
      select: { html: true, anonymous: true, createdAt: true, user: AUTHOR },
    });
    return {
      id: entryId,
      mine: true,
      earlier: false,
      anonymous: saved.anonymous,
      authorName: saved.anonymous
        ? null
        : saved.user.displayName || saved.user.name,
      writtenAt: saved.anonymous ? null : saved.createdAt,
      html: saved.html,
    };
  }

  /** The caller's own tick, on or off. Reaching the patient is the gate. */
  async setSharing(
    userId: string,
    workstationDoctorId: string,
    patientId: string,
    shared: boolean,
  ): Promise<{ shared: boolean }> {
    await this.patients.get(workstationDoctorId, patientId);
    if (shared) {
      await this.prisma.patientNoteShare.upsert({
        where: { patientId_userId: { patientId, userId } },
        create: { patientId, userId },
        update: {},
      });
    } else {
      await this.prisma.patientNoteShare.deleteMany({
        where: { patientId, userId },
      });
    }
    return { shared };
  }

  async save(
    userId: string,
    workstationDoctorId: string,
    patientId: string,
    dto: SavePatientNoteDto,
  ): Promise<PatientNoteView> {
    await this.patients.get(workstationDoctorId, patientId);
    const row = await this.prisma.doctorPatientNote.upsert({
      where: { userId_patientId: { userId, patientId } },
      create: {
        userId,
        patientId,
        patientInfo: details(dto.patientInfo),
        html: dto.html,
      },
      // The patient details stay as they were at the first save.
      update: { html: dto.html },
      select: { patientInfo: true, html: true, updatedAt: true },
    });
    return {
      patientInfo: row.patientInfo as PatientInfoDto,
      html: row.html,
      updatedAt: row.updatedAt,
    };
  }
}
