// @vitest-environment jsdom
//
// ⚕️ ✎ Edit's boxes are a copy of the list taken when they opened. The list can
// change under them: another device's state arrives through the mirror, or the
// mirror opens another patient. Independent review, 08/12/2026: Enter then
// wrote the OLD list back by position — a line the other device removed came
// back, the last line was dropped, and the Final diagnosis note of one line
// was moved onto another ("DM — Stage 2"). A correction is now applied to the
// line it was typed over, found by its text in the list as it is NOW; a line
// that is gone takes no correction; a patient switch closes the boxes.

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ExpandableField from "./ExpandableField";

vi.mock("@/hooks/useFieldRecents", () => ({ useFieldRecents: () => ({ getRecents: () => [], addRecents: vi.fn() }) }));
vi.mock("@/hooks/useDoctorPhrases", () => ({ useDoctorPhrases: () => ({ phrases: [], refresh: vi.fn() }) }));
const ctx = vi.hoisted(() => ({ patient: "A" }));
vi.mock("@/context/MuqsitContext", () => ({ useMuqsit: () => ({ canEditLabel: () => true, can: () => true, currentPatientId: ctx.patient }) }));

afterEach(() => { cleanup(); ctx.patient = "A"; });

const field = (items: string[], setItems = vi.fn(), onCorrect = vi.fn()) => (
  <ExpandableField label="Final diagnosis" items={items} setItems={setItems} inlineEdit removable onCorrect={onCorrect} />
);

