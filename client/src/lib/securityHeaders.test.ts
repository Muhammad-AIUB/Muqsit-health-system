// ⚠️ SECURITY PIN — 2026-12-28. Both Next apps tell the browser that no other
// site may show them inside a frame (clickjacking), and to use HTTPS only.
import { describe, expect, it } from "vitest";
import { join } from "path";

const repo = join(__dirname, "..", "..", "..");
type Rule = { source: string; headers: { key: string; value: string }[] };

describe("the security headers of both sites", () => {
  it.each(["client", "admin"])("%s sends them on every page", async (app) => {
    const { default: config } = await import(/* @vite-ignore */ join(repo, app, "next.config.mjs"));
    const every = ((await config.headers()) as Rule[]).find((r) => r.source === "/:path*");
    const sent = Object.fromEntries((every?.headers ?? []).map((h) => [h.key, h.value]));
    expect(sent["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(sent["Content-Security-Policy"]).toBe("frame-ancestors 'self'");
    expect(sent["X-Content-Type-Options"]).toBe("nosniff");
    expect(sent["Strict-Transport-Security"]).toMatch(/^max-age=\d{7,}$/);
    expect(config.poweredByHeader).toBe(false);
  });
});
