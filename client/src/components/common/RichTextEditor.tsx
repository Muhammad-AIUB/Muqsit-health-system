"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { C, PAPER } from "@/theme";
import { shadowMenu } from "@/theme/styles";
import { tell } from "@/lib/dialogs";
import { ApiError, uploadImage } from "@/lib/api";
import { IMAGE_ACCEPT } from "@/lib/imageFormats";
import { highlightedRun, rangeIsHighlighted } from "@/lib/highlight";
import { wholeMarks } from "@/lib/safeHtml";
import { SENSITIVE_HREF, rangeHoldsSensitive, rangeIsSensitive, sensitiveCss, sensitiveRun } from "@/lib/sensitive";
import { inlinePaste } from "@/lib/sensitivePaste";

export const HIGHLIGHT = "#FFF176";

// Font list mirroring Microsoft Word's font menu (theme fonts + the standard
// Windows/Office font set). Label is what shows in the dropdown; value is the
// CSS font-family applied to the selection.
const FONT_GROUPS: { group: string; fonts: { label: string; value: string }[] }[] = [
  {
    group: "Theme Fonts",
    fonts: [
      { label: "Aptos Display (Headings)", value: "Aptos Display" },
      { label: "Aptos (Body)", value: "Aptos" },
    ],
  },
  {
    group: "All Fonts",
    fonts: [
      "Arial", "Arial Black", "Arial Narrow", "Bahnschrift", "Bahnschrift Condensed",
      "Bahnschrift Light", "Bahnschrift SemiBold", "Bahnschrift SemiCondensed",
      "Bookman Old Style", "Calibri", "Calibri Light", "Cambria", "Cambria Math",
      "Candara", "Candara Light", "Century Gothic", "Comic Sans MS", "Consolas",
      "Constantia", "Corbel", "Corbel Light", "Courier New", "Ebrima",
      "Franklin Gothic Medium", "Gabriola", "Gadugi", "Garamond", "Georgia",
      "Impact", "Ink Free", "Javanese Text", "Leelawadee UI", "Lucida Console",
      "Lucida Sans Unicode", "Malgun Gothic", "Marlett", "Microsoft Himalaya",
      "Microsoft JhengHei", "Microsoft New Tai Lue", "Microsoft PhagsPa",
      "Microsoft Sans Serif", "Microsoft Tai Le", "Microsoft YaHei",
      "Microsoft Yi Baiti", "MingLiU-ExtB", "Mongolian Baiti", "MS Gothic",
      "MV Boli", "Myanmar Text", "Nirmala UI", "Palatino Linotype", "Segoe Print",
      "Segoe Script", "Segoe UI", "Segoe UI Emoji", "Segoe UI Historic",
      "Segoe UI Symbol", "SimSun", "Sitka", "Sylfaen", "Symbol", "Tahoma",
      "Times New Roman", "Trebuchet MS", "Verdana", "Webdings", "Wingdings",
      "Yu Gothic", "Yu Mincho",
    ].map((f) => ({ label: f, value: f })),
  },
];

// Lightweight, dependency-free rich text editor built on a contentEditable
// surface + document.execCommand. Returns HTML via onChange. Good enough for
// formatting a prescription header (bold/italic, sizes, alignment, lists,
// colour) without pulling in a heavy editor library.
export interface RichTextEditorHandle {
  setAlign: (dir: "left" | "center" | "right") => void;
}

const RichTextEditor = forwardRef<
  RichTextEditorHandle,
  {
    value: string;
    onChange: (html: string) => void;
    minHeight?: number;
    placeholder?: string;
    /** Offer "🖼 Image". Off for a PRIVATE note: an uploaded image lands on the
     *  public /uploads path, where anyone holding the URL could open it. */
    allowImages?: boolean;
    /** Offer a yellow Highlight (marker) button. */
    highlight?: boolean;
    /** Offer "Sensitive information": text typed while it is on (or a
     *  selection it is pressed on) is marked, so it can be left off a print. */
    sensitive?: boolean;
    /** A control of the caller's own, at the end of the formatting buttons. */
    toolbarExtra?: React.ReactNode;
  /** Drawn inside the editor's frame, over and under what is being written. */
  above?: React.ReactNode;
  below?: React.ReactNode;
    /** The writing surface's colour, where the text is marked as a whole. */
    surface?: string;
  }
