// The local development database: starts its container, brings the tables up to
// schema.prisma, and makes the accounts to sign in with. Made-up data only.
//
//   npm run dev:db        (from server/; safe to run again, it never deletes)
//
// It does not read server/.env: the address is fixed in lib/db-target.js, so it
// cannot be pointed at another database.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { DEV_DB, planSchema } = require('./lib/db-target');

// The sign-in accounts of the LOCAL database (it listens on this PC only).
const PASSWORD = 'Dev-Passw0rd!';
const ACCOUNTS = [
  { email: 'doctor@muqsit.local', name: 'Dev Doctor', role: 'professional', profession: 'doctor', mobile: '01700000001', accountTier: 'primary' },
  { email: 'admin@muqsit.local', name: 'Dev Admin', role: 'admin' },
];

const serverDir = path.join(__dirname, '..');
const composeFile = path.join(serverDir, '..', 'docker-compose.dev.yml');
const env = { ...process.env, DATABASE_URL: DEV_DB.url, DIRECT_URL: DEV_DB.url };

// All or nothing: a statement that fails leaves the database as it was.
const psql = (sql) =>
  execFileSync(
    'docker',
    ['exec', '-i', DEV_DB.container, 'psql', '-v', 'ON_ERROR_STOP=1', '-q', '-1', '-U', DEV_DB.user, '-d', DEV_DB.name, '-f', '-'],
    { input: sql, stdio: ['pipe', 'inherit', 'inherit'] },
  );

async function main() {
  execFileSync('docker', ['compose', '-f', composeFile, 'up', '-d', '--wait'], { stdio: 'inherit' });

  // The role that owns the live tables: every manual-*.sql hands its table to it.
  psql(`SET client_min_messages = warning;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'exhort_user') THEN CREATE ROLE exhort_user; END IF;
    END $$;
    CREATE TABLE IF NOT EXISTS "${DEV_DB.marker}" (created_at timestamptz NOT NULL DEFAULT now());`);

  process.env.DATABASE_URL = DEV_DB.url;
  process.env.DIRECT_URL = DEV_DB.url;
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: DEV_DB.url } } });
  try {
    // The marker was written through docker; seeing it here proves the port
    // leads to that same container.
    const [row] = await prisma.$queryRawUnsafe(
      `SELECT current_database() AS db, to_regclass('public."${DEV_DB.marker}"')::text AS marker`,
    );
    if (row.db !== DEV_DB.name || !row.marker) {
      throw new Error(`port ${DEV_DB.port} does not lead to the container ${DEV_DB.container}`);
    }

    // Read-only: `migrate diff` prints the difference and changes nothing.
    const diff = execFileSync(
      process.execPath,
      [
        path.join(serverDir, 'node_modules', 'prisma', 'build', 'index.js'),
        'migrate', 'diff', '--script',
        '--from-url', DEV_DB.url,
        '--to-schema-datamodel', path.join(serverDir, 'prisma', 'schema.prisma'),
      ],
      { cwd: serverDir, env, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 },
    ).toString();
    const { apply, skipped } = planSchema(diff);
    if (apply.length) psql(`${apply.join(';\n')};\n`);
    console.log(`schema: ${apply.length} change(s) applied`);
    if (skipped.length) {
      console.warn(
        `\nNOT applied, because these remove or change something. An index that only a\n` +
          `manual-*.sql makes is normal here; anything else needs its manual-*.sql run locally:\n\n` +
          `${skipped.join(';\n')};\n`,
      );
    }

    // Six made-up search rows, not a drug reference.
    psql(fs.readFileSync(path.join(serverDir, 'test', 'support', 'medicines.sql'), 'utf8'));

    const passwordHash = await require('bcryptjs').hash(PASSWORD, 10);
    for (const a of ACCOUNTS) {
      await prisma.user.upsert({
        where: { email: a.email },
        update: {}, // what you changed on the account stays
        create: { ...a, passwordHash, emailVerified: true, approvalStatus: 'approved' },
      });
    }
  } finally {
    await prisma.$disconnect();
  }
  console.log(
    `\nLocal database ready: 127.0.0.1:${DEV_DB.port}/${DEV_DB.name}\n` +
      `Sign in as ${ACCOUNTS.map((a) => a.email).join(' or ')}; the password is PASSWORD in server/scripts/dev-db.js`,
  );
}

main().catch((e) => {
  console.error(`\ndev:db failed: ${e.message}`);
  process.exit(1);
});
