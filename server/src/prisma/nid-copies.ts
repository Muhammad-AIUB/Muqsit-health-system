import { Logger } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  nidFingerprint,
  nidKeys,
  NidKeys,
  openNid,
  sealNid,
} from './nid-crypto';

/**
 * ⚕️ An encrypted copy of every NID, beside the NID itself (2026-12-29):
 * `Patient.nid` → `nidEnc` + `nidHash`, `User.nidNo` → `nidNoEnc`, and in a
 * family tree each entry's `nid` → that entry's `nidEnc`.
 *
 * It sits in the Prisma client, not in the services, because a write that forgot
 * the copy would leave an OLD number in it, and a read that forgot it would show
 * none once the plain column is emptied. Every Patient or User row passes here,
 * also inside an `include` or a transaction. Two things do NOT: `$queryRaw`
 * (`openFamily` it by hand) and a write nested in another model's.
 *
 * While the plain column is kept it wins on a read: every release writes it, so
 * it is never behind the copy. The copy is read when the plain one is null. No
 * key, or a wrong one: the app works on the plain column as it always did.
 */
const log = new Logger('NidCopies');

type Row = Record<string, unknown>;

let read: { raw: string | undefined; keys: NidKeys | null } | undefined;

/** Read at first use: ConfigModule puts server/.env into process.env. */
function keys(): NidKeys | null {
  const raw = process.env.NID_KEY;
  if (read && read.raw === raw) return read.keys;
  read = { raw, keys: null };
  try {
    read.keys = nidKeys(raw);
    if (!read.keys) log.warn('NID_KEY is not set: no encrypted copy is kept');
  } catch (e) {
    log.error(`${(e as Error).message}: no encrypted copy is kept`);
  }
  return read.keys;
}

const warned = new Set<string>();
function warnOnce(sealed: string, message: string) {
  if (warned.has(sealed) || warned.size > 1000) return;
  warned.add(sealed);
  log.error(message); // never the number, nor the copy
}

const asText = (v: unknown): string | null =>
  typeof v === 'string' && v !== '' ? v : null;

function readNid(plain: string | null, sealed: unknown): string | null {
  const copy = asText(sealed);
  const k = copy && keys();
  if (!k) return plain;
  const opened = openNid(k, copy);
  if (opened === null) warnOnce(copy, 'an encrypted NID cannot be opened');
  if (plain === null) return opened;
  if (opened !== null && opened !== plain)
    warnOnce(copy, 'an encrypted NID differs from the plain one beside it');
  return plain;
}

const isRow = (v: unknown): v is Row =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A stored family tree as the app knows it: `nid` filled in, no `nidEnc`. */
export function openFamily<T>(tree: T): T {
  if (!Array.isArray(tree)) return tree;
  return tree.map((m: unknown) => {
    if (!isRow(m) || !('nidEnc' in m)) return m;
    const { nidEnc, ...rest } = m;
    const nid = readNid(asText(rest.nid), nidEnc);
    return nid === null ? rest : { ...rest, nid };
  }) as T;
}

function sealFamily(tree: unknown): unknown {
  if (!Array.isArray(tree)) return tree;
  const k = keys();
  return tree.map((m: unknown) => {
    if (!isRow(m)) return m;
    // What a client sent under this name is not ours; it is made here or absent.
    const { nidEnc: _sent, ...rest } = m;
    const nid = asText(rest.nid);
    return k && nid ? { ...rest, nidEnc: sealNid(k, nid) } : rest;
  });
}

const copyOf = (nid: string | null) => {
  const k = nid && keys();
  return k ? sealNid(k, nid) : null;
};

const fingerprintOf = (nid: string | null) => {
  const k = nid && keys();
  return k ? nidFingerprint(k, nid) : null;
};

/** The value written, whether as `x` or `{ set: x }`; undefined when untouched. */
function written(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  return asText(isRow(v) ? v.set : v);
}

function sealPatient<T>(data: T): T {
  if (Array.isArray(data)) return data.map(sealPatient) as T;
  if (!isRow(data)) return data;
  const out: Row = { ...data };
  const nid = written(data.nid);
  if (nid !== undefined) {
    out.nidEnc = copyOf(nid);
    out.nidHash = fingerprintOf(nid);
  }
  if (data.familyMembers !== undefined)
    out.familyMembers = sealFamily(data.familyMembers);
  return out as T;
}

function sealUser<T>(data: T): T {
  if (Array.isArray(data)) return data.map(sealUser) as T;
  if (!isRow(data)) return data;
  const nid = written(data.nidNo);
  return nid === undefined ? data : { ...data, nidNoEnc: copyOf(nid) };
}

/** Where-clauses that find a patient by the whole NID, from the encrypted copy. */
export function nidMatches(q: string): Prisma.PatientWhereInput[] {
  const nidHash = fingerprintOf(q);
  return nidHash ? [{ nidHash }] : [];
}

// Every operation that carries values, on one model. The columns are added to
// what the caller wrote; nothing the caller wrote is changed.
function sealing(seal: <T>(data: T) => T) {
  type Call = { args: any; query: (args: any) => Promise<any> };
  const data = ({ args, query }: Call) =>
    query({ ...args, data: seal(args.data) });
  return {
    create: data,
    createMany: data,
    createManyAndReturn: data,
    update: data,
    updateMany: data,
    upsert: ({ args, query }: Call) =>
      query({
        ...args,
        create: seal(args.create),
        update: seal(args.update),
      }),
  };
}

export function withNidCopies<C extends PrismaClient>(client: C): C {
  return client.$extends({
    name: 'nid-copies',
    query: { patient: sealing(sealPatient), user: sealing(sealUser) },
    result: {
      patient: {
        nid: {
          needs: { nid: true, nidEnc: true },
          compute: (p) => readNid(p.nid, p.nidEnc),
        },
        familyMembers: {
          needs: { familyMembers: true },
          compute: (p) => openFamily(p.familyMembers),
        },
        // Never sent to a browser: `undefined` leaves no field in the JSON.
        nidEnc: { needs: {}, compute: () => undefined },
        nidHash: { needs: {}, compute: () => undefined },
      },
      user: {
        nidNo: {
          needs: { nidNo: true, nidNoEnc: true },
          compute: (u) => readNid(u.nidNo, u.nidNoEnc),
        },
        nidNoEnc: { needs: {}, compute: () => undefined },
      },
    },
  }) as unknown as C;
}