>(function RichTextEditor({ value, onChange, minHeight = 200, placeholder = "Start typing…", allowImages = true, highlight = false, sensitive = false, toolbarExtra, above, below, surface = PAPER.background }, handleRef) {
  const ref = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [empty, setEmpty] = useState(true);
  const [imgBusy, setImgBusy] = useState(false);

  // Seed the editor once on mount (and whenever the external value diverges
  // while the editor isn't focused — e.g. a reset). Avoids cursor jumps.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // ⚕️ `wholeMarks` on the way in and on the way out (`sync`): a link inside a
    // sensitive mark ends the mark as soon as the note is read back.
    if (document.activeElement !== el && wholeMarks(el.innerHTML) !== value) {
      el.innerHTML = wholeMarks(value || "");
    }
    setEmpty(isBlank(el.innerHTML));
  }, [value]);

  const sync = () => {
    const html = wholeMarks(ref.current?.innerHTML ?? "");
    setEmpty(isBlank(html));
    onChange(html);
  };

  const exec = (cmd: string, arg?: string) => {
    document.execCommand(cmd, false, arg);
    ref.current?.focus();
    sync();
  };

  // Apply a precise px font size to the selection. execCommand("fontSize")
  // only takes the 1–7 buckets, so we tag the selection with size 7 then
  // rewrite those <font> tags to the exact px value.
  const setFontSize = (px: string) => {
    const el = ref.current;
    if (!el) return;
    document.execCommand("fontSize", false, "7");
    el.querySelectorAll('font[size="7"]').forEach((f) => {
      f.removeAttribute("size");
      (f as HTMLElement).style.fontSize = px;
    });
    el.focus();
    sync();
  };

  // The color menu steals focus, so remember the last in-editor selection and
  // restore it before applying a color.
  const savedRange = useRef<Range | null>(null);
  const saveSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && ref.current && ref.current.contains(sel.anchorNode)) {
      savedRange.current = sel.getRangeAt(0).cloneRange();
    }
  };
  const restoreSelection = () => {
    if (!ref.current) return;
    ref.current.focus();
    const r = savedRange.current;
    if (r) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
    }
  };

  // Highlight is a toggle: marked text is unmarked, anything else is marked.
  // With only a caret inside a highlight, the whole highlighted run is
  // unmarked — otherwise the button could never take a highlight back off.
  const toggleHighlight = () => {
    const el = ref.current;
    const sel = window.getSelection();
    if (!el || !sel || !sel.rangeCount || !el.contains(sel.anchorNode)) return;
    document.execCommand("styleWithCSS", false, "true");
    if (sel.isCollapsed) {
      const run = highlightedRun(sel.anchorNode!, el);
      if (!run) { exec("hiliteColor", HIGHLIGHT); return; }
      const r = document.createRange();
      r.selectNodeContents(run);
      sel.removeAllRanges();
      sel.addRange(r);
      exec("hiliteColor", "transparent");
      sel.collapseToEnd();
      return;
    }
    exec("hiliteColor", rangeIsHighlighted(sel.getRangeAt(0), el) ? "transparent" : HIGHLIGHT);
  };

  // ── Sensitive information ────────────────────────────────
  // The button reads "on" whenever the caret sits in a sensitive run.
  const [inSensitive, setInSensitive] = useState(false);
  useEffect(() => {
    if (!sensitive) return;
    const onSel = () => {
      const el = ref.current;
      const sel = window.getSelection();
      if (!el || !sel || !sel.anchorNode || !el.contains(sel.anchorNode)) return;
      setInSensitive(sensitiveRun(sel.anchorNode, el) !== null);
    };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  }, [sensitive]);

  // ⚕️ Every change is one of Chrome's own editing commands, so it is on the
  // undo stack and Chrome's later edits keep the mark (see lib/sensitive.ts
  // for why the mark is a link and what went wrong with a span).
  const toggleSensitive = () => {
    const el = ref.current;
    const sel = window.getSelection();
    if (!el || !sel || !sel.rangeCount || !el.contains(sel.anchorNode)) return;
    const range = sel.getRangeAt(0);

    if (sel.isCollapsed) {
      const run = sensitiveRun(range.startContainer, el);
      if (run) {
        // Stop marking: carry on after the run. Chrome never extends a link
        // typed at its end, so text typed here is plain.
        const after = document.createRange();
        after.setStartAfter(run);
        after.collapse(true);
        sel.removeAllRanges();
        sel.addRange(after);
      } else {
        // Start marking: a run holding two zero-width spaces, caret BETWEEN
        // them — never at the run's edge, where Chrome would type outside it.
        // The sanitiser drops them wherever the note is shown or printed.
        document.execCommand("insertHTML", false, `<a href="${SENSITIVE_HREF}">​​</a>`);
        const fresh = [...el.querySelectorAll<HTMLElement>(`a[href="${SENSITIVE_HREF}"]`)]
          .filter((a) => a.textContent === "​​" && a.firstChild);
        const caret = sel.rangeCount ? sel.getRangeAt(0) : null;
        // The one just inserted is the last such run that ends at or before the caret.
        const target = fresh.filter((a) => {
          if (!caret) return true;
          const end = document.createRange();
          end.setStartAfter(a);
          return end.compareBoundaryPoints(Range.START_TO_START, caret) <= 0;
        }).pop() ?? fresh.pop();
        if (target) {
          const inside = document.createRange();
          inside.setStart(target.firstChild!, 1);
          inside.collapse(true);
          sel.removeAllRanges();
          sel.addRange(inside);
        }
      }
      setInSensitive(!run);
      el.focus();
      sync();
      return;
    }

    // A selection: marked all through → unmark exactly it; otherwise mark it.
    // Chrome marks line by line itself (one link per line) and unlink splits a
    // run around the selection.
    const unmark = rangeIsSensitive(range, el);
    document.execCommand(unmark ? "unlink" : "createLink", false, unmark ? undefined : SENSITIVE_HREF);
    // A mark inside another (text pasted into a run) is taken off one layer at a time.
    for (let i = 0; unmark && i < 5 && sel.rangeCount && rangeHoldsSensitive(sel.getRangeAt(0)); i++) document.execCommand("unlink");
    setInSensitive(!unmark);
    el.focus();
    sync();
  };

  // Enter inside a sensitive run stays inside it — "those lines" are marked
  // until the doctor turns the button off.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!sensitive || e.key !== "Enter" || e.shiftKey) return;
    const sel = window.getSelection();
    if (!ref.current || !sel?.anchorNode || !sensitiveRun(sel.anchorNode, ref.current)) return;
    e.preventDefault();
    document.execCommand("insertLineBreak");
    sync();
  };

  // ⚕️ Pasted or dropped into a sensitive run, text is put there by us, in a
  // mark of its own: left to Chrome it lands beside the mark, or ends it (see
  // lib/sensitivePaste.ts). Outside a run nothing changes. A native listener:
  // React's onBeforeInput is another event, without the input's type.
  useEffect(() => {
    const el = ref.current;
    if (!sensitive || !el) return;
    const onBeforeInput = (e: InputEvent) => {
      if ((e.inputType !== "insertFromPaste" && e.inputType !== "insertFromDrop") || !e.dataTransfer) return;
      const sel = window.getSelection();
      if (!sel?.rangeCount) return;
      const range = sel.getRangeAt(0);
      if (!el.contains(range.commonAncestorContainer)) return;
      const marked = sensitiveRun(range.startContainer, el) || sensitiveRun(range.endContainer, el)
        || (!range.collapsed && rangeIsSensitive(range, el));
      if (!marked) return;
      e.preventDefault();
      const html = inlinePaste(e.dataTransfer.getData("text/html"), e.dataTransfer.getData("text/plain"));
      if (!html) return;
      // Ends in a zero-width space with the caret before it, so that what is
      // typed next is inside the mark too (as in toggleSensitive).
      document.execCommand("insertHTML", false, `<a href="${SENSITIVE_HREF}">${html}\u200b</a>`);
      const at = sel.rangeCount ? sel.getRangeAt(0) : null;
      if (at?.startContainer.nodeType === 3 && at.startContainer.textContent?.[at.startOffset - 1] === "\u200b") {
        sel.collapse(at.startContainer, at.startOffset - 1);
      }
    };
    el.addEventListener("beforeinput", onBeforeInput);
    return () => el.removeEventListener("beforeinput", onBeforeInput);
  }, [sensitive]);

  const applyColor = (color: string) => {
    restoreSelection();
    document.execCommand("foreColor", false, color);
    sync();
  };

  // Upload an image to Cloudinary and insert it at the caret.
  const insertImage = (url: string) => {
    restoreSelection();
    document.execCommand("insertImage", false, url);
    ref.current?.querySelectorAll<HTMLImageElement>("img:not([data-rte])").forEach((img) => {
      img.setAttribute("data-rte", "1");
      img.style.maxWidth = "100%";
      img.style.height = "auto";
    });
    sync();
  };

  const onPickImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImgBusy(true);
    try {
      insertImage(await uploadImage(file));
    } catch (err) {
      tell({ title: "The image was not added.", body: err instanceof ApiError ? err.message : "Check your internet connection and try again." });
    } finally {
      setImgBusy(false);
    }
  };

  // Gradient text: wrap the selection in a span that clips a gradient to the
  // glyphs. (execCommand can't do gradients.)
  const applyGradient = (gradient: string) => {
    restoreSelection();
    const sel = window.getSelection();
    if (sel && sel.rangeCount && !sel.isCollapsed) {
      const range = sel.getRangeAt(0);
      const span = document.createElement("span");
      span.style.backgroundImage = gradient;
      span.style.backgroundClip = "text";
      const s = span.style as CSSStyleDeclaration & { webkitBackgroundClip?: string; webkitTextFillColor?: string };
      s.webkitBackgroundClip = "text";
      s.webkitTextFillColor = "transparent";
      span.style.color = "transparent";
      try {
        span.appendChild(range.extractContents());
        range.insertNode(span);
      } catch {
        /* selection spanned incompatible nodes — ignore */
      }
      sel.removeAllRanges();
    }
    sync();
  };

  // Alignment is applied to the content (not a container style) so it works
  // on an empty editor and keeps focus — fixes typed text being invisible.
  // Made again at every draw: made once, it would write to the first `onChange`.
  useImperativeHandle(handleRef, () => ({
    setAlign: (dir) => {
      ref.current?.focus();
      restoreSelection();
      document.execCommand(`justify${dir.charAt(0).toUpperCase()}${dir.slice(1)}`, false);
      sync();
    },
  }));

  return (
    <div style={{ border: `0.5px solid ${C.n[200]}`, borderRadius: 10, overflow: above ? "clip" : "hidden", background: C.n[0] }}>
      {/* Toolbar. With writing above the editor it stays in sight while the
          page under it scrolls (`clip`, not `hidden`, or it cannot stick). */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4, padding: 6, borderBottom: `0.5px solid ${C.n[200]}`, background: C.n[50], ...(above ? { position: "sticky" as const, top: -12, zIndex: 2 } : null) }}>
        <select
          onChange={(e) => { if (e.target.value) exec("fontName", e.target.value); e.target.selectedIndex = 0; }}
          defaultValue=""
          title="Font"
          style={{ ...selStyle, minWidth: 150 }}
        >
          <option value="" disabled>Font</option>
          {FONT_GROUPS.map((g) => (
            <optgroup key={g.group} label={g.group}>
              {g.fonts.map((f) => (
                <option key={f.label} value={f.value} style={{ fontFamily: f.value }}>{f.label}</option>
              ))}
            </optgroup>
          ))}
        </select>
        <select
          onChange={(e) => { if (e.target.value) setFontSize(e.target.value); e.target.selectedIndex = 0; }}
          defaultValue=""
          title="Font size"
          style={selStyle}
        >
          <option value="" disabled>Size</option>
          {["10px", "12px", "14px", "16px", "18px", "20px", "24px", "28px", "32px", "40px"].map((s) => (
            <option key={s} value={s}>{s.replace("px", "")}</option>
          ))}
        </select>
        <Sep />
        <Btn label="B" title="Bold" onClick={() => exec("bold")} style={{ fontWeight: 700 }} />
        <Btn label="I" title="Italic" onClick={() => exec("italic")} style={{ fontStyle: "italic" }} />
        <Btn label="U" title="Underline" onClick={() => exec("underline")} style={{ textDecoration: "underline" }} />
        <Sep />
        <ColorMenu onColor={applyColor} onGradient={applyGradient} onAutomatic={() => applyColor(C.n[900])} />
        {highlight && (
          <Btn
            label="Highlight"
            title="Highlight the selected text (press again to remove)"
            onClick={toggleHighlight}
            // The highlighter's own yellow, with paper ink on it: theme text
            // (light at night) vanished on the yellow (browser pass, 2026-10-15).
            style={{ background: HIGHLIGHT, color: PAPER.color }}
          />
        )}
        {sensitive && (
          <button
            title={inSensitive ? "Stop marking — what you type next is normal" : "Mark as sensitive information — select text, or press and start typing"}
            aria-pressed={inSensitive}
            onMouseDown={(e) => { e.preventDefault(); toggleSensitive(); }}
            style={{ ...btnStyle, border: `1px dashed #7E57C2`, color: "#4527A0", background: inSensitive ? "#D1C4E9" : "#EDE7F6", fontWeight: inSensitive ? 600 : 400 }}
          >
            🔒 Sensitive information
          </button>
        )}
        {toolbarExtra}
        {allowImages && <Sep />}
        {allowImages && <button
          title="Insert image"
          onMouseDown={(e) => { e.preventDefault(); saveSelection(); imageInputRef.current?.click(); }}
          disabled={imgBusy}
          style={{ ...btnStyle, opacity: imgBusy ? 0.6 : 1 }}
        >
          {imgBusy ? "…" : "🖼 Image"}
        </button>}
        {allowImages && <input ref={imageInputRef} type="file" accept={IMAGE_ACCEPT} style={{ display: "none" }} onChange={onPickImage} />}
      </div>

      {/* Read-only writing that shares this box (the personal note). */}
      {above}
      {/* Editable surface — paper in both modes (theme PAPER): the text colours
          offered above are for white paper, and this prints on it. */}
      <div style={{ position: "relative", background: surface }}>
        {empty && (
          <div style={{ position: "absolute", top: 12, left: 14, color: PAPER.muted, fontSize: 13, pointerEvents: "none" }}>
            {placeholder}
          </div>
        )}
        {sensitive && <style>{sensitiveCss(".rte-surface")}</style>}
        <div
          ref={ref}
          className="rte-surface"
          contentEditable
          suppressContentEditableWarning
          onKeyDown={onKeyDown}
          onInput={sync}
          onBlur={sync}
          onMouseUp={saveSelection}
          onKeyUp={saveSelection}
          style={{
            minHeight,
            padding: "12px 14px",
            fontSize: 13,
            lineHeight: 1.6,
            color: PAPER.color,
            outline: "none",
            fontFamily: "inherit",
          }}
        />
      </div>
      {below}
    </div>
  );
});

