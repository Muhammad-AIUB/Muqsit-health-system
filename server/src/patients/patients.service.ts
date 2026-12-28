import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Patient, Prisma } from '@prisma/client';
import { nidMatches, openFamily } from '../prisma/nid-copies';
import { PrismaService } from '../prisma/prisma.service';
import { ROW_LOCK_TX } from '../prisma/row-lock';
import { appendOeEntries, setHxRemoved, type HxKind } from './on-examination';
import { blockEditProblem, findBlock } from './drug-history-edit';
import { patientReachWhere } from './reach';
import {
  CreatePatientDto,
  LinkPatientDto,
  UpdatePatientDto,
} from './dto/patient.dto';

// One entry of a patient's family tree (stored as JSON on Patient.familyMembers).
type FamilyMember = {
  name: string;
  mobile: string;
  nid: string;
  sex: string;
  relation: string;
  // Set when the relative is itself a saved patient — lets the UI jump to them.
  patientId?: string;
};

const isMale = (sex?: string | null) =>
  (sex ?? '').trim().toLowerCase().startsWith('m');

// Given the NEW patient X's role relative to existing patient T (X is T's
// `relation`), return what T is in X's family tree — resolved by T's gender.
// son/daughter ⇒ T is X's parent; father/mother ⇒ T is X's child;
// brother/sister ⇒ T is X's sibling; spouse ⇒ spouse.
function inverseRelation(relation: string, tIsMale: boolean): string {
  switch (relation.trim().toLowerCase()) {
    case 'son':
    case 'daughter':
      return tIsMale ? 'Father' : 'Mother';
    case 'father':
    case 'mother':
      return tIsMale ? 'Son' : 'Daughter';
    case 'brother':
    case 'sister':
      return tIsMale ? 'Brother' : 'Sister';
    case 'spouse':
      return 'Spouse';
    default:
      return 'Spouse';
  }
}

// Normalise an incoming relation to the UI's capitalised vocabulary.
function canonRelation(relation: string): string {
  const r = relation.trim().toLowerCase();
  const map: Record<string, string> = {
    son: 'Son',
    daughter: 'Daughter',
    spouse: 'Spouse',
    father: 'Father',
    mother: 'Mother',
    brother: 'Brother',
    sister: 'Sister',
  };
  return map[r] ?? 'Spouse';
}

// Best-effort sex for the NEW patient when not supplied — inferred from the
// relation (son⇒Male, daughter⇒Female …); spouse ⇒ opposite of T's sex.
function inferSex(relation: string, tIsMale: boolean): string {
  switch (relation.trim().toLowerCase()) {
    case 'son':
    case 'father':
    case 'brother':
      return 'Male';
    case 'daughter':
    case 'mother':
    case 'sister':
      return 'Female';
    case 'spouse':
      return tIsMale ? 'Female' : 'Male';
    default:
      return '';
  }
}

// Every query is scoped to the signed-in doctor — one doctor can never
// see or touch another doctor's patients.
// The owner's in-progress prescription (incompleteRx) is the owner's draft.
// A supervising doctor may open the patient and prescribe fresh, but never
// sees the owner's prescriptions or draft (docs/DOMAIN.md) — so it is
// blanked on every read made by someone other than the owner.
export function forViewer<
  T extends { doctorId: string | null; incompleteRx?: unknown },
>(patient: T, viewerDoctorId: string): T {
  if (patient.doctorId === viewerDoctorId) return patient;
  return { ...patient, incompleteRx: null };
}

@Injectable()
export class PatientsService {
  private readonly log = new Logger(PatientsService.name);

  constructor(private readonly prisma: PrismaService) {}

