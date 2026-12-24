// @vitest-environment jsdom
// The Alignment boxes of Settings → Prescription reach the editor through its
// handle. Made once, the handle kept the FIRST `onChange` it was given, and an
// alignment pressed later was written to that one (found by ESLint, 2026-12-24).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import RichTextEditor, { type RichTextEditorHandle } from "./RichTextEditor";

const doc = document as unknown as { execCommand?: unknown };
const before = doc.execCommand;
beforeEach(() => { doc.execCommand = vi.fn(() => true); });
afterEach(() => { cleanup(); doc.execCommand = before; });

describe("RichTextEditor — the alignment handle", () => {
  it("tells the onChange of now, not the one it was first drawn with", () => {
    const first = vi.fn();
    const now = vi.fn();
    const ref = createRef<RichTextEditorHandle>();
    const { rerender } = render(<RichTextEditor ref={ref} value="<p>Header</p>" onChange={first} />);
    rerender(<RichTextEditor ref={ref} value="<p>Header</p>" onChange={now} />);
    act(() => ref.current?.setAlign("center"));
    expect(now).toHaveBeenCalledWith("<p>Header</p>");
    expect(first).not.toHaveBeenCalled();
  });
});
