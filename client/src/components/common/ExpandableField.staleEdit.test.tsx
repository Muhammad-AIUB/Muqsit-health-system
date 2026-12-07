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
