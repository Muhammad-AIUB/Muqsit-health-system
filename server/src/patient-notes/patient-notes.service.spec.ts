import { NotFoundException } from '@nestjs/common';
import { PatientNotesService } from './patient-notes.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { PatientsService } from '../patients/patients.service';

// ⚕️ The personal note is private to the SIGNED-IN USER. These tests pin the
// two ids to their two jobs: the workstation doctor only proves the patient is
// reachable, the user id is the only key a note is read or written under.

const make = (reachable = true) => {
  const findUnique = jest.fn().mockResolvedValue(null);
  const upsert = jest.fn(async (a: { create: Record<string, unknown> }) => ({
    ...a.create,
    updatedAt: new Date(),
  }));
  const prisma = {
    doctorPatientNote: { findUnique, upsert },
  } as unknown as PrismaService;
  const get = jest.fn(async () => {
    if (!reachable) throw new NotFoundException('Patient not found');
    return { id: 'p1' };
  });
  const patients = { get } as unknown as PatientsService;
  return {
    svc: new PatientNotesService(prisma, patients),
    findUnique,
    upsert,
    get,
  };
};

const info = {
  name: 'Rahim',
  age: '42',
  sex: 'Male',
  address: 'Dhaka',
  mobile: '01712345678',
};

describe('PatientNotesService — privacy', () => {
  it("reads the SIGNED-IN user's note, never the workstation doctor's", async () => {
    const { svc, findUnique, get } = make();
    await svc.get('assistant-1', 'owner-doc', 'p1');
    expect(get).toHaveBeenCalledWith('owner-doc', 'p1');
    expect(findUnique.mock.calls[0][0].where).toEqual({
      userId_patientId: { userId: 'assistant-1', patientId: 'p1' },
    });
  });

  it("writes under the signed-in user's id", async () => {
    const { svc, upsert } = make();
    await svc.save('assistant-1', 'owner-doc', 'p1', {
      html: '<b>x</b>',
      patientInfo: info,
    });
    const arg = upsert.mock.calls[0][0] as unknown as {
      where: unknown;
      create: { userId: string };
    };
    expect(arg.where).toEqual({
      userId_patientId: { userId: 'assistant-1', patientId: 'p1' },
    });
    expect(arg.create.userId).toBe('assistant-1');
  });

  it('refuses a patient the caller cannot reach, before touching any note', async () => {
    const { svc, findUnique, upsert } = make(false);
    await expect(svc.get('u1', 'd1', 'p9')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      svc.save('u1', 'd1', 'p9', { html: '', patientInfo: info }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(findUnique).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('keeps the patient details from the FIRST save — a later save changes the note only', async () => {
    const { svc, upsert } = make();
    await svc.save('u1', 'd1', 'p1', {
      html: 'second',
      patientInfo: { ...info, address: 'moved' },
    });
    const arg = upsert.mock.calls[0][0] as unknown as {
      update: Record<string, unknown>;
      create: { patientInfo: unknown };
    };
    expect(arg.update).toEqual({ html: 'second' });
    expect(arg.create.patientInfo).toMatchObject({ address: 'moved' }); // only used when creating
  });
});

describe('PatientNotesService — sharing', () => {
  const build = (sharedRow: unknown, rows: unknown[] = []) => {
    const prisma = {
      doctorPatientNote: {
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue(rows),
      },
      patientNoteSharing: {
        findUnique: jest.fn().mockResolvedValue(sharedRow),
        upsert: jest.fn(),
        deleteMany: jest.fn(),
      },
    };
    const get = jest.fn(async () => ({ id: 'p1' }));
    return {
      prisma,
      get,
      svc: new PatientNotesService(
        prisma as unknown as PrismaService,
        { get } as unknown as PatientsService,
      ),
    };
  };

  it('shows no other note while the patient is not shared, and never asks for them', async () => {
    const { svc, prisma } = build(null);
    const r = await svc.bundle('u1', 'd1', 'p1');
    expect(r).toMatchObject({ shared: false, others: [] });
    expect(prisma.doctorPatientNote.findMany).not.toHaveBeenCalled();
  });

  it("when shared, returns other users' notes but never the caller's own among them", async () => {
    const row = {
      userId: 'u2',
      html: 'hi',
      updatedAt: new Date(),
      user: { name: 'Dr B', displayName: null },
    };
    const { svc, prisma } = build({ patientId: 'p1' }, [row]);
    const r = await svc.bundle('u1', 'd1', 'p1');
    expect(r.shared).toBe(true);
    expect(r.others).toEqual([
      expect.objectContaining({
        authorId: 'u2',
        authorName: 'Dr B',
        html: 'hi',
      }),
    ]);
    expect(
      prisma.doctorPatientNote.findMany.mock.calls[0][0].where,
    ).toMatchObject({ patientId: 'p1', userId: { not: 'u1' } });
  });

  it("never sends another user's sensitive text, and leaves the caller's own note whole", async () => {
    const html = 'Seen <a href="mhs-sensitive:1">SECRET</a> today';
    const row = {
      userId: 'u2',
      html,
      updatedAt: new Date(),
      user: { name: 'Dr B', displayName: null },
    };
    const { svc, prisma } = build({ patientId: 'p1' }, [row]);
    prisma.doctorPatientNote.findUnique.mockResolvedValue({
      patientInfo: {},
      html,
      updatedAt: new Date(),
    });
    const r = await svc.bundle('u1', 'd1', 'p1');
    expect(r.others[0].html).toBe('Seen  today');
    expect(r.note?.html).toBe(html);
  });

  it('reads as not shared, not as an error, when the sharing table is missing', async () => {
    const { svc, prisma } = build(null);
    prisma.patientNoteSharing.findUnique.mockRejectedValue(new Error('P2021'));
    await expect(svc.bundle('u1', 'd1', 'p1')).resolves.toMatchObject({
      shared: false,
      others: [],
    });
  });

  it('refuses to share or read a patient the caller cannot reach', async () => {
    const { svc, prisma, get } = build(null);
    get.mockRejectedValue(new NotFoundException('Patient not found'));
    await expect(svc.setSharing('u1', 'd1', 'p9', true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(svc.bundle('u1', 'd1', 'p9')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.patientNoteSharing.upsert).not.toHaveBeenCalled();
  });

  it('switches sharing on (upsert) and off (delete)', async () => {
    const { svc, prisma } = build(null);
    await svc.setSharing('u1', 'd1', 'p1', true);
    expect(prisma.patientNoteSharing.upsert).toHaveBeenCalled();
    await svc.setSharing('u1', 'd1', 'p1', false);
    expect(prisma.patientNoteSharing.deleteMany).toHaveBeenCalledWith({
      where: { patientId: 'p1' },
    });
  });
});
