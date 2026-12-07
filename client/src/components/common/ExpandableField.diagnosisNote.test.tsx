// @vitest-environment jsdom
//
// ⚕️ "Additional information" beside each Final diagnosis (physician, 07/12/2026:
// "DM er samne additional information a Uncontrolled likhsi, porer bar aita
// suggestion a dibe"). A dashed box on the right of each line, like Previous
// complaints; the Previous diagnosis panel shows what was last written beside a
// past diagnosis, and a ticked one brings it back. Opt-in: only Final diagnosis
// passes `lineNote`.

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ExpandableField from "./ExpandableField";

vi.mock("@/hooks/useFieldRecents", () => ({ useFieldRecents: () => ({ getRecents: () => [], addRecents: vi.fn() }) }));
vi.mock("@/hooks/useDoctorPhrases", () => ({ useDoctorPhrases: () => ({ phrases: [], refresh: vi.fn() }) }));
let canEdit = true;
vi.mock("@/context/MuqsitContext", () => ({ useMuqsit: () => ({ canEditLabel: () => canEdit, can: () => canEdit, currentPatientId: "A" }) }));

afterEach(() => { cleanup(); canEdit = true; });

const noteBox = (dx: string) => screen.getByLabelText(`Additional information for ${dx}`) as HTMLInputElement;

describe("ExpandableField — additional information beside each line", () => {
  it("draws a box with the placeholder beside every line, and reports what is typed", () => {
    const set = vi.fn();
    render(<ExpandableField label="Final diagnosis" items={["DM", "PUO"]} setItems={vi.fn()} inlineEdit
      lineNote={{ get: () => "", set, placeholder: "Additional information…" }} />);
    expect(screen.getAllByPlaceholderText("Additional information…")).toHaveLength(2);
    expect(screen.queryByPlaceholderText("write a note…")).toBeNull();
    fireEvent.change(noteBox("DM"), { target: { value: "Uncontrolled" } });
    expect(set).toHaveBeenCalledWith("DM", "Uncontrolled");
  });

  it("shows each line's own note, and leaves the diagnosis text untouched", () => {
    render(<ExpandableField label="Final diagnosis" items={["DM", "PUO"]} setItems={vi.fn()}
      lineNote={{ get: (d) => (d === "DM" ? "Uncontrolled" : ""), set: vi.fn(), placeholder: "Additional information…" }} />);
    expect(noteBox("DM").value).toBe("Uncontrolled");
    expect(noteBox("PUO").value).toBe("");
    expect(screen.getByText("DM").textContent).toBe("DM");
  });

  it("steps aside while the lines are being edited", () => {
    render(<ExpandableField label="Final diagnosis" items={["DM"]} setItems={vi.fn()} inlineEdit
      lineNote={{ get: () => "x", set: vi.fn(), placeholder: "Additional information…" }} />);
    fireEvent.click(screen.getByText("✎ Edit"));
    expect(screen.queryByLabelText("Additional information for DM")).toBeNull();
  });

  it("is read-only without the key: a written note shows, an empty box is not drawn", () => {
    canEdit = false;
    render(<ExpandableField label="Final diagnosis" items={["DM", "PUO"]} setItems={vi.fn()}
      lineNote={{ get: (d) => (d === "DM" ? "Uncontrolled" : ""), set: vi.fn(), placeholder: "Additional information…" }} />);
    expect(noteBox("DM").disabled).toBe(true);
    expect(screen.queryByLabelText("Additional information for PUO")).toBeNull();
  });

  it("a field that did not opt in has none", () => {
    render(<ExpandableField label="Chief complaints" items={["Fever"]} setItems={vi.fn()} inlineEdit />);
    expect(screen.queryByLabelText(/^Additional information for /)).toBeNull();
  });
});

describe("ExpandableField — past notes in the Previous diagnosis panel", () => {
  const openPopup = (onPickPrevious = vi.fn(), setItems = vi.fn()) => {
    render(<ExpandableField label="Final diagnosis" items={[]} setItems={setItems} inlineEdit
      previousItems={["DM", "PUO"]} previousNotes={{ dm: "Uncontrolled" }} onPickPrevious={onPickPrevious} />);
    fireEvent.click(screen.getByRole("button", { name: /^Add / }));
    return { onPickPrevious, setItems };
  };

  it("shows the note beside the diagnosis it was written for, matched by capitals and spacing only", () => {
    openPopup();
    expect(screen.getByTestId("pd-note-DM").textContent).toBe("Uncontrolled");
    expect(screen.queryByTestId("pd-note-PUO")).toBeNull();
  });

  it("a ticked diagnosis hands its name back on Done so its note can come with it", () => {
    const { onPickPrevious, setItems } = openPopup();
    fireEvent.click((screen.getByTestId("pd-DM").querySelector("input")) as HTMLInputElement);
    fireEvent.click(screen.getByText("Done"));
    expect(setItems).toHaveBeenCalledWith(["DM"]);
    expect(onPickPrevious).toHaveBeenCalledWith(["DM"]);
  });

  it("Cancel carries nothing", () => {
    const { onPickPrevious } = openPopup();
    fireEvent.click((screen.getByTestId("pd-DM").querySelector("input")) as HTMLInputElement);
    fireEvent.click(screen.getByText("Cancel"));
    expect(onPickPrevious).not.toHaveBeenCalled();
  });

  it("a diagnosis typed fresh is not a carried one", () => {
    const { onPickPrevious } = openPopup();
    fireEvent.change(screen.getByPlaceholderText(/Type final diagnosis/i), { target: { value: "GERD" } });
    fireEvent.click(screen.getByText("Done"));
    expect(onPickPrevious).not.toHaveBeenCalled();
  });
});