export default RichTextEditor;

function isBlank(html: string): boolean {
  return !html || html === "<br>" || html.replace(/<[^>]*>/g, "").replace(/ |&nbsp;|​/g, "").trim() === "";
}

const btnStyle: React.CSSProperties = {
  minWidth: 28,
  height: 28,
  padding: "0 8px",
  borderRadius: 6,
  border: `0.5px solid ${C.n[200]}`,
  background: C.n[0],
  color: C.n[800],
  fontSize: 12.5,
  cursor: "pointer",
  fontFamily: "inherit",
};
const selStyle: React.CSSProperties = { ...btnStyle, height: 28, padding: "0 6px" };

function Btn({ label, title, onClick, style }: { label: string; title: string; onClick: () => void; style?: React.CSSProperties }) {
  // onMouseDown + preventDefault keeps the selection in the editor when the
  // toolbar button is pressed (otherwise execCommand has nothing to act on).
  return (
    <button title={title} onMouseDown={(e) => { e.preventDefault(); onClick(); }} style={{ ...btnStyle, ...style }}>
      {label}
    </button>
  );
}

function Sep() {
  return <span style={{ width: 1, height: 18, background: C.n[200], margin: "0 2px" }} />;
}

// ── Color menu (mirrors Word's font-colour dropdown) ────────
// Office theme colors (top row of the Theme Colors grid).
const THEME = ["#FFFFFF", "#000000", "#E7E6E6", "#44546A", "#4472C4", "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47"];
const STANDARD = ["#C00000", "#FF0000", "#FFC000", "#FFFF00", "#92D050", "#00B050", "#00B0F0", "#0070C0", "#002060", "#7030A0"];

