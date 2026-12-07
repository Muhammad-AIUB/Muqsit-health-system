// @vitest-environment jsdom
//
// ⚕️ "Additional information" beside a Final diagnosis follows its line ONLY
// when the doctor corrects that line's text in place (✎ Edit beside the field).
// Independent review, 08/12/2026: the first version re-keyed notes on EVERY
// change that kept the number of lines, so removing one diagnosis in the popup
// and adding another moved "Uncontrolled" from DM onto PUO and HTN — printed on
// the legal sheet beside diagnoses it was never written for.

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { encodeFdn, noteFor } from "@/lib/finalDiagnosisNotes";

const store = vi.hoisted(() => {
  const s = {
    leftFields: [] as { label: string; items: string[]; set: (v: unknown) => void }[],
    allFieldValues: "",
    setShowInvPopup: () => {},
    setShowOePopup: () => {},
    invImages: {},
    canEditLabel: () => true,
    can: () => true,
    hiddenInvestigation: [],
    setHiddenInvestigation: () => {},
    hideDrugHistory: false,
    setHideDrugHistory: () => {},
    savedDrugAdvice: [] as unknown[],
    finalDiagnosisNotes: [] as string[],
    setFinalDiagnosisNotes: (u: string[] | ((p: string[]) => string[])) => {
      s.finalDiagnosisNotes = typeof u === "function" ? u(s.finalDiagnosisNotes) : u;
    },
    rxAdviceOff: [] as string[],
    setRxAdviceOff: () => {},
    currentPatientId: "A",
  };
  return s;
});
vi.mock("@/context/MuqsitContext", () => ({ useMuqsit: () => store }));
vi.mock("@/hooks/useActivity", () => ({ useActivityLog: () => vi.fn() }));
const previous = vi.hoisted(() => ({ items: [] as string[], notes: {} as Record<string, string> }));
vi.mock("@/hooks/usePreviousDiagnoses", () => ({ usePreviousDiagnoses: () => previous }));
vi.mock("@/hooks/useFieldRecents", () => ({ useFieldRecents: () => ({ getRecents: () => [], addRecents: vi.fn() }) }));
vi.mock("@/hooks/useDoctorPhrases", () => ({ useDoctorPhrases: () => ({ phrases: [], refresh: vi.fn() }) }));
vi.mock("@/hooks/useDrugAdvice", () => ({ useSaveDrugAdvice: () => ({ mutateAsync: vi.fn(), isPending: false }) }));
vi.mock("@/components/prescription/PersonalNote", () => ({ PersonalNoteSection: () => null }));

import LeftColumn from "./LeftColumn";

afterEach(() => {
  cleanup();
  store.finalDiagnosisNotes = [];
  previous.items = [];
  previous.notes = {};
});

const setUp = (items: string[], notes: string[]) => {
  const set = vi.fn();
  store.leftFields = [{ label: "Final diagnosis", items, set }];
  store.finalDiagnosisNotes = notes;
  render(<LeftColumn />);
  return set;
};

describe("LeftColumn — a Final diagnosis note never moves to another line", () => {
  it("removing one diagnosis in the popup and adding another moves no note", () => {
    const set = setUp(["DM", "PUO"], [encodeFdn("DM", "Uncontrolled")]);
    fireEvent.click(screen.getByRole("button", { name: /^Add / }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "✎ Edit" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove from selection: DM" }));
    fireEvent.change(within(dialog).getByPlaceholderText(/Type final diagnosis/i), { target: { value: "HTN" } });
    fireEvent.click(within(dialog).getByText("Done"));
    expect(set).toHaveBeenCalledWith(["PUO", "HTN"]);
    expect(noteFor(store.finalDiagnosisNotes, "PUO")).toBe("");
    expect(noteFor(store.finalDiagnosisNotes, "HTN")).toBe("");
    // Not lost either: Undo / adding DM back finds it.
    expect(noteFor(store.finalDiagnosisNotes, "DM")).toBe("Uncontrolled");
  });

  it("a line corrected in place with ✎ Edit keeps its note", () => {
    const set = setUp(["DM", "PUO"], [encodeFdn("DM", "Uncontrolled")]);
    fireEvent.click(screen.getByRole("button", { name: "✎ Edit" }));
    const box = screen.getByTestId("edit-0");
    fireEvent.change(box, { target: { value: "T2DM" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(set).toHaveBeenCalledWith(["T2DM", "PUO"]);
    expect(noteFor(store.finalDiagnosisNotes, "T2DM")).toBe("Uncontrolled");
    expect(noteFor(store.finalDiagnosisNotes, "PUO")).toBe("");
  });
});

describe("LeftColumn — a past note comes only with a TICKED past diagnosis", () => {
  it("ticking DM in Previous diagnosis brings its note", () => {
    previous.items = ["DM"];
    previous.notes = { dm: "Uncontrolled" };
    setUp([], []);
    fireEvent.click(screen.getByRole("button", { name: /^Add / }));
    fireEvent.click(screen.getByTestId("pd-DM").querySelector("input") as HTMLInputElement);
    fireEvent.click(screen.getByText("Done"));
    expect(noteFor(store.finalDiagnosisNotes, "DM")).toBe("Uncontrolled");
  });

  it("a ticked one taken off again and then typed by hand brings no note", () => {
    previous.items = ["DM"];
    previous.notes = { dm: "Uncontrolled" };
    setUp([], []);
    fireEvent.click(screen.getByRole("button", { name: /^Add / }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(screen.getByTestId("pd-DM").querySelector("input") as HTMLInputElement);
    fireEvent.click(within(dialog).getByRole("button", { name: "✎ Edit" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove from selection: DM" }));
    fireEvent.change(within(dialog).getByPlaceholderText(/Type final diagnosis/i), { target: { value: "DM" } });
    fireEvent.click(within(dialog).getByText("Done"));
    expect(noteFor(store.finalDiagnosisNotes, "DM")).toBe("");
  });

  it("typing a diagnosis that is also a past one brings no note", () => {
    previous.items = ["DM"];
    previous.notes = { dm: "Uncontrolled" };
    setUp([], []);
    fireEvent.click(screen.getByRole("button", { name: /^Add / }));
    fireEvent.change(screen.getByPlaceholderText(/Type final diagnosis/i), { target: { value: "DM" } });
    fireEvent.click(screen.getByText("Done"));
    expect(noteFor(store.finalDiagnosisNotes, "DM")).toBe("");
  });
});
