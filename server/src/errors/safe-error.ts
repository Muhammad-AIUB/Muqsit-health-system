/**
 * ⚕️ What may be logged about an error: never its message. A Prisma message
 * quotes the values of the query that failed (a patient's name, NID, medicines),
 * a database's quotes the row, and a TypeError can quote the text it met.
 *
 * What is left says which fault it is and where: the class, the code, the table
 * or column (names from the schema), and the lines of our code it came through.
 */

// The schema's names in Prisma's `meta`. Its other keys can hold values.
const SCHEMA_KEYS = [
  'modelName',
  'table',
  'column',
  'target',
  'field_name',
  'constraint',
];
const SCHEMA_NAME = /^[\w.,() -]{1,120}$/;
const CODE = /^[A-Z0-9_]{2,60}$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null;

/** One line: `PrismaClientKnownRequestError code=P2022 column=User.isolated`. */
export function describeError(e: unknown): string {
  if (!isObject(e)) return `a thrown ${e === null ? 'null' : typeof e}`;
  const name = String(e.name);
  const parts = [/^\w{1,60}$/.test(name) ? name : 'Error'];

  const code = e.code ?? e.errorCode;
  if (typeof code === 'string' && CODE.test(code)) parts.push(`code=${code}`);

  if (isObject(e.meta)) {
    const sql = e.meta.code; // what Postgres said of a raw query
    if (typeof sql === 'string' && CODE.test(sql)) parts.push(`sql=${sql}`);
    for (const key of SCHEMA_KEYS) {
      const value = e.meta[key];
      const text = Array.isArray(value) ? value.join(',') : value;
      if (typeof text === 'string' && SCHEMA_NAME.test(text))
        parts.push(`${key}=${text}`);
    }
  } else if (name === 'PrismaClientUnknownRequestError') {
    // Prisma has no field for it: a deadlock, a broken check constraint.
    const sql = /PostgresError \{ code: "([0-9A-Z]{5})"/.exec(
      String(e.message),
    );
    if (sql) parts.push(`sql=${sql[1]}`);
  }

  // `fetch failed` says nothing; its cause says ECONNREFUSED.
  if (isObject(e.cause) && e.cause !== e) {
    const cause = e.cause.code;
    if (typeof cause === 'string' && CODE.test(cause))
      parts.push(`cause=${cause}`);
  }
  return parts.join(' ');
}

const FRAME = /^\s+at .*(:\d+:\d+\)?|\(<anonymous>\)|\(native\))$/;

/**
 * The stack without the message it begins with. Read from its end, because a
 * message can have several lines, and may not be the one the error has now.
 */
export function framesOf(e: unknown): string | undefined {
  if (!isObject(e) || typeof e.stack !== 'string') return undefined;
  const lines = e.stack.split('\n');
  let from = lines.length;
  while (from > 0 && FRAME.test(lines[from - 1])) from--;
  return lines.slice(from).join('\n') || undefined;
}

/** A gateway's own words, without a phone number or a code they may repeat. */
export function withoutNumbers(text: string): string {
  return text.replace(/\+?[\d০-৯](?:[\s-]?[\d০-৯]){3,}/g, '…');
}
