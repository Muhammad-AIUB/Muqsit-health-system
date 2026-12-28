// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { API_URL } from "./api";
import { inlineUploads } from "./inlineUploads";

const logo = `${new URL(API_URL).origin}/uploads/logo.png`;
const page = (...srcs: string[]) => {
  const doc = document.implementation.createHTMLDocument("sheet");
  doc.body.innerHTML = srcs.map((s) => `<img src="${s}">`).join("");
  // jsdom loads no images: answer as a browser would once the address is set.
  for (const img of Array.from(doc.images)) {
    new MutationObserver(() => img.onload?.(new Event("load"))).observe(img, { attributes: true, attributeFilter: ["src"] });
  }
  return doc;
};
afterEach(() => vi.unstubAllGlobals());

describe("the uploaded images of a sheet, before it is drawn", () => {
  it("are read with the session's cookies and put into the sheet; other images are left", async () => {
    // jsdom's own Blob: its FileReader refuses Node's, which a Response gives.
    const get = vi.fn(async (..._a: unknown[]) => ({ ok: true, blob: async () => new Blob(["x"], { type: "image/png" }) }));
    vi.stubGlobal("fetch", get);
    const doc = page(logo, "https://elsewhere.test/uploads/a.png");
    await inlineUploads(doc);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0]).toEqual([logo, expect.objectContaining({ credentials: "include" })]);
    expect(doc.images[0].src).toMatch(/^data:image\/png;base64,/);
    expect(doc.images[1].src).toBe("https://elsewhere.test/uploads/a.png");
  });

  it("one that cannot be read never stops the sheet", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("", { status: 401 })).mockRejectedValueOnce(new Error("offline")));
    const doc = page(logo, logo);
    await inlineUploads(doc);
    expect(Array.from(doc.images).map((i) => i.src)).toEqual([logo, logo]);
  });
});
