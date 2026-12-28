import { JwtService } from '@nestjs/jwt';
import { existsSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createTestApp, TestApp } from './support/app';
import { makeDoctor, TEST_PASSWORD } from './support/fixtures';
import { resetDb } from './support/test-db';

// POST /api/uploads/image through the real HTTP pipeline (2026-10-16).
//
// Every clinical image reaches the record through this route — report photos,
// the ward's paper order sheets, the picture of each printed prescription —
// and it is PUBLIC (the registration flow uploads before an account exists).
// Until this spec nothing ran a real multipart request through it: the unit
// spec calls the service with a ready-made file. It holds the parser in front
// of it — multer, lifted to 2.4 under Nest 10 by package.json's `overrides`
// for its denial-of-service fixes — to three things: a real upload still
// works; a malformed request is refused as the CALLER's mistake (4xx, never
// 500) and writes nothing; and a text field, however its name is built, is
// refused before it is parsed (`limits.fields: 0`, upload.controller.ts).
//
// Files the API writes land in server/uploads/ (the test API may mint
// localhost URLs, test/support/env.ts); each one written here is removed.

const uploads = join(process.cwd(), 'uploads');
const listing = (): string[] =>
  existsSync(uploads) ? readdirSync(uploads) : [];

// The PNG signature is what the service's own format check reads
// (upload.service.ts#sniff); the bytes after it do not matter to it.
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64),
]);

describe('POST /api/uploads/image', () => {
  let t: TestApp;
  let before: Set<string>;
  const written: string[] = [];
  const nothingWritten = () =>
    expect(
      listing().filter((f) => !before.has(f) && !written.includes(f)),
    ).toEqual([]);

  beforeAll(async () => {
    t = await createTestApp();
    before = new Set(listing());
  });

  afterAll(async () => {
    for (const name of written) rmSync(join(uploads, name), { force: true });
    await t.close();
  });

  const post = () => t.agent().post('/api/uploads/image');

  it('stores an image sent as `file` and answers its URL', async () => {
    const res = await post().attach('file', png, 'report.png');
    expect(res.status).toBe(201);
    expect(res.body.url).toMatch(
      /^http:\/\/localhost:4100\/uploads\/[0-9a-f-]{36}\.png$/,
    );
    const name = String(res.body.url).split('/').pop() as string;
    written.push(name);
    expect(existsSync(join(uploads, name))).toBe(true);
  });

  it('a file over 8 MB is 413 and nothing is written', async () => {
    const big = Buffer.concat([png, Buffer.alloc(8 * 1024 * 1024)]);
    const res = await post().attach('file', big, 'scan.png');
    expect(res.status).toBe(413);
    nothingWritten();
  });

  it('no file at all is 400', async () => {
    const res = await post();
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('No file uploaded');
  });

  it('a file that is not an image is 400 and nothing is written', async () => {
    const res = await post().attach(
      'file',
      Buffer.from('not an image'),
      'note.txt',
    );
    expect(res.status).toBe(400);
    nothingWritten();
  });

  it('a file under another field name is 400, not 500, and nothing is written', async () => {
    const res = await post().attach('photo', png, 'report.png');
    expect(res.status).toBe(400);
    nothingWritten();
  });

  it('a text field is 400 and nothing is written — the route takes the file and nothing else', async () => {
    const res = await post()
      .field('note', 'hello')
      .attach('file', png, 'report.png');
    expect(res.status).toBe(400);
    nothingWritten();
  });

  it('a text field named to exhaust the parser is refused before it is parsed', async () => {
    const res = await post()
      .field('a' + '[x]'.repeat(5000) + '[999999999]', '1')
      .attach('file', png, 'report.png');
    expect(res.status).toBe(400);
    nothingWritten();
  });
});

