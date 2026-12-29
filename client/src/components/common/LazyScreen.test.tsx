// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { lazyModule } from "@/lib/lazyModule";
import LazyScreen from "./LazyScreen";

const Opd = ({ mobile }: { mobile?: boolean }) => <div>The queue{mobile ? " on a phone" : ""}</div>;
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const draw = (fetchIt: () => Promise<ComponentType<{ mobile?: boolean }>>) => {
  const code = lazyModule(fetchIt);
  return render(
    <div>
      <textarea aria-label="Editor" defaultValue="half written" />
      <LazyScreen code={code} name="OPD" screenProps={{ mobile: true }} />
    </div>,
  );
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("LazyScreen", () => {
  it("says it is opening, then draws the screen with its props", async () => {
    draw(async () => Opd);
    expect(screen.getByRole("status").textContent).toBe("Opening OPD…");
    await tick(0);
    expect(screen.getByText("The queue on a phone")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("a screen already here is drawn at once, with no flash of “Opening…”", async () => {
    const code = lazyModule(async () => Opd);
    await code.load();
    render(<LazyScreen code={code} name="OPD" screenProps={{}} />);
    expect(screen.getByText("The queue")).toBeTruthy();
  });

  it("a request lost once is asked for again quietly", async () => {
    draw(vi.fn().mockRejectedValueOnce(new Error("lost")).mockResolvedValue(Opd));
    await tick(500);
    expect(screen.queryByRole("alert")).toBeNull();
    await tick(1_000);
    expect(screen.getByText("The queue on a phone")).toBeTruthy();
  });

  it("⚕️ a screen that cannot be fetched fails in its own place: what is being written stays, and Try again opens it", async () => {
    let online = false;
    draw(async () => { if (!online) throw new Error("ChunkLoadError"); return Opd; });
    await tick(5_000);
    expect(screen.getByRole("alert").textContent).toContain("Could not open OPD.");
    expect(screen.getByRole("alert").textContent).not.toContain("ChunkLoadError");
    expect((screen.getByLabelText("Editor") as HTMLTextAreaElement).value).toBe("half written");
    online = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await tick(0);
    expect(screen.getByText("The queue on a phone")).toBeTruthy();
  });

  it("opens by itself when the connection comes back", async () => {
    let online = false;
    draw(async () => { if (!online) throw new Error("offline"); return Opd; });
    await tick(5_000);
    expect(screen.getByRole("alert")).toBeTruthy();
    online = true;
    act(() => { window.dispatchEvent(new Event("online")); });
    await tick(0);
    expect(screen.getByText("The queue on a phone")).toBeTruthy();
  });
});
