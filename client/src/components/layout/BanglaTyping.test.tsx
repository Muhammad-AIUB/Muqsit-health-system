// @vitest-environment jsdom
//
// BAN / EN (physician's decision, 2026-09-23). The conversion rules are pinned
// in lib/banglaInput.test.ts; this pins the wiring that makes them safe:
// only fields that opt in are converted, every other field keeps typing
// English and says why, and a digit is never intercepted.

import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BanglaTyping, LanguageToggle, setKbdLang } from "./BanglaTyping";
import ExpandableField from "@/components/common/ExpandableField";
import { BANGLA_ATTR, BANGLA_FIELDS } from "@/lib/banglaInput";

vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/useFieldRecents", () => ({
  useFieldRecents: () => ({ getRecents: () => [], addRecents: vi.fn() }),
}));
vi.mock("@/hooks/useDoctorPhrases", () => ({
  useDoctorPhrases: () => ({ phrases: [], refresh: vi.fn() }),
}));
vi.mock("@/context/MuqsitContext", () => ({
  useMuqsit: () => ({ canEditLabel: () => true, can: () => true }),
}));

afterEach(() => {
  cleanup();
  try { window.localStorage.removeItem("mhs_kbd_lang:u1"); } catch { /* none */ }
  act(() => setKbdLang("en"));
});

// ⚕️ The switch never rewrites the ℞ pad (physician's decision, 2026-11-23,
// replacing 2026-10-14): the pad is always English and BAN changes only the
// printout (PrescriptionView; wording in lib/rxLanguage.test.ts).
describe("LanguageToggle — the switch never touches the ℞ pad", () => {
  it("pressing BAN or EN sets the mode and writes nothing to the pad", () => {
    render(<LanguageToggle />);
    fireEvent.click(screen.getByText("BAN"));
    expect(screen.getByText("BAN").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByText("EN"));
    expect(screen.getByText("EN").getAttribute("aria-pressed")).toBe("true");
  });

  it("restoring a remembered BAN sets the mode only", () => {
    window.localStorage.setItem("mhs_kbd_lang:u1", "bn");
    render(<LanguageToggle />);
    expect(screen.getByText("BAN").getAttribute("aria-pressed")).toBe("true");
  });
});

// A controlled box, the way every field in the app holds its text.
function Box({ bangla, onValue }: { bangla?: boolean; onValue?: (v: string) => void }) {
  const [v, setV] = useState("");
  return (
    <input
      data-testid="box"
      {...(bangla ? BANGLA_ATTR : {})}
      value={v}
      onChange={(e) => { setV(e.target.value); onValue?.(e.target.value); }}
    />
  );
}

const typeKeys = (el: HTMLElement, keys: string) => {
  for (const key of keys) fireEvent.keyDown(el, { key });
};

describe("BanglaTyping", () => {
  it("types Bangla into a field that opted in, through the field's own onChange", () => {
    const onValue = vi.fn();
    render(<><BanglaTyping /><Box bangla onValue={onValue} /></>);
    act(() => setKbdLang("bn"));
    const box = screen.getByTestId("box") as HTMLInputElement;
    box.focus();
    typeKeys(box, "khabar");
    expect(box.value).toBe("খাবার");
    expect(onValue).toHaveBeenLastCalledWith("খাবার");
  });

  it("does nothing in EN mode", () => {
    render(<><BanglaTyping /><Box bangla /></>);
    const box = screen.getByTestId("box") as HTMLInputElement;
    box.focus();
    const ev = fireEvent.keyDown(box, { key: "k" });
    expect(ev).toBe(true); // not prevented — the browser types "k"
    expect(box.value).toBe("");
  });

  it("⚕️ never intercepts a digit, so a dose is typed exactly as keyed", () => {
    render(<><BanglaTyping /><Box bangla /></>);
    act(() => setKbdLang("bn"));
    const box = screen.getByTestId("box");
    box.focus();
    for (const key of "0123456789+./") {
      expect(fireEvent.keyDown(box, { key })).toBe(true);
    }
  });

  it("leaves every other field in English and says so, once", () => {
    render(<><BanglaTyping /><Box /></>);
    act(() => setKbdLang("bn"));
    const box = screen.getByTestId("box") as HTMLInputElement;
    box.focus();
    expect(fireEvent.keyDown(box, { key: "a" })).toBe(true); // typed as English
    expect(box.value).toBe("");
    expect(screen.getByRole("status").textContent).toMatch(/Bangla typing is not allowed in this field/);
  });

  it("shows no notice in EN mode", () => {
    render(<><BanglaTyping /><Box /></>);
    const box = screen.getByTestId("box");
    box.focus();
    fireEvent.keyDown(box, { key: "a" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("an opted-in list field adds the Bangla line on Enter", () => {
    const setItems = vi.fn();
    render(<><BanglaTyping /><ExpandableField label="Advice" items={[]} setItems={setItems} bangla /></>);
    act(() => setKbdLang("bn"));
    fireEvent.click(screen.getByRole("button", { name: /^Add / }));
    const input = screen.getByPlaceholderText(/Type advice/) as HTMLInputElement;
    input.focus();
    typeKeys(input, "beshi");
    // The space is not ours: the handler lets it through and the browser types
    // it. jsdom types nothing on keydown, so add it the way the browser would.
    expect(fireEvent.keyDown(input, { key: " " })).toBe(true);
    fireEvent.change(input, { target: { value: input.value + " " } });
    typeKeys(input, "pani");
    expect(input.value).toBe("বেশি পানি");
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(screen.getByText("Done"));
    expect(setItems).toHaveBeenCalledWith(["বেশি পানি"]);
  });

  it("a list field that did not opt in carries no Bangla marker", () => {
    render(<ExpandableField label="History" items={[]} setItems={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Add / }));
    expect(screen.getByPlaceholderText(/Type history/).getAttribute("data-bangla")).toBeNull();
  });

  // Physician, 07/12/2026: "Bangla only in dose, duration, food and advice" —
  // dose / food / duration are printed in Bangla (rxLanguage.test.ts), never
  // typed in it, so Advice is the one typing field.
  it("opens exactly the field the physician named: Advice", () => {
    expect([...BANGLA_FIELDS]).toEqual(["Advice"]);
  });

  it.each(["Chief complaints", "Previous complaints", "Note", "Plan"])(
    "%s types what the doctor keys in BAN mode — no Bangla marker, English typed with the notice",
    (label) => {
      expect(BANGLA_FIELDS.includes(label)).toBe(false);
      const setItems = vi.fn();
      // LeftColumn passes `bangla={BANGLA_FIELDS.includes(label)}`.
      render(<><BanglaTyping /><ExpandableField label={label} items={[]} setItems={setItems} bangla={BANGLA_FIELDS.includes(label)} /></>);
      act(() => setKbdLang("bn"));
      fireEvent.click(screen.getByRole("button", { name: /^Add / }));
      const input = screen.getAllByRole("textbox")[0] as HTMLInputElement;
      expect(input.getAttribute("data-bangla")).toBeNull();
      input.focus();
      expect(fireEvent.keyDown(input, { key: "a" })).toBe(true); // left to the browser: English
      expect(input.value).toBe("");
      expect(screen.getByRole("status").textContent).toMatch(/Bangla typing is not allowed in this field/);
    },
  );
});
