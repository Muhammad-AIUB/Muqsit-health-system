import { randomUUID } from 'crypto';
import type { User } from '@prisma/client';
import { createTestApp, TestApp } from './support/app';
import { loginAs, makeAssistantLink, makeDoctor } from './support/fixtures';
import { resetDb } from './support/test-db';

// ⚕️ "My Personal Note for This Patient" as dated entries (physician's sheet,
// 30/12/2026), through the real HTTP pipeline and the real database. What has
// to hold: another user's writing arrives only when BOTH have ticked sharing,
// never with its sensitive text, and an anonymous entry arrives with no name,
// no time and nothing else that says who wrote it.

type Browser = ReturnType<TestApp['agent']>;

interface Block {
  id: string;
  mine: boolean;
  earlier: boolean;
  anonymous: boolean;
  authorName: string | null;
  writtenAt: string | null;
  html: string;
}

const info = {
  name: 'Made-up Patient',
  age: '40',
  sex: 'Male',
  address: '',
  mobile: '01700000000',
};

describe('/api/patient-notes', () => {
  let t: TestApp;
  let A: User, asst: User;
  let a: Browser, as: Browser, stranger: Browser;
  let patientId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  // Two users who both reach the patient: the doctor and their assistant.
  beforeEach(async () => {
    await resetDb(t.prisma);
    A = await makeDoctor(t.prisma, { name: 'Dr. Alpha' });
    asst = await makeDoctor(t.prisma, {
      name: 'Dr. Beta',
      accountTier: 'secondary',
    });
    const other = await makeDoctor(t.prisma);
    await makeAssistantLink(t.prisma, A.id, asst.id, []);
    a = await loginAs(t, A);
    as = await loginAs(t, asst);
    stranger = await loginAs(t, other);
    const p = await t.prisma.patient.create({
      data: { doctorId: A.id, name: info.name, mobile: info.mobile },
    });
    patientId = p.id;
  });

  const url = () => `/api/patient-notes/${patientId}`;
  const inWorkstation = (req: ReturnType<Browser['get']>) =>
    req.set('X-Workstation', A.id);
  const write = (
    who: Browser,
    html: string,
    extra: { id?: string; anonymous?: boolean } = {},
  ) => {
    const req = who.put(`${url()}/entries/${extra.id ?? randomUUID()}`);
    if (who === as) req.set('X-Workstation', A.id);
    return req.send({
      html,
      patientInfo: info,
      ...(extra.anonymous === undefined ? {} : { anonymous: extra.anonymous }),
    });
  };
  const share = async (who: Browser, shared: boolean) => {
    const req = who.put(`${url()}/sharing`);
    if (who === as) req.set('X-Workstation', A.id);
    expect((await req.send({ shared })).status).toBe(200);
  };
  const read = async (who: Browser) => {
    const req = who.get(url());
    const res = await (who === as ? inWorkstation(req) : req);
    expect(res.status).toBe(200);
    return res.body as { shared: boolean; blocks: Block[] };
  };
  const words = async (who: Browser) =>
    (await read(who)).blocks.map((b) => b.html);

  it('stamps an entry with the writer’s name and the server’s time, oldest first', async () => {
    expect((await write(a, 'first')).status).toBe(200);
    expect((await write(a, 'second')).status).toBe(200);
    const { blocks } = await read(a);
    expect(blocks.map((b) => b.html)).toEqual(['first', 'second']);
    expect(blocks[0]).toMatchObject({
      mine: true,
      anonymous: false,
      authorName: 'Dr. Alpha',
    });
    expect(Date.parse(blocks[0].writtenAt!)).not.toBeNaN();
  });

  it('⚕️ shows another user’s writing only when BOTH have ticked sharing', async () => {
    await write(a, 'from alpha');
    await write(as, 'from beta');
    expect(await words(a)).toEqual(['from alpha']);
    expect(await words(as)).toEqual(['from beta']);

    await share(a, true);
    expect(await words(a)).toEqual(['from alpha']);
    expect(await words(as)).toEqual(['from beta']); // beta has not ticked
    expect((await read(as)).shared).toBe(false);

    await share(as, true);
    expect(await words(a)).toEqual(['from alpha', 'from beta']);
    expect(await words(as)).toEqual(['from alpha', 'from beta']);

    // Unticking takes one user's writing away from the others, and theirs from them.
    await share(a, false);
    expect(await words(a)).toEqual(['from alpha']);
    expect(await words(as)).toEqual(['from beta']);
  });

  it('⚕️ never sends another user’s sensitive text, nor an entry that held nothing else', async () => {
    await write(a, 'seen <a href="mhs-sensitive:1">SECRET</a> today');
    await write(a, '<a href="mhs-sensitive:1">ONLY SECRET</a>');
    await share(a, true);
    await share(as, true);
    const { blocks } = await read(as);
    expect(blocks.map((b) => b.html)).toEqual(['seen  today']);
    expect(JSON.stringify(blocks)).not.toContain('SECRET');
    expect((await read(a)).blocks).toHaveLength(2);
  });

  it('⚕️ sends an anonymous entry with no name, no time and no user id', async () => {
    await write(a, 'quietly', { anonymous: true });
    await share(a, true);
    await share(as, true);
    const res = await inWorkstation(as.get(url()));
    expect(res.body.blocks).toEqual([
      {
        id: expect.any(String),
        mine: false,
        earlier: false,
        anonymous: true,
        authorName: null,
        writtenAt: null,
        html: 'quietly',
      },
    ]);
    expect(JSON.stringify(res.body)).not.toContain('Dr. Alpha');
    expect(JSON.stringify(res.body)).not.toContain(A.id);
    // The writer sees it as the others do, and knows it is theirs.
    expect((await read(a)).blocks[0]).toMatchObject({
      mine: true,
      anonymous: true,
      authorName: null,
      writtenAt: null,
    });
  });

  it('a repeated send is one entry; editing keeps its time and stays anonymous', async () => {
    const id = randomUUID();
    await write(a, 'draft', { id });
    const before = (await read(a)).blocks[0];
    expect((await write(a, 'draft', { id })).status).toBe(200);
    await write(a, 'corrected', { id, anonymous: true });
    const { blocks } = await read(a);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      html: 'corrected',
      anonymous: false,
      writtenAt: before.writtenAt,
    });
  });

  it('⚕️ nobody writes over another user’s entry', async () => {
    const id = randomUUID();
    await write(a, 'alpha only', { id });
    await share(a, true);
    await share(as, true);
    expect((await write(as, 'overwritten', { id })).status).toBe(404);
    expect(await words(a)).toEqual(['alpha only']);
  });

  it('keeps the note written before entries, and shows it in its place', async () => {
    expect(
      (await a.put(url()).send({ html: 'old note', patientInfo: info })).status,
    ).toBe(200);
    await write(a, 'newer');
    const { blocks } = await read(a);
    expect(blocks.map((b) => [b.earlier, b.html])).toEqual([
      [true, 'old note'],
      [false, 'newer'],
    ]);
    await share(a, true);
    await share(as, true);
    expect(await words(as)).toEqual(['old note', 'newer']);
  });

  it('is refused for a patient the caller cannot reach', async () => {
    expect((await stranger.get(url())).status).toBe(404);
    expect((await write(stranger, 'x')).status).toBe(404);
    expect(await t.prisma.patientNoteEntry.count()).toBe(0);
  });

  it('refuses an entry id that is not a UUID, and a request without a session', async () => {
    expect((await write(a, 'x', { id: 'dr-alpha' })).status).toBe(400);
    expect((await t.agent().get(url())).status).toBe(401);
  });
});
