import { spawnSync } from 'child_process';
import { Prisma } from '@prisma/client';
import { describeError, framesOf, withoutNumbers } from './safe-error';

const PATIENT = 'Rahima Khatun 01712345678';
const prismaError = (code: string, meta: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError(`data: { name: "${PATIENT}" }`, {
    code,
    clientVersion: '5',
    meta,
  });

describe('what is logged of an error', () => {
  it('names the fault from Prisma: the code and the schema names', () => {
    expect(
      describeError(
        prismaError('P2022', { modelName: 'User', column: 'User.isolated' }),
      ),
    ).toBe(
      'PrismaClientKnownRequestError code=P2022 modelName=User column=User.isolated',
    );
    expect(
      describeError(prismaError('P2002', { target: ['doctorId', 'mobile'] })),
    ).toContain('target=doctorId,mobile');
  });

  it("keeps Postgres's own code, and nothing Postgres said", () => {
    const raw = prismaError('P2010', {
      code: '23505',
      message: `Key (name)=(${PATIENT}) already exists.`,
    });
    expect(describeError(raw)).toBe(
      'PrismaClientKnownRequestError code=P2010 sql=23505',
    );
    const unknown = new Prisma.PrismaClientUnknownRequestError(
      `PostgresError { code: "23514", message: "${PATIENT}" }`,
      { clientVersion: '5' },
    );
    expect(describeError(unknown)).toBe(
      'PrismaClientUnknownRequestError sql=23514',
    );
  });

  it('says why a fetch failed', () => {
    const e = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error(PATIENT), { code: 'ECONNREFUSED' }),
    });
    expect(describeError(e)).toBe('TypeError cause=ECONNREFUSED');
  });

  it('never repeats what was thrown, whatever it is', () => {
    const named = new Error('x');
    named.name = PATIENT;
    for (const e of [
      new Error(PATIENT),
      PATIENT,
      { message: PATIENT, code: PATIENT },
      named,
      null,
      undefined,
    ])
      expect(describeError(e)).not.toMatch(/Rahima|01712/);
  });

  it('keeps the lines of code and drops every line of the message', () => {
    const e = new Error(`first ${PATIENT}\n    at home ${PATIENT}\nlast`);
    const frames = framesOf(e)!;
    expect(frames).toContain('safe-error.spec.ts');
    expect(frames).not.toMatch(/Rahima|last/);
    e.message = 'changed since'; // the stack still holds the first one
    expect(framesOf(e)).toBe(frames);
    expect(framesOf(PATIENT)).toBeUndefined();
  });

  it('takes the numbers out of what a gateway says', () => {
    expect(withoutNumbers('Invalid: "8801712345678" (code 105)')).toBe(
      'Invalid: "…" (code 105)',
    );
    for (const n of ['01712-345678', '+880 1712 345678', '০১৭১২৩৪৫৬৭৮'])
      expect(withoutNumbers(`no ${n}.`)).toBe('no ….');
  });
});

describe('an error outside any request', () => {
  it.each([
    ['thrown', `setTimeout(() => { throw new Error('${PATIENT}') })`],
    ['a rejected promise', `Promise.reject(new Error('${PATIENT}'))`],
  ])(
    'ends the process, without its message: %s',
    (_name, fault) => {
      const run = spawnSync(
        process.execPath,
        [
          '-r',
          'ts-node/register/transpile-only',
          '-e',
          `require('./src/errors/process-errors').logFatalErrors(); ${fault}; setTimeout(() => {}, 20000)`,
        ],
        { cwd: process.cwd(), encoding: 'utf8' },
      );
      expect(run.status).toBe(1);
      const out = run.stdout + run.stderr;
      expect(out).toContain('the API stops: Error');
      expect(out).not.toMatch(/Rahima|01712/);
    },
    30_000,
  );
});
