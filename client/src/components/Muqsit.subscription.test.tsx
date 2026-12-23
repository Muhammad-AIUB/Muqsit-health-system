// @vitest-environment jsdom
//
// The monthly subscription over the whole app (owner, 23/12/2026): a warning on
// every screen for 5 days after it ended, then the account is off. Tried on the
// real shell component with the real apiFetch; only fetch, the two contexts and
// the screens inside the shells are stood in for.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";

const store = vi.hoisted(() => ({
  view: "desktop", activeTab: "prescription", pathname: "/prescription", workstation: "doc1" as string | null, assistant: false,
  setActiveTab: vi.fn(), logout: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/context/MuqsitContext", () => ({
  MuqsitProvider: ({ children }: { children: React.ReactNode }) => children,
  useMuqsit: () => ({
    view: store.view, setView: vi.fn(), activeTab: store.activeTab, setActiveTab: store.setActiveTab,
    isAssistantMode: store.assistant, activeWorkstationId: store.workstation, showWorkstations: false,
  }),
}));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "doc1" }, logout: store.logout }) }));
vi.mock("next/navigation", () => ({ usePathname: () => store.pathname }));
vi.mock("@/hooks/useMigrateLocalData", () => ({ useMigrateLocalData: () => {} }));
vi.mock("./layout/WorkstationSwitcher", () => ({ default: () => null, WorkstationIndicator: () => null }));
vi.mock("./layout/DeviceMirror", () => ({ default: () => null }));
vi.mock("@/components/layout/ChamberPicker", () => ({ default: () => null, ChamberSync: () => null }));
vi.mock("./layout/AccountMenu", () => ({ default: () => null }));
vi.mock("./layout/MirrorToggle", () => ({ default: () => null }));
vi.mock("./layout/ThemeToggle", () => ({ default: () => null }));
vi.mock("./layout/BanglaTyping", () => ({ BanglaTyping: () => null, LanguageToggle: () => null }));
vi.mock("./layout/PatientSearch", () => ({ default: () => null }));
vi.mock("@/components/ipd/CriticalAlert", () => ({ default: () => null }));
vi.mock("@/components/prescription/PatientHeader", () => ({ default: () => null }));
vi.mock("@/components/TabRouter", () => ({ default: () => <div>The tab</div> }));
vi.mock("@/components/investigation/InvestigationPopup", () => ({ default: () => null }));
vi.mock("@/components/examination/OePopup", () => ({ default: () => null }));
// A box that holds what is typed in itself, as an IPD sheet's do.
vi.mock("@/components/prescription/PrescriptionView", () => ({
  default: function Editor() {
    const [text, setText] = useState("");
    return <input aria-label="Draft" value={text} onChange={(e) => setText(e.target.value)} />;
  },
}));

import { opdApi, setActiveWorkstationId } from "@/lib/api";
import Muqsit from "./Muqsit";

type Sub = { state: string; endsOn: string | null; daysPast: number; graceDaysLeft: number };
const sub = (state: string, over: Partial<Sub> = {}): Sub => ({ state, endsOn: "2026-12-20", daysPast: 0, graceDaysLeft: 0, ...over });
const GRACE = sub("grace", { daysPast: 1, graceDaysLeft: 5 });
const OFF = sub("off", { daysPast: 6 });

/** What GET /payments/summary answers: a subscription, "fail", or never. */
let answer: Sub | "fail" | "never";
/** The rest of the API answers 402 SUBSCRIPTION_OFF. */
let refuse: boolean;
let asked: number;
const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;

let qc: QueryClient;
const app = () => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const el = () => <QueryClientProvider client={qc}><Muqsit /></QueryClientProvider>;
  const r = render(el());
  return { again: () => r.rerender(el()) };
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const banner = () => document.querySelector("[data-subscription]");
const offScreen = () => screen.queryByRole("dialog", { name: "This account is turned off" });
const shell = () => document.querySelector<HTMLElement>("[data-app-shell]") as HTMLElement;

