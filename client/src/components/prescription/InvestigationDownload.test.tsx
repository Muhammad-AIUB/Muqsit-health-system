// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as XLSX from "xlsx";
import type { InvFinding } from "@/lib/investigationSummary";

vi.mock("@/context/MuqsitContext", () => ({
  useMuqsit: () => ({ ptName: "Test Patient", ptAge: "40", ptGender: "Male", ptWeight: "60", ptPhone: "", ptAddress: "", ptInfo: {} }),
}));
const { tell, writeFile } = vi.hoisted(() => ({ tell: vi.fn(), writeFile: vi.fn() }));
vi.mock("@/lib/dialogs", () => ({ tell }));
vi.mock("xlsx", async (original) => ({ ...(await original<typeof import("xlsx")>()), writeFile }));

import InvestigationDownload from "./InvestigationDownload";

const findings = [
  { date: "02/03/2026", category: "Blood", test: "Test B", value: "7.25 unit" },
  { date: "01/02/2026", category: "Blood", test: "Test A", value: "<0.5" },
  { date: "02/03/2026", category: "Blood", test: "Test A", value: "1,200" },
] as InvFinding[];

beforeEach(() => { tell.mockReset(); writeFile.mockReset(); });
afterEach(cleanup);

it("⚕️ the Excel file holds every finding as it was entered, under its own date", async () => {
  render(<InvestigationDownload findings={findings} onClose={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Excel" }));
  await waitFor(() => expect(writeFile).toHaveBeenCalledTimes(1));
  const [wb, name] = writeFile.mock.calls[0];
  expect(name).toBe("Investigations_Test_Patient.xlsx");
  const rows = XLSX.utils.sheet_to_json(wb.Sheets.Investigations, { header: 1, blankrows: true }) as string[][];
  expect(rows[1].slice(0, 3)).toEqual(["Test Patient", "40", "Male"]);
  expect(rows.slice(4)).toEqual([
    ["", "01/02/2026", "02/03/2026"],
    ["Test B", "", "7.25 unit"],
    ["Test A", "<0.5", "1,200"],
  ]);
});

it("two quick presses make one file, and the button comes back", async () => {
  render(<InvestigationDownload findings={findings} onClose={() => {}} />);
  const button = screen.getByRole("button", { name: "Excel" });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect((screen.getByRole("button", { name: "Excel" }) as HTMLButtonElement).disabled).toBe(false));
  expect(writeFile).toHaveBeenCalledTimes(1);
});

it("a file that could not be made is said, and can be asked for again", async () => {
  writeFile.mockImplementationOnce(() => { throw new Error("ChunkLoadError"); });
  render(<InvestigationDownload findings={findings} onClose={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Excel" }));
  await waitFor(() => expect(tell).toHaveBeenCalledTimes(1));
  expect(tell.mock.calls[0][0].title).toBe("The Excel file could not be made.");
  fireEvent.click(await screen.findByRole("button", { name: "Excel" }));
  await waitFor(() => expect(writeFile).toHaveBeenCalledTimes(2));
  expect(tell).toHaveBeenCalledTimes(1);
});
