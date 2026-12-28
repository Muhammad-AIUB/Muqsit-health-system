// ⚕️ Is this backup any good? Restores it into a throwaway Postgres and compares
// the rows of every table with the count taken when it was made.
//
//   node scripts/verify-backup.js ~/Muqsit-backups/<name>.dump.gpg
//
// Touches no other database. The container has no port and no network, keeps its
// data in memory only, and is removed at the end, also when the check fails.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { COUNT_ROWS, image, parseCounts } = require('./lib/pg-docker');

const KEY = process.env.BACKUP_KEY_FILE || path.join(os.homedir(), '.muqsit-backup-key');
const box = `muqsit-backup-check-${process.pid}`;
const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 1 << 26 });
const ended = (c) => new Promise((done, fail) => c.on('error', fail).on('close', done));

async function main() {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) throw new Error('Give the .dump.gpg file');
  const { major, rows: expected } = JSON.parse(fs.readFileSync(`${file}.rows.json`, 'utf8'));

  const up = docker('run', '-d', '--rm', '--name', box, '--network', 'none', '--tmpfs', '/var/lib/postgresql/data',
    '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', image(major));
  if (up.status !== 0) throw new Error(up.stderr);
  // Over TCP: the image's first, temporary server listens on the socket only.
  const until = Date.now() + 60_000;
  while (docker('exec', box, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres').status !== 0) {
    if (Date.now() > until) throw new Error('the throwaway Postgres did not start');
    await new Promise((r) => setTimeout(r, 500));
  }

  const gpg = spawn('gpg', ['--batch', '--quiet', '--pinentry-mode', 'loopback', '--passphrase-file', KEY, '-d', file],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  const restore = spawn('docker',
    ['exec', '-i', box, 'pg_restore', '-U', 'postgres', '-d', 'postgres', '--no-owner', '--no-privileges', '--exit-on-error'],
    { stdio: ['pipe', 'inherit', 'inherit'] });
  restore.stdin.on('error', () => undefined); // the exit codes tell
  gpg.stdout.pipe(restore.stdin);
  const [opened, restored] = await Promise.all([ended(gpg), ended(restore)]);
  if (opened !== 0 || restored !== 0) throw new Error(`NOT RESTORABLE (gpg ${opened}, pg_restore ${restored})`);

  const out = docker('exec', box, 'psql', '-U', 'postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', COUNT_ROWS);
  if (out.status !== 0) throw new Error(out.stderr);
  const found = parseCounts(out.stdout);
  const tables = [...new Set([...Object.keys(expected), ...Object.keys(found)])].sort();
  const differ = tables.filter((t) => expected[t] !== found[t]);
  for (const t of tables) if (expected[t] || found[t]) console.log(`${String(found[t] ?? 'MISSING').padStart(9)}  ${t}`);
  // The count is taken seconds before the copy: a doctor working then may add a row.
  for (const t of differ) console.log(`DIFFERS ${t}: ${expected[t]} when counted, ${found[t]} in the backup`);
  console.log(differ.length ? 'Restored, but look at the differences above.' : `OK: restored, all ${tables.length} tables match.`);
  if (differ.length) process.exitCode = 2;
}

main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => docker('rm', '-f', box));
