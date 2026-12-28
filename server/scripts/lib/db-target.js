// Which database is this? The one place that decides, for the scripts in the
// folder above. Pure functions only: nothing here connects to anything.
//
// ⚠️ The SSH tunnel makes the LIVE database look like `localhost:5432`, so "it
// is on localhost" proves nothing. A database counts as local only when host,
// port AND name are the ones the two compose files create. Everything else is
// treated as production.
//
// Tested in src/dev-db/db-target.spec.ts. Plain .js on purpose: node runs it
// without a build, and a .ts outside src/ is a build trap (server/CLAUDE.md).

const DEV_DB = {
  port: '5546', // not 5432 (the tunnel), not 5544 (the throwaway test database)
  name: 'muqsit_dev',
  container: 'muqsit-devdb',
  user: 'dev',
  marker: '__muqsit_dev_marker',
};
DEV_DB.url = `postgresql://dev:dev@127.0.0.1:${DEV_DB.port}/${DEV_DB.name}?schema=public`;

const TEST_PORT = '5544';

// Gitignored by the `.env.*.local` line of server/.gitignore. Holds the live
// database's two URLs and nothing else; no app loads it by itself.
const PRODUCTION_ENV_FILE = '.env.production-tunnel.local';

const OVERRIDE_VALUE = 'i-know-this-is-production';

function parseUrl(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function isLocalUrl(url) {
  const u = parseUrl(url);
  if (!u || !['127.0.0.1', 'localhost'].includes(u.hostname)) return false;
  if (u.searchParams.has('host')) return false; // would win over the host above
  const name = u.pathname.slice(1);
  if (u.port === DEV_DB.port) return name === DEV_DB.name;
  return u.port === TEST_PORT && name.endsWith('_test');
}

/** host:port/database — never the user or the password. */
function describe(url) {
  const u = parseUrl(url);
  return u ? `${u.hostname}:${u.port || '5432'}${u.pathname}` : '(not set, or not a URL)';
}

/** May the development API start? `shell` is process.env, `file` is server/.env. */
function checkDevStart(shell, file) {
  // pm2 sets pm_id in every process it runs. pm2 runs the live API on the VPS
  // and nothing on this PC, so a pm2 process is never stopped here, even if the
  // VPS were one day started with a development script.
  if (shell.pm_id !== undefined) return { ok: true, message: 'pm2 process: not checked.' };

  const value = (key) => (key in shell ? shell[key] : file[key]);
  const urls = [value('DATABASE_URL'), value('DIRECT_URL')];
  if (urls.every(isLocalUrl)) return { ok: true, message: `Local database: ${describe(urls[0])}` };

  const found = `DATABASE_URL = ${describe(urls[0])}\n  DIRECT_URL   = ${describe(urls[1])}`;
  if (shell.ALLOW_PRODUCTION_DB !== OVERRIDE_VALUE) {
    return {
      ok: false,
      message:
        `REFUSING TO START: this is not the local development database.\n  ${found}\n` +
        `localhost:5432 is the SSH tunnel to the LIVE database of real patients.\n` +
        `Put this in server/.env, for both variables:\n  ${DEV_DB.url}\n` +
        `then run \`npm run dev:db\` once. (docs/rules/db-and-prisma.md, "Two databases")`,
    };
  }
  if (value('ALLOW_LOCALHOST_UPLOAD_URLS') === 'true') {
    return {
      ok: false,
      message:
        `REFUSING TO START on a database that is not local while ALLOW_LOCALHOST_UPLOAD_URLS=true:\n  ${found}\n` +
        `images would be filed in real records at an address only this PC can open.`,
    };
  }
  return { ok: true, message: `*** NOT THE LOCAL DATABASE — everything you save is real. ***\n  ${found}` };
}

// Scripts whose work belongs on the live database. `backfill-image-thumbs.js`
// is not here: it needs the image files, so it runs on the VPS.
const PRODUCTION_SCRIPTS = [
  'scripts/backup-db.js',
  'scripts/encrypt-nids.js',
  'scripts/insert_missing_medicines.js',
  'scripts/rebuild-doctor-phrases.js',
  'scripts/rebuild-rx-habits.js',
  'scripts/repair-localhost-image-urls.js',
];

/** Reads the arguments of `npm run production -- …`. Throws on anything else. */
function planProduction(argv, file) {
  const flag = argv.find((a) => a.startsWith('--confirm='));
  const [kind, path, ...args] = argv.filter((a) => a !== flag);
  const target = (path ?? '').replace(/\\/g, '/');

  if (kind === 'sql') {
    if (!/^prisma\/manual-[\w-]+\.sql$/.test(target) || args.length) {
      throw new Error('Give one file, written prisma/manual-<name>.sql');
    }
  } else if (kind === 'script') {
    if (!PRODUCTION_SCRIPTS.includes(target)) {
      throw new Error(`Not a script for the live database. Known:\n  ${PRODUCTION_SCRIPTS.join('\n  ')}`);
    }
  } else {
    throw new Error(
      'Usage:\n  npm run production -- sql prisma/manual-<name>.sql\n' +
        '  npm run production -- script scripts/<name>.js [its options]',
    );
  }

  const urls = [file.DATABASE_URL, file.DIRECT_URL ?? file.DATABASE_URL];
  if (!urls.every(parseUrl)) throw new Error(`${PRODUCTION_ENV_FILE} has no usable DATABASE_URL`);
  if (urls.some(isLocalUrl)) throw new Error(`${PRODUCTION_ENV_FILE} names a local database`);

  const database = parseUrl(urls[0]).pathname.slice(1);
  return {
    kind,
    file: target,
    args,
    urls,
    target: describe(urls[0]),
    phrase: `${database}:${target.split('/').pop()}`,
    confirm: flag?.slice('--confirm='.length),
  };
}

const ADDS = /^(CREATE (TABLE|(UNIQUE )?INDEX|TYPE)|ALTER TABLE "\w+" ADD (COLUMN|CONSTRAINT)|ALTER TYPE "\w+" ADD VALUE)\b/;
const TAKES = /(^|,)\s*(DROP|ALTER|RENAME)\b/m;
const NOT_IN_SCHEMA = new RegExp(`^DROP TABLE "(medicines|${DEV_DB.marker})"$`);

/**
 * Splits the SQL `prisma migrate diff` writes into what only adds (applied) and
 * the rest (never applied, reported). This is why the dev database is not built
 * with `db push`: `medicines` is not in schema.prisma, so a second push wants
 * to drop it.
 */
function planSchema(sql) {
  const apply = [];
  const skipped = [];
  const statements = sql
    .replace(/^--.*$/gm, '')
    .split(/;\s*$/m)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const s of statements) {
    if (NOT_IN_SCHEMA.test(s)) continue;
    const adds = ADDS.test(s) && !(s.startsWith('ALTER TABLE') && TAKES.test(s.replace(/^ALTER TABLE "\w+"/, '')));
    (adds ? apply : skipped).push(s);
  }
  return { apply, skipped };
}

module.exports = {
  DEV_DB,
  OVERRIDE_VALUE,
  PRODUCTION_ENV_FILE,
  checkDevStart,
  describe,
  isLocalUrl,
  planProduction,
  planSchema,
};
