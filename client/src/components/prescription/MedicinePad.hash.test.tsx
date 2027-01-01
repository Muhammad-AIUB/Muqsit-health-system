// @vitest-environment jsdom
//
// `#` writing on the ℞ pad (physician's sheet, 30/12/2026): `#para` offers
// generics, `#<generic>#<company>` that generic's brands of that company.

import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import MedicinePad, { type Row } from "./MedicinePad";

const calls = vi.hoisted(() => ({ medicine: [] as string[], habits: [] as string[], generics: [] as string[], brands: [] as string[][], fail: false }));
vi.mock("@/hooks/useMedicineSearch", () => ({ useMedicineSearch: (q: string) => { calls.medicine.push(q); return { results: [] }; } }));
vi.mock("@/hooks/useRxHabits", () => ({ useRxHabits: (q: string) => { calls.habits.push(q); return { groups: [], refresh: vi.fn() }; } }));
vi.mock("@/hooks/useDoctorPhrases", () => ({ useDoctorPhrases: () => ({ phrases: [], refresh: vi.fn() }) }));
vi.mock("@/lib/api", () => ({
  rxHabitsApi: { setFlags: vi.fn() },
  medicinesApi: {
    generics: vi.fn(async (q: string) => { calls.generics.push(q); if (calls.fail) throw new Error("offline"); return ["Paracetamol", "Paracetamol+ Caffeine"]; }),
    brands: vi.fn(async (generic: string, company: string) => {
      calls.brands.push([generic, company]);
      return [{ id: "1", brandName: "Napa", genericName: "Paracetamol", dosageForm: "Tablet", strength: "500 mg", company: "Beximco", priceRaw: null }];
    }),
  },
}));

afterEach(() => { cleanup(); calls.medicine = []; calls.habits = []; calls.generics = []; calls.brands = []; calls.fail = false; });

let now: Row[] = [];
const blank = (): Row => ({ drug: "", dose: "", food: "", duration: "", checked: true, isMedicine: false, continuation: false });
function Pad() {
  const [rows, setRows] = useState<Row[]>([blank()]);
  now = rows;
  return <MedicinePad rows={rows} setRows={setRows} showCheck={false} showHabits />;
}
const box = () => document.querySelector<HTMLInputElement>('[data-rx-row="0"] input')!;
const type = async (text: string) => {
  fireEvent.focus(box());
  fireEvent.change(box(), { target: { value: text } });
  await act(async () => { await new Promise((r) => setTimeout(r, 350)); });
};
const option = (name: RegExp) => screen.getByRole("button", { name });

describe("MedicinePad — # writing", () => {
  it("#para offers generics, and no brand search or learned line is asked for", async () => {
    render(<Pad />);
    await type("#para");
    expect(calls.generics).toEqual(["para"]);
    expect(option(/^Paracetamol\+ Caffeine$/)).toBeTruthy();
    expect(calls.medicine.at(-1)).toBe("");
    expect(calls.habits.at(-1)).toBe("");
  });

  it("choosing a generic writes it after the #, still a note, and says what to type next", async () => {
    render(<Pad />);
    await type("#para");
    fireEvent.mouseDown(option(/^Paracetamol$/));
    expect(now[0]).toMatchObject({ drug: "#Paracetamol", isMedicine: false });
    await type("#Paracetamol");
    expect(screen.getByText(/type # and the company/i)).toBeTruthy();
  });

  it("⚕️ #generic#company lists the brands, and choosing one writes an ordinary medicine line", async () => {
    render(<Pad />);
    await type("#Paracetamol#bex");
    expect(calls.brands).toEqual([["Paracetamol", "bex"]]);
    fireEvent.mouseDown(option(/Tablet\. Napa 500 mg/));
    expect(now[0]).toMatchObject({ drug: "Tablet. Napa 500 mg", generic: "Paracetamol", isMedicine: true });
  });

  it("a search that failed says so, and is not shown as no such medicine", async () => {
    calls.fail = true;
    render(<Pad />);
    await type("#para");
    expect(screen.getByText(/could not be searched/i)).toBeTruthy();
    expect(screen.queryByText(/No generic/)).toBeNull();
  });

  it("a line without # is searched as before", async () => {
    render(<Pad />);
    await type("napa");
    expect(calls.medicine.at(-1)).toBe("napa");
    expect(calls.generics).toEqual([]);
  });
});
