import { createTestApp, TestApp } from './support/app';
import {
  loginAs,
  makeAssistantLink,
  makeDoctor,
  makePatient,
  makeSupervisor,
} from './support/fixtures';
import { resetDb } from './support/test-db';

// ⚕️ Who opened a patient's record, and who may read that.
describe('patient access log', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
    await resetDb(t.prisma);
  });
  afterAll(async () => {
    await t.close();
  });

  async function scene() {
    const owner = await makeDoctor(t.prisma);
    const assistant = await makeDoctor(t.prisma);
    const supervisor = await makeDoctor(t.prisma);
    const stranger = await makeDoctor(t.prisma);
    await makeAssistantLink(t.prisma, owner.id, assistant.id, ['pt.info']);
    const patient = await makePatient(t.prisma, owner.id);
    await makeSupervisor(t.prisma, patient.id, supervisor.id);
    return { owner, assistant, supervisor, stranger, patient };
  }

  it('records the owner, an assistant and a supervising doctor, each under their own name', async () => {
    const s = await scene();
    const url = `/api/patients/${s.patient.id}`;
    const owner = await loginAs(t, s.owner);
    const assistant = await loginAs(t, s.assistant);
    const supervisor = await loginAs(t, s.supervisor);
    await owner.get(url).expect(200);
    await assistant.get(url).set('X-Workstation', s.owner.id).expect(200);
    await supervisor.get(url).expect(200);
    await owner.get(url).expect(200); // again within 30 minutes: not a second line

    const res = await owner.get(`${url}/access-log`).expect(200);
    expect(
      res.body.map((r: { name: string; practice: string | null }) => [
        r.name,
        r.practice,
      ]),
    ).toEqual([
      [s.supervisor.name, s.supervisor.name],
      [s.assistant.name, null],
      [s.owner.name, null],
    ]);
  });

  it('records it again once 30 minutes have passed', async () => {
    const s = await scene();
    const owner = await loginAs(t, s.owner);
    await owner.get(`/api/patients/${s.patient.id}`).expect(200);
    await t.prisma.patientViewLog.updateMany({
      where: { patientId: s.patient.id },
      data: { createdAt: new Date(Date.now() - 31 * 60_000) },
    });
    await owner.get(`/api/patients/${s.patient.id}`).expect(200);
    expect(
      await t.prisma.patientViewLog.count({
        where: { patientId: s.patient.id },
      }),
    ).toBe(2);
  });

  it('is read by the patient’s own doctor only', async () => {
    const s = await scene();
    const url = `/api/patients/${s.patient.id}/access-log`;
    const assistant = await loginAs(t, s.assistant);
    await assistant.get(url).set('X-Workstation', s.owner.id).expect(403);
    await (await loginAs(t, s.supervisor)).get(url).expect(403);
    await (await loginAs(t, s.stranger)).get(url).expect(404);
    await t.agent().get(url).expect(401);
  });

  it('a refused opening is refused, and not written as one', async () => {
    const s = await scene();
    const stranger = await loginAs(t, s.stranger);
    await stranger.get(`/api/patients/${s.patient.id}`).expect(404);
    expect(
      await t.prisma.patientViewLog.count({
        where: { patientId: s.patient.id },
      }),
    ).toBe(0);
  });

  it('a patient still opens when the log cannot be written', async () => {
    const s = await scene();
    const owner = await loginAs(t, s.owner);
    const create = jest
      .spyOn(t.prisma.patientViewLog, 'create')
      .mockRejectedValue(new Error('no such table') as never);
    try {
      const res = await owner.get(`/api/patients/${s.patient.id}`).expect(200);
      expect(res.body.id).toBe(s.patient.id);
      expect(create).toHaveBeenCalled();
    } finally {
      create.mockRestore();
    }
  });

  it('outlives the patient it is about', async () => {
    const s = await scene();
    const owner = await loginAs(t, s.owner);
    await owner.get(`/api/patients/${s.patient.id}`).expect(200);
    await owner.delete(`/api/patients/${s.patient.id}`).expect(200);
    expect(
      await t.prisma.patientViewLog.count({
        where: { patientId: s.patient.id },
      }),
    ).toBe(1);
  });
});