  list(doctorId: string, search?: string): Promise<Patient[]> {
    const where: Prisma.PatientWhereInput = { doctorId };
    if (search?.trim()) {
      const q = search.trim();
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { mobile: { contains: q } },
        { nid: { contains: q } },
        ...nidMatches(q),
      ];
    }
    return this.prisma.patient.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
    });
  }

  listWatched(doctorId: string): Promise<Patient[]> {
    return this.prisma.patient.findMany({
      where: { doctorId, watched: true },
      orderBy: { updatedAt: 'desc' },
    });
  }

  // A patient is accessible when they belong to this doctor OR this doctor was
  // assigned as a supervising doctor on them (4.docx). Supervisors see the
  // patient's info and prescribe fresh — the owner's prescriptions stay scoped
  // to the owner because prescription queries filter by their own doctorId.
  private accessibleWhere(doctorId: string) {
    return patientReachWhere(doctorId);
  }

  async get(doctorId: string, id: string): Promise<Patient> {
    const patient = await this.prisma.patient.findFirst({
      where: { id, ...this.accessibleWhere(doctorId) },
    });
    if (!patient) throw new NotFoundException('Patient not found');
    return (await this.withOwnDraft(doctorId, [patient]))[0];
  }

  // ⚕️ Each practice reads ITS OWN parked visit as `incompleteRx` (19/10/2026):
  // the owner's practice the patient's own column, a supervising practice its
  // `SupervisedDraft` — never the owner's (forViewer), never another's.
  //
  // ⚕️ `SupervisedDraft` is applied by hand (manual-supervised-draft.sql). If it
  // is missing, the parked visit is read as none — as before that table — and
  // the log says why: the patient is never refused for it (review, 19/10/2026:
  // every supervised patient answered 500).
  private async withOwnDraft(
    doctorId: string,
    patients: Patient[],
  ): Promise<Patient[]> {
    const foreign = patients
      .filter((p) => p.doctorId !== doctorId)
      .map((p) => p.id);
    let drafts: { patientId: string; data: Prisma.JsonValue }[] = [];
    if (foreign.length) {
      try {
        drafts = await this.prisma.supervisedDraft.findMany({
          where: { doctorId, patientId: { in: foreign } },
          select: { patientId: true, data: true },
        });
      } catch (e) {
        if (
          !(
            e instanceof Prisma.PrismaClientKnownRequestError &&
            e.code === 'P2021'
          )
        )
          throw e;
        this.log.error(
          "SupervisedDraft does not exist — apply prisma/manual-supervised-draft.sql. A supervising practice's parked visit reads as none until it is.",
        );
      }
    }
    const mine = new Map(drafts.map((d) => [d.patientId, d.data]));
    return patients.map((p) =>
      p.doctorId === doctorId
        ? p
        : { ...forViewer(p, doctorId), incompleteRx: mine.get(p.id) ?? null },
    );
  }

  // A supervising practice parks its unprinted visit here (`data`), or takes
  // it away (null). The owner's practice parks in the patient's own
  // `incompleteRx` (PATCH /patients/:id), and is refused here.
  async setSupervisedDraft(
    doctorId: string,
    id: string,
    data: Record<string, unknown> | null,
  ): Promise<{ ok: true }> {
    const patient = await this.prisma.patient.findFirst({
      where: { id, ...this.accessibleWhere(doctorId) },
      select: { id: true, doctorId: true },
    });
    if (!patient) throw new NotFoundException('Patient not found');
    if (patient.doctorId === doctorId) {
      throw new BadRequestException(
        "This is your practice's patient: their unprinted prescription is kept on the patient record.",
      );
    }
    if (data === null) {
      await this.prisma.supervisedDraft.deleteMany({
        where: { doctorId, patientId: id },
      });
    } else {
      await this.prisma.supervisedDraft.upsert({
        where: { doctorId_patientId: { doctorId, patientId: id } },
        create: {
          doctorId,
          patientId: id,
          data: data as Prisma.InputJsonValue,
        },
        update: { data: data as Prisma.InputJsonValue },
      });
    }
    return { ok: true };
  }

  // ⚕️ Lines ADDED to the drug history (19/10/2026): appended, under the row's
  // lock, to whatever the record holds at that moment — never a list a client
  // built. "+ Add medicine" after Save & print first sent the editor's whole
  // list (independent review, before release): one device's copy, behind the
  // record, erased the medicines another device had just printed. The owner's
  // practice only, as PATCH: a supervising doctor never writes the owner's
  // record. A stored value that is not a list is refused, never replaced.
  async appendDrugHistory(
    doctorId: string,
    id: string,
    entries: string[],
  ): Promise<{ drugHistory: unknown[] }> {
    const patient = await this.prisma.patient.findFirst({
      where: { id, ...this.accessibleWhere(doctorId) },
      select: { id: true, doctorId: true },
    });
    if (!patient) throw new NotFoundException('Patient not found');
    if (patient.doctorId !== doctorId) {
      throw new ForbiddenException(
        'Supervising doctors cannot modify the patient record',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ drugHistory: unknown }>>`
        SELECT "drugHistory" FROM "Patient" WHERE "id" = ${id} FOR UPDATE
      `;
      const stored = locked[0]?.drugHistory;
      if (!Array.isArray(stored)) {
        throw new ConflictException(
          "This patient's drug history could not be read, so nothing was added to it.",
        );
      }
      const next = [...stored, ...entries];
      await tx.patient.update({
        where: { id },
        data: { drugHistory: next as Prisma.InputJsonValue },
      });
      return { drugHistory: next };
    }, ROW_LOCK_TX); // waits its turn behind the row lock — prisma/row-lock.ts
  }

  // ⚕️ ONE stored medicine's date and duration put right (physician's sheet,
  // 07/11/2026) — the only place a stored drug-history line is rewritten.
  // `replace` is the block as the doctor saw it (a medicine and its tapering
  // lines); it is found in the record BY ITS TEXT under the row's lock, never at
  // a position a client read earlier, and when it is no longer there — another
  // device changed it — nothing is written and the doctor is told so. What may
  // replace it is `blockEditProblem`: the same lines with another date and other
  // durations, never another name, dose or food, never more or fewer lines. The
  // owner's practice only, as the append: a supervising doctor never writes the
  // owner's record. A stored value that is not a list is refused, never replaced.
  async replaceDrugHistoryBlock(
    doctorId: string,
    id: string,
    replace: string[],
    replacement: string[],
  ): Promise<{ drugHistory: unknown[] }> {
    const patient = await this.prisma.patient.findFirst({
      where: { id, ...this.accessibleWhere(doctorId) },
      select: { id: true, doctorId: true },
    });
    if (!patient) throw new NotFoundException('Patient not found');
    if (patient.doctorId !== doctorId) {
      throw new ForbiddenException(
        'Supervising doctors cannot modify the patient record',
      );
    }
    const problem = blockEditProblem(replace, replacement);
    if (problem) throw new BadRequestException(problem);
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ drugHistory: unknown }>>`
        SELECT "drugHistory" FROM "Patient" WHERE "id" = ${id} FOR UPDATE
      `;
      const stored = locked[0]?.drugHistory;
      if (!Array.isArray(stored)) {
        throw new ConflictException(
          "This patient's drug history could not be read, so nothing was changed.",
        );
      }
      const at = findBlock(stored, replace);
      if (at === -1) {
        throw new ConflictException(
          "This medicine's line has changed since the list was read, so nothing was changed. Open the list again and make the change once more.",
        );
      }
      const next = [
        ...stored.slice(0, at),
        ...replacement,
        ...stored.slice(at + replace.length),
      ];
      await tx.patient.update({
        where: { id },
        data: { drugHistory: next as Prisma.InputJsonValue },
      });
      return { drugHistory: next };
    }, ROW_LOCK_TX); // waits its turn behind the row lock — prisma/row-lock.ts
  }

  // ⚕️ On-examination findings appended to the patient's SHARED history
  // (`Patient.onExaminationSummary`, `{date, text, by?}`), under the row's lock
  // like the drug-history append. Reach is `accessibleWhere` — the owner's
  // practice AND a supervising one: the physician's rule is that every doctor
  // of the patient sees, and adds to, the same history. Append only: an entry
  // already there (same date, same text, case and spacing aside) is not written
  // twice, and nothing stored is changed or removed. `by` is the name of the
  // practice doctor the request acts for (`@WorkstationDoctorId()`), never a
  // value a client sends; an older entry without it stays without it.
  async appendOnExamination(
    doctorId: string,
    id: string,
    entries: Array<{ date: string; text: string }>,
  ): Promise<{ onExaminationSummary: unknown[] }> {
    const patient = await this.prisma.patient.findFirst({
      where: { id, ...this.accessibleWhere(doctorId) },
      select: { id: true },
    });
    if (!patient) throw new NotFoundException('Patient not found');
    const author = await this.prisma.user.findUnique({
      where: { id: doctorId },
      select: { name: true, displayName: true },
    });
    const by = (
      author?.displayName?.trim() ||
      author?.name?.trim() ||
      ''
    ).slice(0, 160);
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ onExaminationSummary: unknown }>
      >`
        SELECT "onExaminationSummary" FROM "Patient" WHERE "id" = ${id} FOR UPDATE
      `;
      const stored = locked[0]?.onExaminationSummary;
      if (!Array.isArray(stored)) {
        throw new ConflictException(
          "This patient's examination history could not be read, so nothing was added to it.",
        );
      }
      const next = appendOeEntries(stored, entries, by);
      if (next.length !== stored.length) {
        await tx.patient.update({
          where: { id },
          data: { onExaminationSummary: next as Prisma.InputJsonValue },
        });
      }
      return { onExaminationSummary: next };
    }, ROW_LOCK_TX); // waits its turn behind the row lock — prisma/row-lock.ts
  }

  // ⚕️ A Disease / Surgical history entry of the shared history taken off, or
  // put back (sheet 28/10/2026, item 7). SOFT: the entry stays in the row with
  // `removedAt` / `removedBy` (the practice doctor's name, never a client's
  // word), and every reader leaves it out. Same reach and the same row lock as
  // the append. Nothing to do — already removed elsewhere, or not there — is
  // a 409 in a doctor's words, never a quiet success.
  async setHistoryEntryRemoved(
    doctorId: string,
    id: string,
    kind: HxKind,
    text: string,
    remove: boolean,
  ): Promise<{ onExaminationSummary: unknown[] }> {
    const patient = await this.prisma.patient.findFirst({
      where: { id, ...this.accessibleWhere(doctorId) },
      select: { id: true },
    });
    if (!patient) throw new NotFoundException('Patient not found');
    const author = await this.prisma.user.findUnique({
      where: { id: doctorId },
      select: { name: true, displayName: true },
    });
    const by = (
      author?.displayName?.trim() ||
      author?.name?.trim() ||
      ''
    ).slice(0, 160);
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ onExaminationSummary: unknown }>
      >`
        SELECT "onExaminationSummary" FROM "Patient" WHERE "id" = ${id} FOR UPDATE
      `;
      const stored = locked[0]?.onExaminationSummary;
      if (!Array.isArray(stored)) {
        throw new ConflictException(
          "This patient's history could not be read, so nothing was changed.",
        );
      }
      const { next, changed } = setHxRemoved(
        stored,
        kind,
        text,
        remove ? { at: new Date().toISOString(), by } : null,
      );
      if (!changed) {
        throw new ConflictException(
          remove
            ? "This entry is no longer in the patient's history — it may have been removed on another screen."
            : 'This entry was not found among the removed history, so nothing was put back.',
        );
      }
      await tx.patient.update({
        where: { id },
        data: { onExaminationSummary: next as Prisma.InputJsonValue },
      });
      return { onExaminationSummary: next };
    }, ROW_LOCK_TX); // waits its turn behind the row lock — prisma/row-lock.ts
  }

  // Every patient sharing a phone number, newest first. Powers the prescription
  // mobile-lookup dropdown (one number can map to several family members).
  // Includes patients this doctor supervises.
  findByMobile(doctorId: string, mobile: string): Promise<Patient[]> {
    const m = mobile.trim();
    if (!m) return Promise.resolve([]);
    return this.prisma.patient
      .findMany({
        where: { mobile: m, ...this.accessibleWhere(doctorId) },
        orderBy: { updatedAt: 'desc' },
      })
      .then((rows) => this.withOwnDraft(doctorId, rows));
  }

  // Family-tree members (across the doctor's patients) whose number matches —
  // shown as info-only rows in the mobile lookup ("this number is X's father").
  async relativesByMobile(
    doctorId: string,
    mobile: string,
  ): Promise<
    Array<{
      patientId: string;
      patientName: string;
      name: string;
      relation: string;
      sex: string;
      mobile: string;
    }>
  > {
    const m = mobile.trim();
    if (!m) return [];
    const rows = await this.prisma.$queryRaw<
      Array<{
        patientId: string;
        patientName: string;
        member: Record<string, unknown>;
      }>
    >`
      SELECT p."id" AS "patientId", p."name" AS "patientName", fm.value AS member
      FROM "Patient" p, jsonb_array_elements(p."familyMembers") fm
      WHERE p."doctorId" = ${doctorId}
        AND jsonb_typeof(p."familyMembers") = 'array'
        AND fm.value->>'mobile' = ${m}
      LIMIT 20
    `;
    return rows.map((r) => ({
      patientId: r.patientId,
      patientName: r.patientName,
      name: String(r.member?.name ?? ''),
      relation: String(r.member?.relation ?? ''),
      sex: String(r.member?.sex ?? ''),
      mobile: String(r.member?.mobile ?? ''),
    }));
  }

  create(doctorId: string, dto: CreatePatientDto): Promise<Patient> {
    const { dob, ...rest } = dto;
    // Loose cast: `ageAsOfYear` may not be in the generated client yet (the DB
    // column exists, so Postgres accepts it at runtime).
    return this.prisma.patient.create({
      data: {
        ...(rest as Record<string, unknown>),
        dob: dob ? new Date(dob) : null,
        doctorId,
      } as Prisma.PatientUncheckedCreateInput,
    });
  }

  // Create a NEW patient X related to an EXISTING patient T, writing reciprocal
  // family-tree links to both. `relation` is X's role relative to T (X is T's
  // <relation>). Atomic — both rows are written in one transaction.
  async linkNew(
    doctorId: string,
    dto: LinkPatientDto,
  ): Promise<{ newPatient: Patient; existing: Patient }> {
    const existing = await this.get(doctorId, dto.existingId); // access check
    // get() also admits a supervising doctor, but linking rewrites the OWNER's
    // family tree — the same mutation update() refuses a supervisor.
    if (existing.doctorId !== doctorId) {
      throw new ForbiddenException(
        'Supervising doctors cannot modify the patient record',
      );
    }
    const tIsMale = isMale(existing.sex);

    const relInExistingTree = canonRelation(dto.relation); // what X is to T
    const relInNewTree = inverseRelation(dto.relation, tIsMale); // what T is to X
    const newSex = dto.sex?.trim() || inferSex(dto.relation, tIsMale);
    const mobile = dto.mobile?.trim() || existing.mobile || undefined;

    const newTree: FamilyMember[] = [
      {
        name: existing.name,
        mobile: existing.mobile ?? '',
        nid: '',
        sex: existing.sex ?? '',
        relation: relInNewTree,
        patientId: existing.id,
      },
    ];

    const [newPatient, updatedExisting] = await this.prisma.$transaction(
      async (tx) => {
        const created = await tx.patient.create({
          data: {
            name: dto.name,
            mobile,
            sex: newSex || null,
            hospitalId: dto.hospitalId,
            dob: dto.dob ? new Date(dto.dob) : null,
            age: dto.age,
            ageAsOfYear: dto.ageAsOfYear,
            fullAddress: dto.fullAddress,
            familyMembers: newTree as unknown as Prisma.InputJsonValue,
            doctorId,
          } as Prisma.PatientUncheckedCreateInput,
        });

        // Re-read the existing patient's family tree INSIDE the transaction with a
        // row lock, so two concurrent linkNew calls against the same patient
        // serialize instead of both starting from the same pre-transaction
        // snapshot (which silently dropped one appended member).
        const locked = await tx.$queryRaw<Array<{ familyMembers: unknown }>>`
        SELECT "familyMembers" FROM "Patient" WHERE "id" = ${existing.id} FOR UPDATE
      `;
        // Raw SQL does not pass the client that opens an encrypted NID.
        const stored = openFamily(locked[0]?.familyMembers);
        const existingTree = (Array.isArray(stored)
          ? stored
          : []) as unknown as FamilyMember[];
        const nextExistingTree: FamilyMember[] = [
          ...existingTree,
          {
            name: created.name,
            mobile: created.mobile ?? '',
            nid: '',
            sex: created.sex ?? '',
            relation: relInExistingTree,
            patientId: created.id,
          },
        ];
        const updated = await tx.patient.update({
          where: { id: existing.id },
          data: {
            familyMembers: nextExistingTree as unknown as Prisma.InputJsonValue,
          },
        });
        return [created, updated];
      },
      ROW_LOCK_TX,
    ); // waits its turn behind the row lock — prisma/row-lock.ts

    return { newPatient, existing: updatedExisting };
  }

  async update(
    doctorId: string,
    id: string,
    dto: UpdatePatientDto,
  ): Promise<Patient> {
    const patient = await this.get(doctorId, id); // ownership-or-supervisor access check
    // A supervising doctor (accessibleWhere lets them read/prescribe) must never
    // mutate the OWNER's canonical patient record — demographics, family tree,
    // clinical history, or the owner's in-progress prescription snapshot
    // (incompleteRx). Mirror the owner-only rule enforced in remove().
    if (patient.doctorId !== doctorId) {
      throw new ForbiddenException(
        'Supervising doctors cannot modify the patient record',
      );
    }
    const {
      dob,
      hmDrugDates,
      hmSymptomDates,
      hmSelectedDrugs,
      familyMembers,
      investigationSummary,
      onExaminationSummary,
      drugHistory,
      incompleteRx,
      imageThumbs,
      ...rest
    } = dto;
    // Loose cast: new columns may not yet be in the generated client; the DB
    // columns exist so Postgres accepts them at runtime.
    const extra = rest as Record<string, unknown>;
    if (hmSelectedDrugs !== undefined) extra.hmSelectedDrugs = hmSelectedDrugs;
    if (familyMembers !== undefined)
      extra.familyMembers = familyMembers as Prisma.InputJsonValue;
    if (investigationSummary !== undefined)
      extra.investigationSummary =
        investigationSummary as Prisma.InputJsonValue;
    if (onExaminationSummary !== undefined)
      extra.onExaminationSummary =
        onExaminationSummary as Prisma.InputJsonValue;
    if (drugHistory !== undefined)
      extra.drugHistory = drugHistory as Prisma.InputJsonValue;
    // Whole-value write like every other Json column here: the client sends the
    // full map, which it built from the stored one. It never travels alone —
    // only in the same PATCH as the gallery it belongs to.
    if (imageThumbs !== undefined)
      extra.imageThumbs = imageThumbs as Prisma.InputJsonValue;
    if (incompleteRx !== undefined)
      extra.incompleteRx =
        incompleteRx === null
          ? Prisma.DbNull
          : (incompleteRx as Prisma.InputJsonValue);
    return this.prisma.patient.update({
      where: { id },
      data: {
        ...extra,
        ...(dob !== undefined ? { dob: dob ? new Date(dob) : null } : {}),
        ...(hmDrugDates !== undefined
          ? { hmDrugDates: hmDrugDates as Prisma.InputJsonValue }
          : {}),
        ...(hmSymptomDates !== undefined
          ? { hmSymptomDates: hmSymptomDates as Prisma.InputJsonValue }
          : {}),
      },
    });
  }

  async remove(doctorId: string, id: string): Promise<{ id: string }> {
    // Deleting stays OWNER-ONLY — a supervising doctor must never be able to
    // delete another practice's patient.
    const owned = await this.prisma.patient.findFirst({
      where: { id, doctorId },
      select: { id: true },
    });
    if (!owned) throw new NotFoundException('Patient not found');
    // Prescription cascades with the patient. A supervising doctor's Rx is
    // stored under THEIR doctorId and is invisible to the owner, so deleting
    // here would destroy another doctor's legal records unseen. Refuse.
    const foreignRx = await this.prisma.prescription.count({
      where: { patientId: id, doctorId: { not: doctorId } },
    });
    if (foreignRx > 0) {
      throw new ConflictException(
        'Another doctor has prescriptions for this patient, so the record cannot be deleted.',
      );
    }
    await this.prisma.patient.delete({ where: { id } });
    return { id };
  }
}
