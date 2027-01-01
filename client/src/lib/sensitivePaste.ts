// What a paste (or a drop) into a run marked "sensitive" puts there.
//
// ⚕️ WHY IT IS NOT LEFT TO CHROME. Measured in Chromium, 23/12/2026: into a
// mark on a line of its own, Chrome puts pasted text BESIDE the mark, not in it;
// and where it does put it inside, a pasted link or a second paragraph ends the
// mark there once the note is read back (safeHtml.ts, `wholeMarks`). Either way
// words the doctor wrote with the button on were kept as ordinary ones, and
// reached the doctors the note is shared with.
//
// So the clipboard is turned into inline text the mark can hold — words, line
// breaks, and the formatting that carries meaning — and the editor inserts it
// in a mark of its own. No word is dropped. Browser-only (DOMParser).

import { sanitizeHtml } from "./safeHtml";

const BLOCKS = new Set([
  "address", "article", "aside", "blockquote", "center", "dd", "details", "div", "dl", "dt", "figcaption", "figure", "footer",
  "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "summary",
  "table", "caption", "thead", "tbody", "tfoot", "tr", "ul",
]);
const INLINE = new Set(["b", "strong", "i", "em", "u", "s", "strike", "sub", "sup", "mark", "span", "font"]);
const SKIP = new Set(["script", "style", "template", "noscript", "head", "title", "meta", "link", "svg", "math", "iframe", "object", "embed"]);

/** Between two cells of a row: the words of a table are not run together. */
const CELL_GAP = "\u00a0\u00a0 ";

const textToHtml = (text: string) =>
  text.replace(/\r\n?/g, "\n").replace(/\n$/, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");

function flatten(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out = doc.createElement("div");
  let lineEmpty = true; // nothing on the line being written
  let owed = false; // a block has ended: the next words start a new line

  const br = (into: HTMLElement) => { into.appendChild(doc.createElement("br")); lineEmpty = true; };
  const words = (t: string, into: HTMLElement) => {
    if (owed) { br(into); owed = false; }
    into.appendChild(doc.createTextNode(t));
    lineEmpty = false;
  };
  const block = () => { if (!lineEmpty) owed = true; };

  const walk = (node: Node, into: HTMLElement, pre: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const raw = node.textContent ?? "";
      if (pre) {
        raw.replace(/\r\n?/g, "\n").split("\n").forEach((line, i) => {
          if (i > 0) { if (owed) { br(into); owed = false; } br(into); }
          if (line) words(line, into);
        });
        return;
      }
      const t = raw.replace(/[ \t\r\n\f]+/g, " ");
      if (t === " " && (lineEmpty || owed)) return; // the source's own indentation
      if (t) words(lineEmpty || owed ? t.replace(/^ /, "") : t, into);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (SKIP.has(tag)) return;
    if (tag === "br") { if (owed) { br(into); owed = false; } br(into); return; }

    const isCell = tag === "td" || tag === "th";
    const isBlock = BLOCKS.has(tag);
    if (isBlock) block();
    if (isCell && el.previousElementSibling) {
      owed = false;
      words(CELL_GAP, into);
      lineEmpty = true; // a paragraph inside the cell stays on the row's line
    }
    if (tag === "li") {
      const list = el.parentElement;
      const n = [...(list?.children ?? [])].filter((c) => c.tagName === "LI").indexOf(el);
      words(list?.tagName === "OL" ? `${((list as HTMLOListElement).start || 1) + n}. ` : "• ", into);
      lineEmpty = true; // likewise
    }

    // Formatting: an inline element as itself, a block's own style on a span.
    let target = into as HTMLElement;
    const wrap = (name: string) => { target = target.appendChild(doc.createElement(name)); };
    if (tag !== "sup" && /super/.test(el.style?.verticalAlign ?? "")) wrap("sup");
    if (tag !== "sub" && /sub/.test(el.style?.verticalAlign ?? "")) wrap("sub");
    const style = el.getAttribute("style");
    if (INLINE.has(tag) || (style && !el.querySelector("table"))) {
      wrap(INLINE.has(tag) ? tag : "span");
      if (style) target.setAttribute("style", style);
      for (const a of ["color", "size"]) { const v = tag === "font" && el.getAttribute(a); if (v) target.setAttribute(a, v); }
      // A page's white background would cover the mark: the words would look unmarked.
      if (/^(white|#fff|#ffffff|transparent|initial|rgba?\(255, 255, 255(, [\d.]+)?\)|rgba\(0, 0, 0, 0\))$/i.test(target.style.backgroundColor)) target.style.backgroundColor = "";
    }
    const keepLines = tag === "pre" || (/^pre|^break-spaces/.test(el.style?.whiteSpace ?? "") || (pre && !el.style?.whiteSpace));
    el.childNodes.forEach((c) => walk(c, target, keepLines));

    if (isBlock) block();
    if (tag === "tr") owed = true;
  };
  doc.body.childNodes.forEach((n) => walk(n, out, false));
  return out.innerHTML;
}

/** The clipboard's `html` (or, where it holds no words, its plain `text`) as
 *  inline HTML: words, `<br>`s and formatting; no link, no block, no picture. */
export function inlinePaste(html: string, text: string): string {
  const inline = html ? sanitizeHtml(flatten(html)) : "";
  const hasWords = inline.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() !== "";
  return hasWords ? inline : textToHtml(text);
}