// ⚕️ Opening a stored file (2026-12-29): only for a signed-in browser. Until then
// anyone holding the address of a patient's photo, report or scan could open it.
describe('GET /uploads/<file>', () => {
  let t: TestApp;
  const name = `signin-${process.pid}.png`;
  const url = `/uploads/${name}`;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDb(t.prisma);
    writeFileSync(join(uploads, name), png);
  });
  afterAll(async () => {
    rmSync(join(uploads, name), { force: true });
    await t.close();
  });

  const session = async () => {
    const doctor = await makeDoctor(t.prisma);
    const res = await t
      .agent()
      .post('/api/auth/login')
      .send({ identifier: doctor.email, password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    return { doctor, ...jar(res) };
  };
  const jar = (res: { headers: Record<string, unknown> }) => {
    const set = res.headers['set-cookie'] as string[];
    const pair = (n: string) =>
      (set.find((c) => c.startsWith(`${n}=`)) as string).split(';')[0];
    return {
      set,
      at: pair('mhs_at'),
      rt: pair('mhs_rt'),
      files: pair('mhs_files'),
    };
  };
  const open = (cookie?: string, path = url) => {
    const r = t.agent().get(path);
    return cookie ? r.set('Cookie', cookie) : r;
  };

  it('is refused without a session, and the refusal is not kept', async () => {
    const res = await open();
    expect(res.status).toBe(401);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.message).toBe('Please sign in');
    expect((await t.agent().head(url)).status).toBe(401);
  });

  it.each([
    ['a doubled slash', `/uploads//${name}`],
    ['an encoded letter', `/uploads/%73${name.slice(1)}`],
    ['an encoded dot', `/uploads/${name.replace('.', '%2e')}`],
    ['a dot folder', `/uploads/./${name}`],
    ['an encoded dot folder', `/uploads/%2e/${name}`],
    ['capitals in the folder', `/UPLOADS/${name}`],
    ['a doubled slash first', `//uploads/${name}`],
    ['a query', `${url}?v=1`],
  ])('is refused without a session by %s', async (_l, path) => {
    // By hand: supertest tidies a path before sending it.
    const { request } = await import('http');
    const { port } = t.app.getHttpServer().address() as { port: number };
    const status = await new Promise((done, fail) =>
      request({ port, path, host: '127.0.0.1' }, (r) => {
        r.resume();
        done(r.statusCode);
      })
        .on('error', fail)
        .end(),
    );
    expect([401, 404]).toContain(status);
  });

  it('a name that is not on the disk is 404, with or without a session', async () => {
    const { files } = await session();
    expect((await open(undefined, '/uploads/none.png')).status).toBe(404);
    expect((await open(files, '/uploads/none.png')).status).toBe(404);
  });

  it('opens with the files cookie alone, kept by that browser for a year', async () => {
    const { files, set } = await session();
    const cookie = set.find((c) => c.startsWith('mhs_files=')) as string;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/uploads;/);
    const res = await open(files);
    expect(res.status).toBe(200);
    expect(Buffer.compare(res.body, png)).toBe(0);
    expect(res.headers['cache-control']).toBe(
      'private, max-age=31536000, immutable',
    );
  });

  it('opens with the access cookie alone — a session from before the files cookie', async () => {
    expect((await open((await session()).at)).status).toBe(200);
  });

  it('the files cookie is no access token, and no other token is a files cookie', async () => {
    const { files, at } = await session();
    const asAccess = files.replace('mhs_files', 'mhs_at');
    const me = await t.agent().get('/api/auth/me').set('Cookie', asAccess);
    expect(me.status).toBe(401);
    expect((await open(asAccess)).status).toBe(401);
    expect((await open(at.replace('mhs_at', 'mhs_files'))).status).toBe(401);
    expect((await open(`${files}x`)).status).toBe(401);
    const forged = new JwtService().sign(
      { family: 'x' },
      { secret: 'dev-secret' },
    );
    expect((await open(`mhs_files=${forged}`)).status).toBe(401);
  });

  it('still opens after the session is refreshed, with the old and the new cookie', async () => {
    const { rt, files } = await session();
    const next = await t.agent().post('/api/auth/refresh').set('Cookie', rt);
    expect(next.status).toBe(200);
    expect((await open(files)).status).toBe(200);
    expect((await open(jar(next).files)).status).toBe(200);
  });

  it('a logout takes the cookie away and ends the session behind it', async () => {
    const { rt, files, doctor } = await session();
    const out = await t.agent().post('/api/auth/logout').set('Cookie', rt);
    expect(out.status).toBe(204);
    expect(jar(out).files).toBe('mhs_files=');
    // A copy of it dies with the session (one just rotated is allowed a minute).
    await t.prisma.refreshToken.updateMany({
      where: { userId: doctor.id },
      data: { revokedAt: new Date(Date.now() - 61_000) },
    });
    expect((await open(files)).status).toBe(401);
  });

  it.each([
    ['suspended', { approvalStatus: 'suspended' }],
    ['rejected', { approvalStatus: 'rejected' }],
    ['removed', { deletedAt: new Date() }],
  ])('a %s account opens nothing', async (_l, data) => {
    const { doctor, files, at } = await session();
    await t.prisma.user.update({ where: { id: doctor.id }, data });
    expect((await open(`${files}; ${at}`)).status).toBe(401);
  });

  it('an expired session opens nothing', async () => {
    const { doctor, files } = await session();
    await t.prisma.refreshToken.updateMany({
      where: { userId: doctor.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await open(files)).status).toBe(401);
  });

  it('the app may read the bytes with its cookies: the CORS headers are there, on a refusal too', async () => {
    const { files } = await session();
    for (const r of [open(files), open()]) {
      const res = await r.set('Origin', 'http://localhost:3100');
      expect(res.headers['access-control-allow-origin']).toBe(
        'http://localhost:3100',
      );
      expect(res.headers['access-control-allow-credentials']).toBe('true');
    }
  });

  it('a page of forty images asks about the session once', async () => {
    const { files } = await session();
    const ask = jest.spyOn(t.prisma.refreshToken, 'findFirst');
    const all = await Promise.all(
      Array.from({ length: 40 }, () => open(files)),
    );
    expect(all.every((r) => r.status === 200)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    ask.mockRestore();
  });
});
