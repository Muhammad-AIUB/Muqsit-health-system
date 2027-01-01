// Allowlist sanitiser for HTML written in the app's own rich-text editor
// (the personal patient note; the prescription header). Whatever is stored is
// rendered back into the page and into a print frame, so it is cleaned on the
// way OUT, every time: only formatting tags survive, every attribute but a
// filtered `style` is dropped (no on*, no href/src; the one exception is the
// personal note's sensitive mark, an <a> whose href is exactly
// "mhs-sensitive:1"), and a style keeps only plain typographic properties with
// no url()/expression(). Browser-only (DOMParser).
//
// `{ images: true }` additionally keeps an <img> whose src is an http(s) URL
// or an app upload path (`/uploads/…`) — with `width`/`height`/`alt` and
// nothing else — for the prescription header's clinic logo (2026-10-07). The
// personal note never asks for it: an upload is a public URL.

export interface SanitizeOptions {
  images?: boolean;
}

// Kept literal here (not imported from lib/sensitive.ts, which imports this
// file) — pinned equal to SENSITIVE_HREF in sensitive.test.ts.
export const SENSITIVE_MARK_HREF = "mhs-sensitive:1";

const TAGS = new Set([
  "b", "strong", "i", "em", "u", "s", "strike", "sub", "sup", "mark",
  "p", "div", "span", "br", "font", "ul", "ol", "li", "h1", "h2", "h3", "h4", "blockquote",
]);

// Elements whose CONTENT must go too, not just the tag.
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "template", "noscript", "svg", "math", "img", "video", "audio", "link", "meta"]);

const STYLE_PROPS = new Set([
  "font-weight", "font-style", "font-size", "font-family", "text-decoration", "text-decoration-line",
  "color", "background-color", "text-align", "margin-left", "padding-left", "line-height",
]);

function cleanStyle(style: string): string {
  const out: string[] = [];
  for (const decl of style.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (!STYLE_PROPS.has(prop) || !val) continue;
    if (/url\s*\(|expression\s*\(|javascript:|[<>]/i.test(val)) continue;
    out.push(`${prop}: ${val}`);
  }
  return out.join("; ");
}

// A picture the header may carry: served over http(s) or from this app's own
// uploads. Never data:, blob:, javascript: or a bare host-relative path other
// than /uploads/.
const IMAGE_SRC = /^(https?:\/\/[^\s"'<>]+|\/uploads\/[^\s"'<>]+)$/i;

function cleanImage(el: Element, doc: Document): Node | null {
  const src = (el.getAttribute("src") ?? "").trim();
  if (!IMAGE_SRC.test(src)) return null;
  const img = doc.createElement("img");
  img.setAttribute("src", src);
  for (const attr of ["width", "height"]) {
    const v = (el.getAttribute(attr) ?? "").trim();
    if (/^\d{1,4}$/.test(v)) img.setAttribute(attr, v);
  }
  const alt = el.getAttribute("alt");
  if (alt) img.setAttribute("alt", alt);
  return img;
}

function cleanNode(node: Node, doc: Document, opts: SanitizeOptions): Node | null {
  // Zero-width spaces are the editor's caret anchors (sensitive typing), not text.
  if (node.nodeType === Node.TEXT_NODE) return doc.createTextNode((node.textContent ?? "").replace(/​/g, ""));
  if (node.nodeType !== Node.ELEMENT_NODE) return null; // comments, etc.
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === "img" && opts.images) return cleanImage(el, doc);
  if (DROP_WITH_CONTENT.has(tag)) return null;
  const kids = [...el.childNodes].map((c) => cleanNode(c, doc, opts)).filter((c): c is Node => c !== null);
  // The personal note's "sensitive information" mark (lib/sensitive.ts): a link
  // whose href is EXACTLY this inert value survives, with no other attribute.
  // Every other <a> is unwrapped like any unknown tag, as it always was.
  if (tag === "a" && el.getAttribute("href") === SENSITIVE_MARK_HREF) {
    const a = doc.createElement("a");
    a.setAttribute("href", SENSITIVE_MARK_HREF);
    kids.forEach((k) => a.appendChild(k));
    return a;
  }
  if (!TAGS.has(tag)) {
    // Unknown wrapper (e.g. <a>, <table>): keep its text/children, lose the tag.
    const frag = doc.createDocumentFragment();
    kids.forEach((k) => frag.appendChild(k));
    return frag;
  }
  const out = doc.createElement(tag);
  const style = el.getAttribute("style");
  if (style) {
    const s = cleanStyle(style);
    if (s) out.setAttribute("style", s);
  }
  // <font color/size> is what execCommand writes for colour and size.
  if (tag === "font") {
    const color = el.getAttribute("color");
    if (color && /^#?[0-9a-z]{1,20}$/i.test(color)) out.setAttribute("color", color);
    const size = el.getAttribute("size");
    if (size && /^[1-7]$/.test(size)) out.setAttribute("size", size);
  }
  kids.forEach((k) => out.appendChild(k));
  return out;
}

// One comment or one tag, quoted attribute values included. The same scan as the
// server's (server/src/patient-notes/without-sensitive.ts): change one, change both.
const TOKEN = /<!--[\s\S]*?(?:-->|$)|<\/?[a-z](?:=\s*"[^"]*(?:"|$)|=\s*'[^']*(?:'|$)|[^>])*(?:>|$)/gi;

/**
 * ⚕️ The note with no link left INSIDE a sensitive mark (its words stay).
 *
 * The mark is itself a link, and HTML cannot write a link inside a link: read
 * back, the inner one closes the mark, and every word after it is ordinary text.
 * The page can hold one all the same (a paste makes it), so it looked marked
 * until the note was opened again, and the next save kept it unmarked. Used
 * before a note is written and before one is read, because notes stored that
 * way exist; it works on the text, since parsing is what loses the mark.
 */
export function wholeMarks(html: string): string {
  if (!/mhs-sensitive/i.test(html)) return html;
  let depth = 0; // links open since the mark began; 0 = outside a mark
  return html.replace(TOKEN, (tag) => {
    if (!/^<\/?a[\s/>]/i.test(tag)) return tag;
    if (tag[1] === "/") {
      if (depth > 0) depth -= 1;
      return depth > 0 ? "" : tag;
    }
    if (depth === 0 && !tag.includes(`href="${SENSITIVE_MARK_HREF}"`)) return tag;
    depth += 1;
    return depth > 1 ? "" : tag;
  });
}

export function sanitizeHtml(html: string, opts: SanitizeOptions = {}): string {
  if (!html) return "";
  const doc = new DOMParser().parseFromString(`<body>${wholeMarks(html)}</body>`, "text/html");
  const out = doc.createElement("div");
  [...doc.body.childNodes].forEach((c) => {
    const n = cleanNode(c, doc, opts);
    if (n) out.appendChild(n);
  });
  return out.innerHTML;
}

/** True when the note has no visible text at all (an empty editor leaves `<br>`s). */
export function isBlankHtml(html: string): boolean {
  if (!html) return true;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  // U+200B (the editor's caret anchor) is not whitespace to trim().
  return !(doc.body.textContent ?? "").replace(/​/g, "").trim();
}
