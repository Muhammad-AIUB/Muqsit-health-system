// The rules that keep this PC's development away from the live database
// (docs/rules/db-and-prisma.md, "Two databases"). The code is in
// server/scripts/lib/db-target.js: plain JS, because the scripts run it with
// node alone, and outside src/, because the production API never loads it.
import * as t from '../../scripts/lib/db-target.js';

const DEV = 'postgresql://dev:dev@127.0.0.1:5546/muqsit_dev?schema=public';
const TEST =
  'postgresql://test:test@127.0.0.1:5544/muqsit_int_test?schema=public';
const TUNNEL = 'postgresql://someone:s3cr%40t@localhost:5432/live_db';
const env = (url: string, extra: Record<string, string> = {}) => ({
  DATABASE_URL: url,
  DIRECT_URL: url,
  ...extra,
});

describe('isLocalUrl', () => {
  it('knows the local dev database and the throwaway test databases', () => {
    expect(t.isLocalUrl(DEV)).toBe(true);
    expect(t.isLocalUrl(DEV.replace('127.0.0.1', 'localhost'))).toBe(true);
    expect(t.isLocalUrl(TEST)).toBe(true);
  });

  it.each([
    ['the tunnel', TUNNEL],
    [
      'the tunnel under a local-looking name',
      'postgresql://dev:dev@127.0.0.1:5432/muqsit_dev',
    ],
    ['no port, which means 5432', 'postgresql://dev:dev@127.0.0.1/muqsit_dev'],
    [
      'another host on the dev port',
      'postgresql://dev:dev@10.0.0.9:5546/muqsit_dev',
    ],
    [
      'another database on the dev port',
      'postgresql://dev:dev@127.0.0.1:5546/live_db',
    ],
    [
      'a non-test database on the test port',
      'postgresql://test:test@127.0.0.1:5544/live_db',
    ],
    ['a host hidden in the query', `${DEV}&host=10.0.0.9`],
    ['nothing', undefined],
    ['an empty value', ''],
    ['not a URL', 'live_db'],
  ])('refuses %s', (_name, url) => {
    expect(t.isLocalUrl(url)).toBe(false);
  });
});

describe('checkDevStart', () => {
  it('lets the API start on the local database', () => {
    expect(t.checkDevStart({}, env(DEV)).ok).toBe(true);
  });

  it('refuses the tunnel, whichever of the two URLs holds it', () => {
    expect(t.checkDevStart({}, env(TUNNEL)).ok).toBe(false);
    expect(
      t.checkDevStart({}, { DATABASE_URL: DEV, DIRECT_URL: TUNNEL }).ok,
    ).toBe(false);
    expect(
      t.checkDevStart({}, { DATABASE_URL: TUNNEL, DIRECT_URL: DEV }).ok,
    ).toBe(false);
  });

  it('refuses when a URL is missing', () => {
    expect(t.checkDevStart({}, {}).ok).toBe(false);
    expect(t.checkDevStart({}, { DATABASE_URL: DEV }).ok).toBe(false);
  });

  it('reads a variable of the shell before the one in .env, as Nest and Prisma do', () => {
    expect(t.checkDevStart({ DATABASE_URL: TUNNEL }, env(DEV)).ok).toBe(false);
    expect(t.checkDevStart({ DATABASE_URL: '' }, env(DEV)).ok).toBe(false);
    expect(t.checkDevStart(env(DEV), env(TUNNEL)).ok).toBe(true);
  });

  it('takes the override from the shell only, and only the exact word', () => {
    const word = t.OVERRIDE_VALUE;
    expect(t.checkDevStart({ ALLOW_PRODUCTION_DB: word }, env(TUNNEL)).ok).toBe(
      true,
    );
    expect(
      t.checkDevStart({ ALLOW_PRODUCTION_DB: 'true' }, env(TUNNEL)).ok,
    ).toBe(false);
    expect(
      t.checkDevStart({}, env(TUNNEL, { ALLOW_PRODUCTION_DB: word })).ok,
    ).toBe(false);
  });

  it('refuses the override while localhost upload URLs are allowed', () => {
    // Images would be filed in real records at an address only this PC opens.
    const shell = { ALLOW_PRODUCTION_DB: t.OVERRIDE_VALUE };
    const flag = { ALLOW_LOCALHOST_UPLOAD_URLS: 'true' };
    expect(t.checkDevStart(shell, env(TUNNEL, flag)).ok).toBe(false);
    expect(t.checkDevStart({ ...shell, ...flag }, env(TUNNEL)).ok).toBe(false);
  });

  it('never stops a process that pm2 runs: that is the server, not this PC', () => {
    expect(t.checkDevStart({ pm_id: '0' }, env(TUNNEL)).ok).toBe(true);
    expect(t.checkDevStart({ pm_id: '0' }, {}).ok).toBe(true);
  });

  it('never shows the user or the password', () => {
    for (const shell of [{}, { ALLOW_PRODUCTION_DB: t.OVERRIDE_VALUE }]) {
      const { message } = t.checkDevStart(shell, env(TUNNEL));
      expect(message).toContain('localhost:5432/live_db');
      expect(message).not.toMatch(/someone|s3cr/);
    }
  });
});

