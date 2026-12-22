import { withoutSensitive } from './without-sensitive';

// ⚕️ What another doctor's note may carry out of the server. The mark is the
// one the editor writes (client/src/lib/sensitive.ts, SENSITIVE_HREF). Notes
// are stored as the editor left them, NOT sanitised, so odd markup is expected.
const S = (t: string) => `<a href="mhs-sensitive:1">${t}</a>`;

describe('withoutSensitive', () => {
  it('removes the marked words and keeps the rest exactly', () => {
    expect(withoutSensitive(`Watch K+ ${S('SECRET')} next <b>visit</b>`)).toBe('Watch K+  next <b>visit</b>');
  });

  it('removes every marked line, with the formatting inside the mark', () => {
    expect(withoutSensitive(`<div>P ${S('<b>SECRET</b><br>SECRET')}</div><div>${S('SECRET')} Q</div>`)).toBe('<div>P </div><div> Q</div>');
  });

  it('leaves an unmarked note untouched, other links and typed < and > included', () => {
    const html = 'BP &lt; 90 <a href="https://x.test">link</a> <abbr title="a > b">K</abbr> a < b';
    expect(withoutSensitive(html)).toBe(html);
    expect(withoutSensitive('')).toBe('');
  });

  it('removes a mark that sits inside another mark, up to the outer end', () => {
    expect(withoutSensitive(`a ${S(`SECRET ${S('SECRET')} SECRET`)} b`)).toBe('a  b');
  });

  it.each([
    ['other attributes, one holding a >', '<a title="x > y" href="mhs-sensitive:1" style="color:red">SECRET</a>'],
    ['single quotes and capitals', "<A HREF='MHS-SENSITIVE:1'>SECRET</A>"],
    ['a comment that looks like the end', '<a href="mhs-sensitive:1">x<!-- </a> -->SECRET</a>'],
    ['an attribute that looks like the end', '<a href="mhs-sensitive:1"><i title="</a>">SECRET</i></a>'],
    ['a mark that is never closed', '<a href="mhs-sensitive:1">SECRET<div>SECRET</div>'],
  ])('does not let the text out through %s', (_name, mark) => {
    const out = withoutSensitive(`before ${mark}`);
    expect(out).not.toContain('SECRET');
    expect(out).toContain('before');
  });

  it('sends nothing when a mark could not be read', () => {
    expect(withoutSensitive('ok <b "><a href="mhs-sensitive:1">SECRET</a>')).toBe('');
  });

  it('reads the longest note allowed without stalling', () => {
    for (const piece of ['<a "', '<a ', '<!--', S('x')]) {
      const started = Date.now();
      withoutSensitive(piece.repeat(Math.floor(200_000 / piece.length)));
      expect(Date.now() - started).toBeLessThan(2000);
    }
  });
});