// Mix hex toward white (p>0) or black (p<0).
function shade(hex: string, p: number): string {
  const c = parseInt(hex.slice(1), 16);
  let r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
  if (p >= 0) {
    r = Math.round(r + (255 - r) * p);
    g = Math.round(g + (255 - g) * p);
    b = Math.round(b + (255 - b) * p);
  } else {
    const q = 1 + p;
    r = Math.round(r * q); g = Math.round(g * q); b = Math.round(b * q);
  }
  return "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
// 5 tint/shade variants per theme color, like Word's grid.
function shadesFor(hex: string): string[] {
  const lum = (parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16)) / 765;
  const steps = lum > 0.85 ? [-0.05, -0.15, -0.25, -0.35, -0.5] : [0.8, 0.6, 0.4, -0.25, -0.5];
  return steps.map((s) => shade(hex, s));
}
const SHADE_ROWS: string[][] = [0, 1, 2, 3, 4].map((i) => THEME.map((t) => shadesFor(t)[i]));

const GRADIENTS = [
  "linear-gradient(135deg,#000000,#7f7f7f)", "linear-gradient(135deg,#44546A,#8497B0)",
  "linear-gradient(135deg,#4472C4,#2e4a86)", "linear-gradient(135deg,#ED7D31,#9e5320)",
  "linear-gradient(135deg,#FFC000,#bf8f00)", "linear-gradient(135deg,#70AD47,#4a7330)",
  "linear-gradient(135deg,#5B9BD5,#2e5a8c)", "linear-gradient(135deg,#C00000,#7f0000)",
  "linear-gradient(135deg,#FF0000,#FFC000)", "linear-gradient(135deg,#00B050,#00B0F0)",
  "linear-gradient(135deg,#0070C0,#7030A0)", "linear-gradient(135deg,#7030A0,#FF00FF)",
  "linear-gradient(90deg,#4472C4,#70AD47)", "linear-gradient(90deg,#ED7D31,#FFC000)",
  "linear-gradient(90deg,#C00000,#7030A0)", "linear-gradient(90deg,#00B0F0,#0070C0)",
  "linear-gradient(45deg,#FF0000,#0070C0)", "linear-gradient(45deg,#FFC000,#70AD47)",
];

