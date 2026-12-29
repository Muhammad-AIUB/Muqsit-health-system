import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describeError } from '../errors/safe-error';
import { PrismaService } from '../prisma/prisma.service';
import { PatientsService } from '../patients/patients.service';
import { PatientInfoDto, SavePatientNoteDto } from './dto/patient-note.dto';
import { withoutSensitive } from './without-sensitive';

export interface PatientNoteView {
  patientInfo: PatientInfoDto;
  html: string;
  updatedAt: Date;
}

/** Another user's note, shown only while the patient's notes are shared. */
export interface SharedNoteView {
  authorId: string;
  authorName: string;
  html: string;
  updatedAt: Date;
}

export interface PatientNotesBundle {
  note: PatientNoteView | null;
  /** The patient's notes are open to everyone who can reach the patient. */
  shared: boolean;
  /** Other users' notes — always empty unless `shared`. */
  others: SharedNoteView[];
}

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
   * The caller's own note PLUS, only while the patient is shared, every other
   * user's note on that patient, WITHOUT the text its author marked sensitive
   * (`withoutSensitive`: it must not leave the server). Reaching the patient (`patients.get`) is the
   * only door — a note of a patient the caller cannot reach is never returned.
   * A missing sharing table must not break the private note: it reads as "not
   * shared" (the migration is applied by hand).
   */
  async bundle(
    userId: string,
    workstationDoctorId: string,
    patientId: string,
  ): Promise<PatientNotesBundle> {
    const note = await this.get(userId, workstationDoctorId, patientId);
    let shared = false;
    try {
      shared = !!(await this.prisma.patientNoteSharing.findUnique({
        where: { patientId },
        select: { patientId: true },
      }));
    } catch (e) {
      this.log.error(
        `PatientNoteSharing unreadable — notes stay private. Apply manual-patient-note-sharing.sql. Cause: ${describeError(e)}`,
      );
    }
    if (!shared) return { note, shared: false, others: [] };
    const rows = await this.prisma.doctorPatientNote.findMany({
      where: { patientId, userId: { not: userId }, NOT: { html: '' } },
      orderBy: { updatedAt: 'desc' },
      select: {
        userId: true,
        html: true,
        updatedAt: true,
        user: { select: { name: true, displayName: true } },
      },
    });
    return {
      note,
      shared: true,
      others: rows.map((r) => ({
        authorId: r.userId,
        authorName: r.user.displayName || r.user.name,
        html: withoutSensitive(r.html),
        updatedAt: r.updatedAt,
      })),
    };
  }

  /** Turn sharing on or off for the patient. Reaching the patient is the gate. */
  async setSharing(
    userId: string,
    workstationDoctorId: string,
    patientId: string,
    shared: boolean,
  ): Promise<{ shared: boolean }> {
    await this.patients.get(workstationDoctorId, patientId);
    if (shared) {
      await this.prisma.patientNoteSharing.upsert({
        where: { patientId },
        create: { patientId, enabledByUserId: userId },
        update: { enabledByUserId: userId },
      });
    } else {
      await this.prisma.patientNoteSharing.deleteMany({ where: { patientId } });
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
    const info: PatientInfoDto = {
      name: dto.patientInfo.name ?? '',
      age: dto.patientInfo.age ?? '',
      sex: dto.patientInfo.sex ?? '',
      address: dto.patientInfo.address ?? '',
      mobile: dto.patientInfo.mobile ?? '',
    };
    const row = await this.prisma.doctorPatientNote.upsert({
      where: { userId_patientId: { userId, patientId } },
      create: {
        userId,
        patientId,
        patientInfo: info as unknown as Prisma.InputJsonValue,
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
