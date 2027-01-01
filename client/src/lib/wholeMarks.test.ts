// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { SENSITIVE_MARK_HREF, sanitizeHtml, wholeMarks } from "./safeHtml";
import { hasSensitive, stripSensitive } from "./sensitive";
import { configureProps } from "@/test/fc";

// ⚕️ The mark is a link, and HTML cannot write a link inside a link: read back,
// the inner one CLOSES the mark, and every word after it is no longer marked.
// The page itself can hold one (a paste makes it), so it is lost only when the
// note is opened again.
configureProps(300);
const M = `<a href="${SENSITIVE_MARK_HREF}">`;
const X = '<a href="https://x.test/?a=1&amp;b=>">';
const parse = (html: string) => new DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body;

/** Every letter of the note with whether it is marked, in order. */
const letters = (root: Node) => {
  const out: string[] = [];
  const walk = (n: Node, marked: boolean) => {
    if (n.nodeType === 3) for (const c of n.textContent ?? "") out.push(c + (marked ? "!" : ""));
    const mark = n.nodeType === 1 && (n as Element).getAttribute("href") === SENSITIVE_MARK_HREF;
    n.childNodes.forEach((c) => walk(c, marked || mark));
  };
  walk(root, false);
  return out.join("");
};

describe("wholeMarks", () => {
  it("the defect itself: read back as it is, the mark ends at the inner link", () => {
    expect(letters(parse(`${M}a${X}b</a>c</a>d`))).toBe("a!bcd");
  });

  it("keeps the mark on everything it held, a link or another mark inside it", () => {
    expect(wholeMarks(`p ${M}a${X}b</a>c</a> q`)).toBe(`p ${M}abc</a> q`);
    expect(wholeMarks(`p ${M}a${M}<b>b</b></a>c</a> q`)).toBe(`p ${M}a<b>b</b>c</a> q`);
  });

  it("leaves everything else exactly as it was", () => {
    for (const html of ["", "plain", `a ${X}link</a> b`, `a ${M}b</a> c ${X}d</a> ${M}e</a>`]) expect(wholeMarks(html)).toBe(html);
  });

  it("⚕️ a note already stored that way is not shown, printed or shared as unmarked", () => {
    const stored = `Watch K+ ${M}HIV ${X}positive</a> since May</a> next visit`;
    expect(stripSensitive(stored)).toBe("Watch K+  next visit");
    expect(sanitizeHtml(stored)).toBe(`Watch K+ ${M}HIV positive since May</a> next visit`);
    expect(hasSensitive(`${M}${X}HIV</a></a>`)).toBe(true);
  });

  // Whatever the page held, what is written and read back marks the same letters.
  type T = string | [string, T[]];
  const { tree } = fc.letrec<{ tree: T }>((tie) => ({
    tree: fc.oneof(
      { maxDepth: 5 },
      fc.constantFrom("a", "b", "5<6", "ক"),
      fc.tuple(fc.constantFrom("mark", "mark", "link", "b", "font", "div", "p", "ul", "li", "table"), fc.array(tie("tree"), { maxLength: 4 })),
    ),
  }));
  const build = (t: T): Node => {
    if (typeof t === "string") return document.createTextNode(t);
    const [name, kids] = t;
    const el = document.createElement(name === "mark" || name === "link" ? "a" : name);
    if (name === "mark") el.setAttribute("href", SENSITIVE_MARK_HREF);
    if (name === "link") { el.setAttribute("href", "https://x.test/"); el.setAttribute("title", "</a> > \""); }
    let into: Element = el;
    if (name === "table") into = el.appendChild(document.createElement("tbody")).appendChild(document.createElement("tr")).appendChild(document.createElement("td"));
    kids.forEach((k) => into.appendChild(build(k)));
    return el;
  };
  it("property: written and read back, the same letters are marked", () => {
    fc.assert(fc.property(fc.array(tree, { maxLength: 5 }), (ts) => {
      const live = document.createElement("div");
      ts.forEach((t) => live.appendChild(build(t)));
      expect(letters(parse(wholeMarks(live.innerHTML)))).toBe(letters(live));
    }));
  });
});
