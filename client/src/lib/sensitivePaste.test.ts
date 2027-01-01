// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { inlinePaste } from "./sensitivePaste";
import { configureProps } from "@/test/fc";

// What a paste into a sensitive run puts there: every word, its lines, and the
// formatting that carries meaning — and nothing that could break the mark.
describe("inlinePaste", () => {
  it("keeps the words of a link and drops the link", () => {
    expect(inlinePaste('<p>Seen at <a href="https://x.test">City clinic</a> today</p>', "")).toBe("Seen at City clinic today");
  });

  it("turns paragraphs, headings and blank lines into line breaks", () => {
    expect(inlinePaste("<h2>Plan</h2>\n<p>one</p>\n<p><br></p>\n<div>two<br></div><div>three</div>", "")).toBe("Plan<br>one<br><br>two<br>three");
  });

  it("⚕️ keeps superscript, subscript, bold and strike-through: 10⁹ is not 109", () => {
    expect(inlinePaste("<p>WBC 11 × 10<sup>9</sup>/L, CO<sub>2</sub>, <b>stop</b> <s>5 mg</s></p>", "")).toBe("WBC 11 × 10<sup>9</sup>/L, CO<sub>2</sub>, <b>stop</b> <s>5 mg</s>");
    expect(inlinePaste('10<span style="vertical-align: super">9</span> H<span style="vertical-align:sub">2</span>O', "")).toBe("10<sup><span>9</span></sup> H<sub><span>2</span></sub>O");
  });

  it("keeps a block's own emphasis", () => {
    expect(inlinePaste('<p style="font-weight: 700">one</p><p>two</p>', "")).toBe('<span style="font-weight: 700">one</span><br>two');
  });

  it("keeps list numbers and bullets as text", () => {
    expect(inlinePaste("<ol start='3'><li>aa</li><li><p>bb</p></li></ol><ul><li>cc</li></ul>", "")).toBe("3. aa<br>4. bb<br>• cc");
  });

  it("⚕️ keeps the cells of a table apart, one row to a line", () => {
    const gap = "&nbsp;&nbsp; ";
    expect(inlinePaste("<table><tr><td><p>Na</p></td><td><p>140</p></td></tr> <tr><td>K</td><td>4</td></tr></table><p>end</p>", "")).toBe(`Na${gap}140<br>K${gap}4<br>end`);
  });

  it("keeps the lines of preformatted text", () => {
    expect(inlinePaste("<pre>a\nb</pre>", "")).toBe("a<br>b");
    expect(inlinePaste("a\n  b", "")).toBe("a b");
  });

  it("drops a white background, which would cover the mark, and keeps a real one", () => {
    expect(inlinePaste('<span style="background-color: rgb(255, 255, 255); color: red">a</span>', "")).toBe('<span style="color: red">a</span>');
    expect(inlinePaste('<span style="background-color: yellow">a</span>', "")).toBe('<span style="background-color: yellow">a</span>');
  });

  it("takes plain text as it is, line by line", () => {
    expect(inlinePaste("", "BP < 90 & falling\r\nnext\n\nlast")).toBe("BP &lt; 90 &amp; falling<br>next<br><br>last");
    expect(inlinePaste("<img src='https://x.test/a.png'>", "caption")).toBe("caption");
    expect(inlinePaste("<img src='https://x.test/a.png'>", "")).toBe("");
  });

  it("carries nothing that can run", () => {
    expect(inlinePaste('<style>p{}</style><script>x()</script><b onclick="x()">a</b><img src=x onerror="x()">', "")).toBe("<b>a</b>");
  });

  it("carries no mark of its own", () => {
    expect(inlinePaste('a <a href="mhs-sensitive:1">b</a> c', "")).toBe("a b c");
  });
});

// ⚕️ Whatever is pasted, no word of it is lost and none is out of order.
describe("inlinePaste, property", () => {
  configureProps(300);
  type T = string | [string, T[]];
  const { tree } = fc.letrec<{ tree: T }>((tie) => ({
    tree: fc.oneof(
      { maxDepth: 5 },
      fc.constantFrom("a", " b ", "5<6", "\n", "ক"),
      fc.tuple(fc.constantFrom("a", "b", "sup", "span", "div", "p", "h2", "pre", "table", "blockquote", "section", "x-y", "br"), fc.array(tie("tree"), { maxLength: 4 })),
    ),
  }));
  const write = (t: T): string => {
    if (typeof t === "string") return t.replace(/</g, "&lt;");
    const [name, kids] = t;
    const inner = kids.map(write).join("");
    if (name === "br") return "<br>";
    return name === "table" ? `<table><tr><td>${inner}</td><td>${inner}</td></tr></table>` : `<${name}>${inner}</${name}>`;
  };
  const lettersOf = (html: string) => (new DOMParser().parseFromString(html, "text/html").body.textContent ?? "").replace(/\s/g, "");
  it("keeps every letter, in order, in inline elements only", () => {
    fc.assert(fc.property(fc.array(tree, { maxLength: 5 }), (ts) => {
      const html = ts.map(write).join("");
      const out = inlinePaste(html, "");
      expect(lettersOf(out)).toBe(lettersOf(html));
      expect(out).not.toMatch(/<(?!\/?(?:b|sup|span|br)\b)/);
    }));
  });
});
