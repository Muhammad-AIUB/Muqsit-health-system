// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "@/lib/api";

const accessLog = vi.fn();
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  patientsApi: { accessLog: (...a: unknown[]) => accessLog(...a) },
}));

import PatientAccessLog from "./PatientAccessLog";

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } })}>
      <PatientAccessLog patientId="p1" />
    </QueryClientProvider>,
  );
afterEach(() => { cleanup(); accessLog.mockReset(); });

describe("Patient settings → Access log", () => {
  it("shows who, when (dd/mm/yyyy, Bangladesh time) and the other practice", async () => {
    accessLog.mockResolvedValue([
      { id: "1", at: "2026-12-27T20:05:00.000Z", name: "Dr. Other", practice: "Dr. Other" },
      { id: "2", at: "2026-12-27T04:00:00.000Z", name: "Own Assistant", practice: null },
    ]);
    show();
    expect(await screen.findByText(/28\/12\/2026, 2:05/)).toBeTruthy();
    expect(screen.getByText("in the practice of Dr. Other")).toBeTruthy();
    expect(screen.getByText("Own Assistant")).toBeTruthy();
    expect(screen.getAllByText(/in the practice of/)).toHaveLength(1);
  });

  it("a log that could not be read is never shown as nobody having opened it", async () => {
    accessLog.mockRejectedValue(new ApiError(500, "boom"));
    show();
    expect(await screen.findByText("The access log could not be read")).toBeTruthy();
    expect(screen.queryByText("No openings recorded yet")).toBeNull();
  });

  it("tells someone who may not read it why, without asking again", async () => {
    accessLog.mockRejectedValue(new ApiError(403, "Only the patient's own doctor can see who opened this record."));
    show();
    expect(await screen.findByText(/Only the patient's own doctor/)).toBeTruthy();
    expect(accessLog).toHaveBeenCalledTimes(1);
  });
});
