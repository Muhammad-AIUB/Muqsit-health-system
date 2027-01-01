// The mark the note editor writes: <a href="mhs-sensitive:1">. A copy of
// SENSITIVE_HREF in client/src/lib/sensitive.ts — change one, change both.
const MARK = /mhs-sensitive/i;

// One comment or one tag, quoted attribute values included. A quote opens a
// value only after `=`, as in a browser: pasted markup holds stray ones, and
// reading on from those lost words nobody had marked. Every branch may
// also end at the end of the text, so a match never fails half-way: the scan
// stays linear however broken the markup is. The client's `wholeMarks`
// (client/src/lib/safeHtml.ts) scans with a copy of this: change one, change both.
const TOKEN =
  /<!--[\s\S]*?(?:-->|$)|<\/?[a-z](?:=\s*"[^"]*(?:"|$)|=\s*'[^']*(?:'|$)|[^>])*(?:>|$)/gi;

/**
 * ⚕️ A note as ANOTHER user may receive it: every run marked sensitive is taken
 * out, words and all. Hiding it in the browser is not enough — what is sent can
 * be read there.
 *
 * Notes are stored as the editor left them (the client sanitises when it
 * shows, not when it saves), so when in doubt this hides: a mark never closed
 * runs to the end, and a mark that could not be read sends nothing at all.
 */
export function withoutSensitive(html: string): string {
  let kept = '';
  let from = 0; // where the text not yet copied begins
  let depth = 0; // links open since the mark began; 0 = outside a mark
  for (const m of html.matchAll(TOKEN)) {
    if (!/^<\/?a[\s/>]/i.test(m[0])) continue;
    const closes = m[0][1] === '/';
    if (depth > 0) {
      depth += closes ? -1 : 1;
      from = m.index + m[0].length;
    } else if (!closes && MARK.test(m[0])) {
      kept += html.slice(from, m.index);
      depth = 1;
    }
  }
  if (depth === 0) kept += html.slice(from);
  return MARK.test(kept) ? '' : kept;
}