describe("ExpandableField — ✎ Edit when the list changed under the open boxes", () => {
  it("Enter with nothing typed writes nothing back", () => {
    const setItems = vi.fn(); const onCorrect = vi.fn();
    const r = render(field(["DM", "HTN", "PUO"], setItems, onCorrect));
    fireEvent.click(screen.getByText("✎ Edit"));
    r.rerender(field(["HTN", "PUO"], setItems, onCorrect)); // another device took DM off
    fireEvent.keyDown(screen.getByTestId("edit-0"), { key: "Enter" });
    expect(setItems).not.toHaveBeenCalled();
    expect(onCorrect).not.toHaveBeenCalled();
  });

  it("a correction lands on the line it was typed over, found by its text", () => {
    const setItems = vi.fn(); const onCorrect = vi.fn();
    const r = render(field(["DM", "HTN", "PUO"], setItems, onCorrect));
    fireEvent.click(screen.getByText("✎ Edit"));
    fireEvent.change(screen.getByTestId("edit-1"), { target: { value: "Hypertension" } });
    r.rerender(field(["HTN", "PUO"], setItems, onCorrect));
    fireEvent.keyDown(screen.getByTestId("edit-0"), { key: "Enter" });
    expect(setItems).toHaveBeenCalledWith(["Hypertension", "PUO"]);
    expect(onCorrect).toHaveBeenCalledWith(["HTN", "PUO"], ["Hypertension", "PUO"]);
  });

  // ⚕️ Third review, 08/12/2026: the rows were keyed by position, so the input
  // the doctor was typing in stayed focused while it took the NEXT line's text,
  // and what was typed next went onto that line ("PUOion").
  it("the box being typed in keeps its line and the caret when a line above it goes", () => {
    const setItems = vi.fn(); const onCorrect = vi.fn();
    const r = render(field(["DM", "HTN", "PUO"], setItems, onCorrect));
    fireEvent.click(screen.getByText("✎ Edit"));
    const box = screen.getByTestId("edit-1") as HTMLInputElement;
    box.focus();
    fireEvent.change(box, { target: { value: "Hypertens" } });
    r.rerender(field(["HTN", "PUO"], setItems, onCorrect));
    // What the doctor SEES right after the change: each box beside its own line.
    expect((screen.getByTestId("edit-0") as HTMLInputElement).value).toBe("Hypertens");
    expect((screen.getByTestId("edit-1") as HTMLInputElement).value).toBe("PUO");
    const focused = document.activeElement as HTMLInputElement;
    expect(focused.value).toBe("Hypertens");
    fireEvent.change(focused, { target: { value: "Hypertension" } });
    fireEvent.keyDown(focused, { key: "Enter" });
    expect(setItems).toHaveBeenLastCalledWith(["Hypertension", "PUO"]);
    expect(onCorrect).toHaveBeenCalledWith(["HTN", "PUO"], ["Hypertension", "PUO"]);
  });

  it("the LAST box keeps the caret too when a line above it goes (keys worked out in the same render)", () => {
    const setItems = vi.fn(); const onCorrect = vi.fn();
    const r = render(field(["DM", "HTN", "PUO"], setItems, onCorrect));
    fireEvent.click(screen.getByText("✎ Edit"));
    const box = screen.getByTestId("edit-2") as HTMLInputElement;
    box.focus();
    fireEvent.change(box, { target: { value: "Pyrexia" } });
    r.rerender(field(["HTN", "PUO"], setItems, onCorrect));
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe("Pyrexia");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(setItems).toHaveBeenLastCalledWith(["HTN", "Pyrexia"]);
  });

  it("a line that arrives above the box being typed in leaves the caret on its line", () => {
    const setItems = vi.fn(); const onCorrect = vi.fn();
    const r = render(field(["HTN"], setItems, onCorrect));
    fireEvent.click(screen.getByText("✎ Edit"));
    const box = screen.getByTestId("edit-0") as HTMLInputElement;
    box.focus();
    fireEvent.change(box, { target: { value: "Hypertension" } });
    r.rerender(field(["DM", "HTN"], setItems, onCorrect));
    expect((screen.getByTestId("edit-0") as HTMLInputElement).value).toBe("DM");
    expect((document.activeElement as HTMLInputElement).value).toBe("Hypertension");
    fireEvent.keyDown(document.activeElement as HTMLInputElement, { key: "Enter" });
    expect(setItems).toHaveBeenLastCalledWith(["DM", "Hypertension"]);
  });

  // `autoFocus` names the BOX that takes the caret at opening (its id), not a
  // place. ✎ Edit gives it to the first box; here the doctor then moves to the
  // second. A line arriving at the top mounts a new box at place 0 — keyed by
  // place, that new box would take the caret from the line being typed in.
  it("a box that arrives at the opening box's place never takes the caret", () => {
    const setItems = vi.fn(); const onCorrect = vi.fn();
    const r = render(field(["DM", "HTN"], setItems, onCorrect));
    fireEvent.click(screen.getByText("✎ Edit"));
    expect(document.activeElement).toBe(screen.getByTestId("edit-0")); // the opening box: DM's
    const box = screen.getByTestId("edit-1") as HTMLInputElement;     // HTN's
    box.focus();
    fireEvent.change(box, { target: { value: "Hypertens" } });
    r.rerender(field(["PUO", "DM", "HTN"], setItems, onCorrect));    // another device added PUO on top
    expect((screen.getByTestId("edit-0") as HTMLInputElement).value).toBe("PUO");
    expect(document.activeElement).toBe(box);
    expect(screen.getByTestId("edit-2")).toBe(box);
    fireEvent.change(box, { target: { value: "Hypertension" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(setItems).toHaveBeenLastCalledWith(["PUO", "DM", "Hypertension"]);
    expect(onCorrect).toHaveBeenCalledWith(["PUO", "DM", "HTN"], ["PUO", "DM", "Hypertension"]);
  });

  it("double-click on a line opens ✎ Edit with the caret in THAT line's box", () => {
    render(field(["DM", "HTN", "PUO"]));
    fireEvent.doubleClick(screen.getByText("HTN"));
    expect(document.activeElement).toBe(screen.getByTestId("edit-1"));
  });

  it("the lines reordered from another device: the box being typed in moves with its line, caret and all", () => {
    const setItems = vi.fn(); const onCorrect = vi.fn();
    const r = render(field(["DM", "HTN", "PUO"], setItems, onCorrect));
    fireEvent.click(screen.getByText("✎ Edit"));
    const box = screen.getByTestId("edit-1") as HTMLInputElement; // HTN's
    box.focus();
    fireEvent.change(box, { target: { value: "Hypertens" } });
    // PUO to the top: React MOVES the DOM node of HTN's box (and DM's) to keep
    // the keyed order, so the box being typed in is really carried.
    r.rerender(field(["PUO", "DM", "HTN"], setItems, onCorrect));
    expect((screen.getByTestId("edit-0") as HTMLInputElement).value).toBe("PUO");
    expect((screen.getByTestId("edit-1") as HTMLInputElement).value).toBe("DM");
    expect(screen.getByTestId("edit-2")).toBe(box);
    expect(box.value).toBe("Hypertens");
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(setItems).toHaveBeenLastCalledWith(["PUO", "DM", "Hypertens"]);
    expect(onCorrect).toHaveBeenCalledWith(["PUO", "DM", "HTN"], ["PUO", "DM", "Hypertens"]);
  });

  it("a correction typed over a line that is gone is not applied to another", () => {
    const setItems = vi.fn(); const onCorrect = vi.fn();
    const r = render(field(["DM", "HTN"], setItems, onCorrect));
    fireEvent.click(screen.getByText("✎ Edit"));
    fireEvent.change(screen.getByTestId("edit-0"), { target: { value: "T2DM" } });
    r.rerender(field(["HTN"], setItems, onCorrect));
    fireEvent.keyDown(screen.getByTestId("edit-0"), { key: "Enter" });
    expect(setItems).not.toHaveBeenCalled();
    expect(onCorrect).not.toHaveBeenCalled();
  });

  it("another patient closes the boxes: nothing of the last patient is written", () => {
    const setItems = vi.fn(); const onCorrect = vi.fn();
    const r = render(field(["DM", "HTN"], setItems, onCorrect));
    fireEvent.click(screen.getByText("✎ Edit"));
    fireEvent.change(screen.getByTestId("edit-0"), { target: { value: "T2DM" } });
    ctx.patient = "B";
    r.rerender(field(["Asthma"], setItems, onCorrect));
    expect(screen.queryByTestId("edit-0")).toBeNull();
    expect(setItems).not.toHaveBeenCalled();
  });

  it("another patient closes the + popup: its Done cannot write the last patient's list", () => {
    const setItems = vi.fn();
    const r = render(field(["DM"], setItems));
    fireEvent.click(screen.getByRole("button", { name: /^Add / }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    ctx.patient = "B";
    r.rerender(field(["Asthma"], setItems));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(setItems).not.toHaveBeenCalled();
  });

  it("✕ on one line while the boxes are open keeps the corrections typed in the others", () => {
    const setItems = vi.fn(); const onCorrect = vi.fn();
    const r = render(field(["DM", "HTN", "PUO"], setItems, onCorrect));
    fireEvent.click(screen.getByText("✎ Edit"));
    fireEvent.change(screen.getByTestId("edit-2"), { target: { value: "Fever" } });
    fireEvent.click(screen.getByRole("button", { name: 'Remove "HTN"' }));
    // The store answers the removal with the shorter list.
    const removal = setItems.mock.calls[0][0] as (p: string[]) => string[];
    r.rerender(field(removal(["DM", "HTN", "PUO"]), setItems, onCorrect));
    fireEvent.keyDown(screen.getByTestId("edit-1"), { key: "Enter" });
    expect(setItems).toHaveBeenLastCalledWith(["DM", "Fever"]);
    expect(onCorrect).toHaveBeenCalledWith(["DM", "PUO"], ["DM", "Fever"]);
  });

  it("unchanged list: a correction still lands by position as before", () => {
    const setItems = vi.fn(); const onCorrect = vi.fn();
    render(field(["DM", "DM"], setItems, onCorrect));
    fireEvent.click(screen.getByText("✎ Edit"));
    fireEvent.change(screen.getByTestId("edit-1"), { target: { value: "T2DM" } });
    fireEvent.keyDown(screen.getByTestId("edit-1"), { key: "Enter" });
    expect(setItems).toHaveBeenCalledWith(["DM", "T2DM"]);
    expect(onCorrect).toHaveBeenCalledWith(["DM", "DM"], ["DM", "T2DM"]);
  });
});
