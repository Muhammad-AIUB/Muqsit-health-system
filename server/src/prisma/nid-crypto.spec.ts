import { nidFingerprint, nidKeys, openNid, sealNid } from './nid-crypto';

const key = (c: string) => Buffer.alloc(32, c).toString('base64');
const keys = nidKeys(key('a'))!;

describe('NID encryption', () => {
  it('gives back exactly what was typed, spaces and Bangla digits included', () => {
    for (const nid of ['1234567890', ' 123 456-7890 ', '১২৩৪৫৬৭৮৯০', 'TEST-1'])
      expect(openNid(keys, sealNid(keys, nid))).toBe(nid);
  });

  it('holds no trace of the number, and never writes the same copy twice', () => {
    const [one, two] = [1, 2].map(() => sealNid(keys, '1234567890'));
    expect(one).not.toBe(two);
    const inside = Buffer.from(one.slice(3), 'base64url').toString('latin1');
    expect(one + inside).not.toContain('1234567890');
  });

  it('opens nothing with another key, nor a copy that was altered', () => {
    const sealed = sealNid(keys, '1234567890');
    expect(openNid(nidKeys(key('b'))!, sealed)).toBeNull();
    const bytes = Buffer.from(sealed.slice(3), 'base64url');
    bytes[bytes.length - 1] ^= 1;
    expect(openNid(keys, 'v1.' + bytes.toString('base64url'))).toBeNull();
    for (const s of ['', 'v1.', '1234567890', 'v2.' + sealed.slice(3)])
      expect(openNid(keys, s)).toBeNull();
  });

  it('finds one number however it was typed, and no other', () => {
    const f = (n: string) => nidFingerprint(keys, n);
    expect(f('123 456-7890')).toBe(f('1234567890'));
    expect(f('১২৩৪৫৬৭৮৯০')).toBe(f('1234567890'));
    expect(f('1234567891')).not.toBe(f('1234567890'));
    expect(nidFingerprint(nidKeys(key('b'))!, '1234567890')).not.toBe(
      f('1234567890'),
    );
    expect(f(' - ')).toBeNull();
  });

  it('knows no key from a wrong one', () => {
    expect(nidKeys(undefined)).toBeNull();
    expect(nidKeys('  ')).toBeNull();
    expect(() => nidKeys('too-short')).toThrow('NID_KEY');
  });
});
