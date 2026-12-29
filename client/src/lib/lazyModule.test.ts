import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lazyModule, preloadQuietly } from "./lazyModule";

describe("lazyModule", () => {
  it("downloads once, however often it is asked for, and is then here at once", async () => {
    const fetchIt = vi.fn().mockResolvedValue("screen");
    const m = lazyModule(fetchIt);
    expect(m.peek()).toBeUndefined();
    expect(fetchIt).not.toHaveBeenCalled();
    await Promise.all([m.load(), m.load()]);
    await m.load();
    expect(fetchIt).toHaveBeenCalledTimes(1);
    expect(m.peek()).toBe("screen");
  });

  it("a failed download is asked for again, not remembered", async () => {
    const fetchIt = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue("screen");
    const m = lazyModule(fetchIt);
    await expect(m.load()).rejects.toThrow("offline");
    expect(m.peek()).toBeUndefined();
    await expect(m.load()).resolves.toBe("screen");
    expect(m.peek()).toBe("screen");
  });
});

describe("preloadQuietly", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("waits for the page, then fetches all, and one that fails does not stop the rest", async () => {
    const bad = lazyModule(vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue("a"));
    const good = lazyModule(vi.fn().mockResolvedValue("b"));
    preloadQuietly([bad, good]);
    expect(good.peek()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(bad.peek()).toBeUndefined();
    expect(good.peek()).toBe("b");
    // The one that failed comes on a later pass, with nobody asking.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(bad.peek()).toBe("a");
  });

  it("gives up after a few passes", async () => {
    const fetchIt = vi.fn().mockRejectedValue(new Error("gone"));
    preloadQuietly([lazyModule(fetchIt)]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(fetchIt).toHaveBeenCalledTimes(5);
  });

  it("stops when the app is left", async () => {
    const fetchIt = vi.fn().mockResolvedValue("a");
    preloadQuietly([lazyModule(fetchIt)])();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchIt).not.toHaveBeenCalled();
  });
});
