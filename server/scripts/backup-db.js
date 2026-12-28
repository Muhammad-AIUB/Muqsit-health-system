// ⚕️ One full, encrypted copy of the database DATABASE_URL names. READS ONLY.
//
//   live:   npm run production -- script scripts/backup-db.js     (tunnel up)
//   check:  node scripts/verify-backup.js <file>.dump.gpg         (always)
//
// The copy holds every patient's record, so it is never written unencrypted: the
// dump goes from pg_dump straight into gpg. It goes to /backups, which git
// ignores: the repository is PUBLIC. The key is a file of its own, never in /backups (made on the first run). Without
// the key a backup cannot be opened by anyone: keep a copy of it elsewhere.
//
// NOT in it: the images and files under /uploads, which are on the VPS's
// disk: scripts/backup-uploads.sh.
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pipeline } = require('stream/promises');
const { COUNT_ROWS, client, parseCounts } = require('./lib/pg-docker');

const DIR = process.env.BACKUP_DIR || path.join(__dirname, '..', '..', 'backups');
const KEY = process.env.BACKUP_KEY_FILE || path.join(os.homedir(), '.muqsit-backup-key');

const ended = (child) =>
  new Promise((done, fail) => {
    child.on('error', fail);
    child.on('close', done);
  });

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  // 1 = inside a checkout and NOT ignored: one `git add -A` from being published.
  if (spawnSync('git', ['-C', DIR, 'check-ignore', '-q', path.join(DIR, 'x.gpg')]).status === 1)
    throw new Error(`git does not ignore ${DIR}: no backup is written there`);
  if (!fs.existsSync(KEY)) {
    fs.writeFileSync(KEY, crypto.randomBytes(32).toString('base64url') + '\n', { mode: 0o600, flag: 'wx' });
    console.log(`New key: ${KEY}`);
  }

  // Any psql can ask the version; the dump then uses the server's own major.
  const ask = (sql, major) => {
    const q = client(url, ['psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', sql], major);
    const r = spawnSync('docker', q.args, { env: q.env, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`could not read the database:\n${r.stderr}`);
    return r.stdout;
  };
  const major = Math.floor(Number(ask('SHOW server_version_num', 16)) / 10_000);
  const rows = parseCounts(ask(COUNT_ROWS, major));

  const name = `${new URL(url).pathname.slice(1)}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}Z`;
  const file = path.join(DIR, `${name}.dump.gpg`);
  const partial = `${file}.partial`;
  const d = client(url, ['pg_dump', '-Fc', '--lock-wait-timeout=10s'], major);
  const dump = spawn('docker', d.args, { env: d.env, stdio: ['ignore', 'pipe', 'inherit'] });
  const gpg = spawn(
    'gpg',
    ['--batch', '--yes', '--pinentry-mode', 'loopback', '--passphrase-file', KEY,
      '--symmetric', '--cipher-algo', 'AES256', '--compress-algo', 'none', '-o', partial],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  );
  const codes = Promise.all([ended(dump), ended(gpg)]);
  await pipeline(dump.stdout, gpg.stdin).catch(() => undefined); // the exit codes tell
  const [dumped, sealed] = await codes;
  // A dump cut short still encrypts well: only a whole one gets the real name.
  if (dumped !== 0 || sealed !== 0) {
    fs.rmSync(partial, { force: true });
    throw new Error(`no backup was made (pg_dump ${dumped}, gpg ${sealed})`);
  }
  fs.chmodSync(partial, 0o600);
  fs.renameSync(partial, file);
  fs.writeFileSync(`${file}.rows.json`, JSON.stringify({ major, rows }, null, 2), { mode: 0o600 });
  console.log(`${file}\n${(fs.statSync(file).size / 1e6).toFixed(1)} MB, ${Object.keys(rows).length} tables, PostgreSQL ${major}`);
  console.log(`Not proven yet: node scripts/verify-backup.js "${file}"`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