beforeEach(() => {
  Object.assign(store, { view: "desktop", activeTab: "prescription", pathname: "/prescription", workstation: "doc1", assistant: false });
  store.setActiveTab.mockReset();
  store.logout.mockClear();
  answer = sub("active");
  refuse = false;
  asked = 0;
  setActiveWorkstationId("doc1");
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).endsWith("/payments/summary")) {
      asked += 1;
      if (answer === "never") return new Promise<Response>(() => {});
      if (answer === "fail") throw new TypeError("Failed to fetch");
      return json(200, { gatewayConfigured: true, isOwner: !store.assistant, freeAccess: answer.state === "free", monthlyFee: 500, subscription: answer, smsBalance: 0, smsPerTaka: 2, graceDays: 5 });
    }
    return refuse ? json(402, { statusCode: 402, code: "SUBSCRIPTION_OFF", message: "This account is turned off." }) : json(200, []);
  }));
});
afterEach(() => { cleanup(); setActiveWorkstationId(null); vi.unstubAllGlobals(); });

describe("nothing is said", () => {
  it.each(["free", "none", "active"])("for %s", async (state) => {
    answer = sub(state);
    app();
    await settle();
    expect(asked).toBe(1);
    expect(banner()).toBeNull();
    expect(offScreen()).toBeNull();
  });

  it.each(["fail", "never"] as const)("when the summary's answer is: %s — and the app is there", async (how) => {
    answer = how;
    app();
    await settle();
    expect(asked).toBeGreaterThan(0);
    expect(banner()).toBeNull();
    expect(offScreen()).toBeNull();
    expect(shell().style.display).toBe("contents");
  });

  it("before the practice is chosen (an assistant's own account is not the practice)", async () => {
    store.workstation = null;
    answer = OFF;
    const { again } = app();
    await settle();
    expect(offScreen()).toBeNull();
    store.workstation = "doc1";
    again();
    expect(offScreen()).toBeTruthy();
  });
});

