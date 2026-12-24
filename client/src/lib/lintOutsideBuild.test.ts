// ⚠️ DEPLOY PIN — 2026-12-24.
//
// `next build` runs on the VPS after it has emptied `.next`. With an ESLint
// config in the folder it would lint too, and a style error would leave the live
// app without its pages (docs/rules/deploy-and-ops.md). Linting is `npm run
// lint`, before a push. Type errors must still stop a build.

import { describe, expect, it } from "vitest";
import { join } from "path";

describe("a lint error never stops a production build; a type error does", () => {
  it.each(["client", "admin"])("%s/next.config.mjs", async (app) => {
    const mod = await import(/* @vite-ignore */ join(__dirname, "..", "..", "..", app, "next.config.mjs"));
    expect(mod.default.eslint?.ignoreDuringBuilds).toBe(true);
    expect(mod.default.typescript?.ignoreBuildErrors).toBeFalsy();
  });
});
