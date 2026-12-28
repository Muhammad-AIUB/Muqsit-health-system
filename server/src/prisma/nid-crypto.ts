import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from 'crypto';

/**
 * ⚕️ The encryption of a national ID (AES-256-GCM), and the fingerprint by which
 * one is found again (HMAC-SHA256: the same number always gives the same one,
 * and without the key it says nothing).
 *
 * `NID_KEY` is a key of its own: 32 random bytes in base64. It is NOT derived
 * from JWT_SECRET, which may be replaced at any time; replacing THIS key makes
 * every stored copy unreadable (docs/rules/patient-identity.md).
 */
export interface NidKeys {
  seal: Buffer;
  find: Buffer;
}

const VERSION = 'v1.';
const IV = 12;
const TAG = 16;

/** null when no key is set; throws when one is set and is not a key. */
export function nidKeys(raw: string | undefined): NidKeys | null {
  const text = raw?.trim();
  if (!text) return null;
  const master = Buffer.from(text, 'base64');
  if (master.length !== 32)
    throw new Error('NID_KEY must be 32 random bytes in base64');
  const derive = (use: string) =>
    createHmac('sha256', master).update(use).digest();
  return { seal: derive('nid:seal'), find: derive('nid:find') };
}

export function sealNid(keys: NidKeys, nid: string): string {
  const iv = randomBytes(IV);
  const cipher = createCipheriv('aes-256-gcm', keys.seal, iv);
  const body = Buffer.concat([cipher.update(nid, 'utf8'), cipher.final()]);
  return (
    VERSION +
    Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
  );
}

/** The number exactly as it was typed, or null: another key, or not a copy. */
export function openNid(keys: NidKeys, sealed: string): string | null {
  if (!sealed.startsWith(VERSION)) return null;
  try {
    const all = Buffer.from(sealed.slice(VERSION.length), 'base64url');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      keys.seal,
      all.subarray(0, IV),
      { authTagLength: TAG },
    );
    decipher.setAuthTag(all.subarray(IV, IV + TAG));
    return Buffer.concat([
      decipher.update(all.subarray(IV + TAG)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

/** One number however it was typed: Bangla digits, spaces and hyphens apart. */
function plainNumber(nid: string): string {
  return nid
    .replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6))
    .replace(/[\s-]/g, '')
    .toLowerCase();
}

export function nidFingerprint(keys: NidKeys, nid: string): string | null {
  const n = plainNumber(nid);
  return n ? createHmac('sha256', keys.find).update(n).digest('hex') : null;
}