describe("the days after the end (grace)", () => {
  it.each(["desktop", "mobile"])("the warning is on the %s shell, and Renew opens Settings → Payment", async (view) => {
    store.view = view;
    answer = GRACE;
    app();
    await waitFor(() => expect(banner()).toBeTruthy());
    expect(banner()?.textContent).toBe("Your monthly subscription ended on 20/12/2026. Pay within 5 days or this account will be turned off.Renew");
    expect(offScreen()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Renew" }));
    expect(store.setActiveTab).toHaveBeenCalledWith("settings", "/settings/payment");
  });

  it("the last day is '1 day', and another tab has the warning too", async () => {
    store.activeTab = "opd";
    store.pathname = "/opd";
    answer = sub("grace", { daysPast: 5, graceDaysLeft: 1 });
    app();
    await waitFor(() => expect(banner()?.textContent).toContain("Pay within 1 day or"));
  });

  it("an assistant is asked to tell the doctor, and has no Renew", async () => {
    store.assistant = true;
    answer = GRACE;
    app();
    await waitFor(() => expect(banner()?.textContent).toBe("Your monthly subscription ended on 20/12/2026. Please tell the doctor."));
  });

  it("⚕️ what is typed stays when the warning comes", async () => {
    app();
    await settle();
    fireEvent.change(screen.getByLabelText("Draft"), { target: { value: "Napa" } });
    answer = GRACE;
    await act(async () => { await qc.invalidateQueries(); });
    await waitFor(() => expect(banner()).toBeTruthy());
    expect((screen.getByLabelText("Draft") as HTMLInputElement).value).toBe("Napa");
  });
});

describe("turned off", () => {
  it("covers the app: the words, Renew and Sign out", async () => {
    answer = OFF;
    app();
    await waitFor(() => expect(offScreen()).toBeTruthy());
    expect(screen.getByText("The monthly subscription ended on 20/12/2026. Renew it to use the account again. Nothing has been deleted.")).toBeTruthy();
    expect(shell().style.display).toBe("none");
    fireEvent.click(screen.getByRole("button", { name: "Renew" }));
    expect(store.setActiveTab).toHaveBeenCalledWith("settings", "/settings/payment");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(store.logout).toHaveBeenCalledTimes(1);
  });

  it("the doctor reaches Settings → Payment, and it says the account is off", async () => {
    Object.assign(store, { activeTab: "settings", pathname: "/settings/payment" });
    answer = OFF;
    app();
    await waitFor(() => expect(banner()?.textContent).toContain("This account is turned off."));
    expect(offScreen()).toBeNull();
    expect(shell().style.display).toBe("contents");
    expect(screen.getByText("The tab")).toBeTruthy();
  });

  it("no other Settings page is reached", async () => {
    Object.assign(store, { activeTab: "settings", pathname: "/settings" });
    answer = OFF;
    app();
    await waitFor(() => expect(offScreen()).toBeTruthy());
  });

  it("an assistant is asked to ask the doctor, also at the Payment address", async () => {
    Object.assign(store, { assistant: true, activeTab: "settings", pathname: "/settings/payment" });
    answer = OFF;
    app();
    await waitFor(() => expect(offScreen()).toBeTruthy());
    expect(screen.getByText("Please ask the doctor to renew.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Renew" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("⚕️ any request refused 402 turns it off at once, asks the summary ONCE for a burst, and hides without losing what was typed", async () => {
    app();
    await settle();
    fireEvent.change(screen.getByLabelText("Draft"), { target: { value: "Napa" } });
    expect(asked).toBe(1);
    answer = OFF;
    refuse = true;
    await act(async () => { await Promise.allSettled([opdApi.schedule("2026-12-26"), opdApi.schedule("2026-12-27"), opdApi.schedule("2026-12-28")]); });
    expect(offScreen()).toBeTruthy();
    await settle();
    expect(asked).toBe(2);
    expect(screen.getByText(/ended on 20\/12\/2026/)).toBeTruthy();
    // Renewed elsewhere: the app is back, as it was left.
    refuse = false;
    answer = sub("active", { endsOn: "2027-01-31" });
    await act(async () => { await qc.invalidateQueries({ queryKey: ["payments"] }); });
    await waitFor(() => expect(offScreen()).toBeNull());
    expect((screen.getByLabelText("Draft") as HTMLInputElement).value).toBe("Napa");
  });

  it("a 402 with no summary to read stands, without a date", async () => {
    answer = "fail";
    refuse = true;
    app();
    await act(async () => { await opdApi.schedule("2026-12-26").catch(() => {}); });
    await settle();
    expect(screen.getByText("The monthly subscription has ended. Renew it to use the account again. Nothing has been deleted.")).toBeTruthy();
  });

  it("a 402 of ANOTHER practice, answered after the switch, does not cover this one", async () => {
    // Both practices' summaries have been read once: only WHOSE refusal it is tells them apart.
    store.workstation = "doc2";
    setActiveWorkstationId("doc2");
    const { again } = app();
    await settle();
    refuse = true;
    const late = opdApi.schedule("2026-12-26").catch(() => {});
    store.workstation = "doc1";
    setActiveWorkstationId("doc1");
    again();
    await act(async () => { await late; });
    await settle();
    expect(asked).toBe(2);
    expect(offScreen()).toBeNull();
  });

  it("has the keyboard: Tab goes round its own buttons, Escape does not close it", async () => {
    answer = OFF;
    app();
    await waitFor(() => expect(offScreen()).toBeTruthy());
    const out = screen.getByRole("button", { name: "Sign out" });
    out.focus();
    fireEvent.keyDown(out, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Renew" }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(offScreen()).toBeTruthy();
  });
});
