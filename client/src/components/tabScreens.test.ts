import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TAB_SCREENS } from "./tabScreens";

const read = (f: string) => readFileSync(join(__dirname, f), "utf8");

// One plain `import` of a tab brings the code of that tab back into the first
// download, and nothing on the screen would show it.
describe("the first download holds the ℞ pad, not every tab", () => {
  it("the router and the shells import no tab screen directly", () => {
    for (const f of ["TabRouter.tsx", "tabScreens.ts", "Muqsit.tsx", "layout/DesktopShell.tsx", "layout/MobileShell.tsx"]) {
      expect(read(f), f).not.toMatch(/^import .* from ["'][^"']*(tabs\/\w+View|PatientRecordsView)["']/m);
    }
  });

  it("⚕️ no tab is opened through next/dynamic, whose failure takes the whole app off the page", () => {
    for (const f of ["TabRouter.tsx", "tabScreens.ts"]) expect(read(f), f).not.toContain('from "next/dynamic"');
  });

  it("the Excel writer is fetched when it is needed", () => {
    expect(read("prescription/InvestigationDownload.tsx")).not.toMatch(/^import .* from ["']xlsx["']/m);
  });

  it("every tab's file is there and gives a screen", async () => {
    for (const [name, m] of Object.entries(TAB_SCREENS)) expect(typeof (await m.load()), name).toBe("function");
  }, 60_000);
});