function ColorMenu({
  onColor,
  onGradient,
  onAutomatic,
}: {
  onColor: (c: string) => void;
  onGradient: (g: string) => void;
  onAutomatic: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const colorInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  // Wrap an action so it keeps the editor selection (preventDefault) and closes.
  const pick = (fn: () => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    fn();
    setOpen(false);
  };

  const eyedrop = async () => {
    const Ctor = (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper;
    if (!Ctor) {
      tell({ title: "The eyedropper is not available in this browser.", body: "Pick a colour from the list instead.", tone: "info" });
      return;
    }
    try {
      const res = await new Ctor().open();
      onColor(res.sRGBHex);
    } catch {
      /* cancelled */
    }
  };

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <button
        title="Font colour"
        onMouseDown={(e) => { e.preventDefault(); setOpen((o) => !o); }}
        style={{ ...btnStyle, display: "inline-flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 1, lineHeight: 1 }}
      >
        <span style={{ fontSize: 12.5, fontWeight: 600 }}>A</span>
        <span style={{ width: 16, height: 3, background: "#FF0000", borderRadius: 1 }} />
      </button>

      {/* Native picker kept outside the panel so it survives the menu closing. */}
      <input
        ref={colorInputRef}
        type="color"
        onChange={(e) => onColor(e.target.value)}
        style={{ position: "absolute", width: 0, height: 0, opacity: 0, pointerEvents: "none" }}
      />

      {open && (
        <div onMouseDown={(e) => e.preventDefault()} style={panelStyle}>
          <button onMouseDown={pick(onAutomatic)} style={menuRow}>
            <span style={{ width: 16, height: 16, background: "#000", borderRadius: 2, border: `1px solid ${C.n[300]}` }} />
            Automatic
          </button>

          <ColorGroup label="Theme Colors">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(10,1fr)", gap: 3 }}>
              {THEME.map((h) => <Swatch key={h} color={h} onPick={pick(() => onColor(h))} />)}
              {SHADE_ROWS.flat().map((h, i) => <Swatch key={`s${i}`} color={h} onPick={pick(() => onColor(h))} />)}
            </div>
          </ColorGroup>

          <ColorGroup label="Standard Colors">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(10,1fr)", gap: 3 }}>
              {STANDARD.map((h) => <Swatch key={h} color={h} onPick={pick(() => onColor(h))} />)}
            </div>
          </ColorGroup>

          <ColorGroup label="Gradient Fill">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(6,1fr)", gap: 4 }}>
              {GRADIENTS.map((g, i) => <Swatch key={i} gradient={g} onPick={pick(() => onGradient(g))} />)}
            </div>
          </ColorGroup>

          <div style={{ height: 1, background: C.n[200], margin: "8px 0" }} />

          <button onMouseDown={(e) => e.preventDefault()} style={menuRow}>
            <span>🌈</span> More Gradient Colors <span style={{ marginLeft: "auto", color: C.n[500] }}>›</span>
          </button>
          <button onMouseDown={pick(() => colorInputRef.current?.click())} style={menuRow}>
            <span>🎨</span> More Fill Colors…
          </button>
          <button onMouseDown={pick(eyedrop)} style={menuRow}>
            <span>🖊️</span> Eyedropper
          </button>
        </div>
      )}
    </div>
  );
}

function ColorGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ fontSize: 11, color: C.n[600], margin: "4px 2px 6px" }}>{label}</div>
      {children}
    </div>
  );
}

function Swatch({ color, gradient, onPick }: { color?: string; gradient?: string; onPick: (e: React.MouseEvent) => void }) {
  return (
    <button
      title={color ?? "Gradient"}
      onMouseDown={onPick}
      style={{
        width: "100%",
        height: gradient ? 20 : 15,
        padding: 0,
        border: `1px solid rgba(0,0,0,0.18)`,
        borderRadius: 2,
        cursor: "pointer",
        background: gradient ?? color,
      }}
    />
  );
}

const panelStyle: React.CSSProperties = {
  position: "absolute",
  top: "calc(100% + 4px)",
  left: 0,
  zIndex: 50,
  width: "min(250px, calc(100vw - 24px))",
  background: C.n[0],
  border: `0.5px solid ${C.n[200]}`,
  borderRadius: 10,
  boxShadow: shadowMenu,
  padding: 8,
};

const menuRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  width: "100%",
  padding: "7px 8px",
  border: "none",
  background: "transparent",
  borderRadius: 6,
  cursor: "pointer",
  fontSize: 12.5,
  color: C.n[800],
  fontFamily: "inherit",
  textAlign: "left",
};
