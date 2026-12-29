import {
  ConsoleLogger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PatientsService } from '../src/patients/patients.service';
import { createTestApp, TestApp } from './support/app';
import { loginAs, makeDoctor } from './support/fixtures';
import { resetDb } from './support/test-db';

// ⚕️ What the API writes in its log when a request fails, read from the real
// output: the fault and the route, and nothing of the patient.
describe('errors and health', () => {
  let t: TestApp;
  let browser: Awaited<ReturnType<typeof loginAs>>;
  let doctorId: string;
  let out: string;

  beforeAll(async () => {
    t = await createTestApp();
    t.app.useLogger(new ConsoleLogger());
    await resetDb(t.prisma);
    const doctor = await makeDoctor(t.prisma);
    doctorId = doctor.id;
    browser = await loginAs(t, doctor);
  });
  afterAll(() => t.close());

  beforeEach(() => {
    out = '';
    const keep = (s: unknown) => {
      out += String(s);
      return true;
    };
    jest.spyOn(process.stdout, 'write').mockImplementation(keep);
    jest.spyOn(process.stderr, 'write').mockImplementation(keep);
  });
  afterEach(() => jest.restoreAllMocks());

  const failWith = (e: unknown) =>
    jest.spyOn(t.app.get(PatientsService), 'list').mockRejectedValue(e);

  describe('a request that fails', () => {
    it("logs the route, the user and the fault, never the patient's data", async () => {
      // A real one: Prisma quotes the values it was given.
      const real = await t.prisma.patient
        .create({ data: { name: 'Rahima Khatun', nope: 1 } as never })
        .catch((e: Error) => e);
      expect((real as Error).message).toContain('Rahima Khatun');
      failWith(real);

      const res = await browser.get(
        '/api/patients?q=Rahima&mobile=01712345678',
      );
      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        statusCode: 500,
        message: 'Internal server error',
      });
      expect(out).toContain(`500 GET /api/patients user=${doctorId}`);
      expect(out).toContain('PrismaClientValidationError');
      expect(out).toMatch(/\n\s+at /);
      expect(out).not.toMatch(/Rahima|Khatun|01712/);
    });

    it('logs a 503 the code answered on purpose, and answers it unchanged', async () => {
      failWith(new ServiceUnavailableException({ code: 'X', message: 'Off' }));
      const res = await browser.get('/api/patients');
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ code: 'X', message: 'Off' });
      expect(out).toContain('503 GET /api/patients');
    });

    it('does not log a refusal', async () => {
      failWith(new NotFoundException('Rahima not found'));
      expect((await browser.get('/api/patients')).status).toBe(404);
      expect((await t.agent().get('/api/patients')).status).toBe(401);
      expect((await t.agent().get('/api/none')).status).toBe(404);
      expect(out).not.toContain('RequestFailed');
    });

    it('answers a body over the limit 413, and logs that it was refused', async () => {
      const res = await browser
        .post('/api/patients?name=Rahima')
        .send({ name: 'x'.repeat(9 * 1024 * 1024) });
      expect(res.status).toBe(413);
      expect(res.body).toEqual({
        statusCode: 413,
        message: 'request entity too large',
      });
      expect(out).toContain('413 POST /api/patients/…');
      expect(out).not.toContain('Rahima');
    });
  });

  describe('GET /api/health', () => {
    const health = () => t.agent().get('/api/health');

    it('answers without a session, and is never cached', async () => {
      const res = await health();
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok', database: 'ok' });
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('is 503 while the database is away, logged once, and recovers', async () => {
      const db = jest
        .spyOn(t.prisma, '$queryRaw')
        .mockRejectedValue(new Error('secret-host:5432') as never);
      for (let i = 0; i < 3; i++) {
        const res = await health();
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ status: 'error', database: 'unreachable' });
      }
      expect(out.match(/does not answer/g)).toHaveLength(1);
      expect(out).not.toContain('secret-host');
      db.mockRestore();
      expect((await health()).status).toBe(200);
      expect(out).toContain('the database answers again');
    });

    it('does not wait for a database that hangs, and asks it only once', async () => {
      let free!: () => void;
      const db = jest
        .spyOn(t.prisma, '$queryRaw')
        .mockReturnValue(new Promise<void>((r) => (free = r)) as never);
      const all = await Promise.all([health(), health(), health()]);
      expect(all.map((r) => r.status)).toEqual([503, 503, 503]);
      expect(db).toHaveBeenCalledTimes(1);
      db.mockRestore();
      free();
      expect((await health()).status).toBe(200);
    });
  });
});
