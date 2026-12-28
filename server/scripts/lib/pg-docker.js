// Postgres' own tools (pg_dump, psql) run from the official image, so none has to
// be installed on this PC.
//
// ⚠️ Always the SAME major as the server, not "the newest": 17's pg_dump reading
// a 16.16 server wrote out the server's private `pg_attver` column option, and
// the backup could not be restored (28/12/2026, found by verify-backup.js).
const image = (major) => `postgres:${major}`;

// Every query of a backup runs read-only: the server itself refuses a write.
const READ_ONLY = '-c default_transaction_read_only=on';

/** docker arguments and environment for a client of `url`. The password goes in
 *  the environment, never in an argument, where other programs can read it. */
function client(url, command, major) {
  const u = new URL(url);
  const vars = {
    PGHOST: ['localhost', '127.0.0.1'].includes(u.hostname) ? 'host.docker.internal' : u.hostname,
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: u.pathname.slice(1),
    PGOPTIONS: READ_ONLY,
    PGCONNECT_TIMEOUT: '15',
  };
  const names = Object.keys(vars).flatMap((k) => ['-e', k]);
  return { args: ['run', '--rm', '-i', ...names, image(major), ...command], env: { ...process.env, ...vars } };
}

// One line per table: name and exact number of rows. Names and numbers only.
const COUNT_ROWS = `SELECT table_name || E'\\t' || (xpath('/row/n/text()',
  query_to_xml(format('SELECT count(*) AS n FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
  FROM information_schema.tables
  WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`;

const parseCounts = (out) =>
  Object.fromEntries(
    out.trim().split('\n').filter(Boolean).map((l) => [l.split('\t')[0], Number(l.split('\t')[1])]),
  );

module.exports = { COUNT_ROWS, image, client, parseCounts };