describe('planProduction', () => {
  const plan = (argv: string[], url = TUNNEL) =>
    t.planProduction(argv, env(url));

  it('plans a manual SQL file and asks for the database and the file by name', () => {
    const p = plan(['sql', 'prisma/manual-free-access.sql']);
    expect(p).toMatchObject({
      kind: 'sql',
      file: 'prisma/manual-free-access.sql',
      args: [],
    });
    expect(p.phrase).toBe('live_db:manual-free-access.sql');
    expect(p.confirm).toBeUndefined();
    expect(p.target).toBe('localhost:5432/live_db');
  });

  it('takes the confirmation as a flag, and does not hand it to the script', () => {
    const p = plan([
      'script',
      'scripts/rebuild-rx-habits.js',
      '--dry-run',
      '--confirm=x',
    ]);
    expect(p).toMatchObject({
      kind: 'script',
      args: ['--dry-run'],
      confirm: 'x',
    });
  });

  it('accepts a Windows path', () => {
    expect(plan(['sql', 'prisma\\manual-free-access.sql']).file).toBe(
      'prisma/manual-free-access.sql',
    );
  });

  it.each([
    [['sql', 'prisma/schema.prisma']],
    [['sql', 'prisma/../../manual-x.sql']],
    [['sql', 'test/support/medicines.sql']],
    [['sql']],
    [['sql', 'prisma/manual-free-access.sql', 'prisma/manual-ipd-teams.sql']],
    [['script', 'scripts/dev-db.js']],
    [['script', 'prisma/seed.ts']],
    [['push']],
    [[]],
  ])('refuses %j', (argv) => {
    expect(() => plan(argv)).toThrow();
  });

  it('refuses a production file that names a local database, or nothing', () => {
    expect(() => plan(['sql', 'prisma/manual-free-access.sql'], DEV)).toThrow(
      /local/,
    );
    expect(() =>
      t.planProduction(['sql', 'prisma/manual-free-access.sql'], {}),
    ).toThrow();
  });
});

describe('planSchema', () => {
  const sql = (...s: string[]) => s.map((x) => `-- Step\n${x};\n`).join('\n');

  it('applies what only adds', () => {
    const add = [
      'CREATE TABLE "A" (\n    "id" TEXT NOT NULL,\n\n    CONSTRAINT "A_pkey" PRIMARY KEY ("id")\n)',
      'CREATE UNIQUE INDEX "A_x_key" ON "A"("x")',
      'ALTER TABLE "A" ADD COLUMN     "y" TEXT,\nADD COLUMN     "z" INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE "A" ADD CONSTRAINT "A_b_fkey" FOREIGN KEY ("b") REFERENCES "B"("id") ON DELETE CASCADE ON UPDATE CASCADE',
    ];
    const p = t.planSchema(sql(...add));
    expect(p.apply).toHaveLength(4);
    expect(p.skipped).toEqual([]);
  });

  it('never drops or changes anything, and says what it left', () => {
    const drop = [
      'DROP TABLE "Old"',
      'DROP INDEX "Old_key"',
      'ALTER TABLE "A" DROP COLUMN "y"',
      'ALTER TABLE "A" DROP COLUMN "y",\nADD COLUMN     "z" TEXT',
      'ALTER TABLE "A" ALTER COLUMN "y" SET DATA TYPE INTEGER',
      'ALTER TABLE "A" DROP CONSTRAINT "A_b_fkey"',
    ];
    const p = t.planSchema(sql(...drop));
    expect(p.apply).toEqual([]);
    expect(p.skipped).toHaveLength(6);
  });

  it('leaves the raw medicines table and the marker without a word', () => {
    const p = t.planSchema(
      sql('DROP TABLE "medicines"', 'DROP TABLE "__muqsit_dev_marker"'),
    );
    expect(p).toEqual({ apply: [], skipped: [] });
  });

  it('has nothing to do for an empty migration', () => {
    expect(t.planSchema('-- This is an empty migration.\n')).toEqual({
      apply: [],
      skipped: [],
    });
  });
});
