// @vitest-environment jsdom
//
// Settings → Payment (owner, 11/12/2026 sheet): the balance in SMS, Renew
// (months × the monthly fee) and Buy SMS (taka × 2), both paid at the gateway.
// The API is mocked — no payment is ever asked for here.

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PaymentAnswer, PaymentSummary } from "@/lib/api";

const mocks = vi.hoisted(() => ({
  assistant: false,
  summary: vi.fn(),
  checkout: vi.fn(),
  get: vi.fn(),
  assign: vi.fn(),
  pathname: "/settings",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  paymentsApi: { summary: mocks.summary, checkout: mocks.checkout, get: mocks.get },
}));
vi.mock("@/context/MuqsitContext", () => ({
  useMuqsit: () => ({ isAssistantMode: mocks.assistant, activeWorkstationId: "doc1", setActiveTab: vi.fn() }),
}));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "doc1" } }) }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
// The other settings pages are not under test here.
vi.mock("./ManageAssistantsView", () => ({ default: () => null }));
vi.mock("./ProfileSettingsView", () => ({ default: () => null }));
vi.mock("./PrescriptionSettingsView", () => ({ default: () => null }));
vi.mock("./PrescriptionTemplatesView", () => ({ default: () => null }));
vi.mock("./FavouriteSettingsView", () => ({ default: () => null }));

import { ApiError } from "@/lib/api";
import PaymentSettingsView from "./PaymentSettingsView";
import SettingsView from "./SettingsView";

vi.setConfig({ testTimeout: 30_000 });

const PAGE = "https://pay.example.test/session/1";
const summary = (over: Partial<PaymentSummary> = {}): PaymentSummary => ({
  gatewayConfigured: true, isOwner: true, freeAccess: false, monthlyFee: 500,
  subscription: { state: "active", endsOn: "2027-01-31", daysPast: 0, graceDaysLeft: 0 },
  smsBalance: 120, smsPerTaka: 2, graceDays: 5, ...over,
});
const payment = (over: Partial<PaymentAnswer> = {}): PaymentAnswer => ({
  id: "p1", kind: "sms", months: null, sms: 200, amount: 100, status: "paid", failReason: null, paidAt: null, endsOn: null, ...over,
});

const page = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PaymentSettingsView onBack={vi.fn()} />
    </QueryClientProvider>,
  );
const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
const box = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (value: string) => fireEvent.change(box("Amount you pay (taka)"), { target: { value } });

beforeEach(() => {
  mocks.assistant = false;
  mocks.pathname = "/settings";
  mocks.summary.mockReset().mockResolvedValue(summary());
  mocks.checkout.mockReset().mockResolvedValue({ id: "p1", redirectUrl: PAGE });
  mocks.get.mockReset().mockResolvedValue(payment());
  mocks.assign.mockReset();
  vi.stubGlobal("location", { pathname: "/settings/payment", search: "", assign: mocks.assign });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Settings — the Payment card", () => {
  it("comes right after Profile", () => {
    render(<SettingsView />);
    const titles = Array.from(document.querySelectorAll(".card-press")).map((c) => c.textContent ?? "");
    const profile = titles.findIndex((t) => t.startsWith("Profile"));
    expect(titles[profile + 1]).toMatch(/^Payment/);
  });

  it("/settings/payment opens it", async () => {
    mocks.pathname = "/settings/payment";
    render(<QueryClientProvider client={new QueryClient()}><SettingsView /></QueryClientProvider>);
    expect(await screen.findByText("SMS balance")).toBeTruthy();
  });
});

describe("Settings → Payment", () => {
  it("shows the balance as a number of SMS, and the price", async () => {
    page();
    expect((await screen.findByText("120 SMS")).hasAttribute("data-sms-wallet")).toBe(true);
    expect(screen.getByText("1 SMS = 0.50 taka (50 poisha). A Bangla SMS counts as more SMS than an English one.")).toBeTruthy();
  });

  it("has no note, no list of requests, no SMS history", async () => {
    page();
    await press("Buy SMS");
    expect(screen.queryByText(/Note for the admin/)).toBeNull();
    expect(screen.queryByText("Your requests")).toBeNull();
    expect(screen.queryByText("SMS history")).toBeNull();
    expect(screen.queryByText(/There is no online payment/)).toBeNull();
  });

  it("a summary that did not load is said, with Try again — and nothing can be paid", async () => {
    mocks.summary.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    page();
    await screen.findByText("Could not load your balance and subscription.");
    expect(screen.queryByRole("group", { name: "Payment options" })).toBeNull();
    await press("Try again");
    expect(await screen.findByText("120 SMS")).toBeTruthy();
  });

  it("shows the gateway's own Pay with EPS strip where the doctor pays, from this app's own files", async () => {
    page();
    const strip = await screen.findByAltText(/^Pay with EPS/);
    expect(strip.getAttribute("src")).toBe("/payments/pay-with-eps.png");
    expect(existsSync(resolve(process.cwd(), "public/payments/pay-with-eps.png"))).toBe(true);
  });

  it("an assistant sees the balance and cannot pay", async () => {
    mocks.assistant = true;
    page();
    expect(await screen.findByText("120 SMS")).toBeTruthy();
    expect(screen.getByText("Only the doctor can buy SMS or renew.")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Payment options" })).toBeNull();
  });
});

describe("Renew", () => {
  it("shows the end date, and the fee × the months chosen", async () => {
    page();
    await press("Renew");
    expect(document.querySelector("[data-subscription-ends]")?.textContent).toBe("Your monthly subscription ends: 31/01/2027");
    const months = screen.getByLabelText("Months to renew") as HTMLSelectElement;
    expect(Array.from(months.options).map((o) => o.value)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"]);
    expect(months.value).toBe("1");
    expect(box("Amount you pay (taka)").value).toBe("500");
    fireEvent.change(months, { target: { value: "3" } });
    expect(box("Amount you pay (taka)").value).toBe("1500");
    expect(box("Amount you pay (taka)").readOnly).toBe(true);
  });

  it("Pay now sends the months only, and goes to the gateway", async () => {
    page();
    await press("Renew");
    fireEvent.change(screen.getByLabelText("Months to renew"), { target: { value: "3" } });
    await press("Pay now");
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith(PAGE));
    expect(mocks.checkout.mock.calls).toEqual([[{ kind: "renew", months: 3 }]]);
  });

  it("no end date recorded: not set yet", async () => {
    mocks.summary.mockResolvedValue(summary({ subscription: { state: "none", endsOn: null, daysPast: 0, graceDaysLeft: 0 } }));
    page();
    await press("Renew");
    expect(document.querySelector("[data-subscription-ends]")?.textContent).toBe("Your monthly subscription ends: not set yet");
  });

  it("no fee set by the admin: says so, and there is no Pay button", async () => {
    mocks.summary.mockResolvedValue(summary({ monthlyFee: null }));
    page();
    await press("Renew");
    expect(screen.getByText("Your monthly fee has not been set yet. Please contact the Muqsit admin.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pay now" })).toBeNull();
  });

  it("a Free account is not offered Renew, and can still buy SMS", async () => {
    mocks.summary.mockResolvedValue(summary({ freeAccess: true, subscription: { state: "free", endsOn: null, daysPast: 0, graceDaysLeft: 0 } }));
    page();
    const group = await screen.findByRole("group", { name: "Payment options" });
    expect(Array.from(group.querySelectorAll("button")).map((b) => b.textContent)).toEqual(["Buy SMS"]);
    expect(screen.getByText("Your account is free: there is no subscription to renew.")).toBeTruthy();
  });

  it("is already open when the subscription has ended", async () => {
    mocks.summary.mockResolvedValue(summary({ subscription: { state: "grace", endsOn: "2026-12-20", daysPast: 3, graceDaysLeft: 3 } }));
    page();
    expect(await screen.findByRole("button", { name: "Pay now" })).toBeTruthy();
  });
});

describe("Buy SMS", () => {
  it("asks the amount first, and shows twice as many SMS", async () => {
    page();
    await press("Buy SMS");
    expect(Array.from(document.querySelectorAll("form label")).map((l) => l.textContent)).toEqual(["Amount you pay (taka)", "Number of SMS"]);
    expect(box("Number of SMS").value).toBe("");
    type("100");
    expect(box("Number of SMS").value).toBe("200");
    expect(box("Number of SMS").readOnly).toBe(true);
  });

  it("the price is the server's (smsPerTaka), not a number of this screen's", async () => {
    mocks.summary.mockResolvedValue(summary({ smsPerTaka: 3 }));
    page();
    await press("Buy SMS");
    type("100");
    expect(box("Number of SMS").value).toBe("300");
  });

  it("Buy now sends the taka only, and goes to the gateway", async () => {
    page();
    await press("Buy SMS");
    type("১০০");
    await press("Buy now");
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith(PAGE));
    expect(mocks.checkout.mock.calls).toEqual([[{ kind: "sms", amount: 100 }]]);
  });

  it.each([["", "Enter the amount you pay."], ["100.50", "The amount must be a whole number of taka, in digits only."]])(
    "⚕️ %j is not sent, and why is said", async (text, why) => {
      page();
      await press("Buy SMS");
      if (text) type(text);
      expect(box("Number of SMS").value).toBe("");
      await press("Buy now");
      expect(screen.getByRole("alert").textContent).toBe(why);
      expect(mocks.checkout).not.toHaveBeenCalled();
    });
});

describe("going to the gateway", () => {
  it("⚕️ a double press makes ONE checkout, and the button stays off while the page is left", async () => {
    let finish: (v: unknown) => void = () => {};
    mocks.checkout.mockReturnValue(new Promise((r) => { finish = r; }));
    page();
    await press("Renew");
    const form = document.querySelector("form") as HTMLFormElement;
    // Both in one go, before React has drawn the button as off.
    act(() => { fireEvent.submit(form); fireEvent.submit(form); });
    const button = await screen.findByRole("button", { name: "Opening the payment page…" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await act(async () => { finish({ id: "p1", redirectUrl: PAGE }); });
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledTimes(1));
    fireEvent.submit(form);
    expect(mocks.checkout).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
  });

  it("the browser's Back button from the gateway gives a button that can be pressed", async () => {
    page();
    await press("Renew");
    await press("Pay now");
    await waitFor(() => expect(mocks.assign).toHaveBeenCalled());
    const back = new Event("pageshow");
    Object.defineProperty(back, "persisted", { value: true });
    act(() => { window.dispatchEvent(back); });
    expect((screen.getByRole("button", { name: "Pay now" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("not set up yet (503): the server's words, and nothing else changes", async () => {
    const words = "Online payment is not set up yet. Please try again later.";
    mocks.checkout.mockRejectedValue(new ApiError(503, words, "PAYMENT_NOT_CONFIGURED"));
    page();
    await press("Buy SMS");
    type("100");
    await press("Buy now");
    expect((await screen.findByRole("alert")).textContent).toBe(words);
    expect(box("Amount you pay (taka)").value).toBe("100");
    expect((screen.getByRole("button", { name: "Buy now" }) as HTMLButtonElement).disabled).toBe(false);
    expect(mocks.assign).not.toHaveBeenCalled();
  });

  it.each([
    ["a lost connection", new TypeError("Failed to fetch")],
    ["a proxy's 502", new ApiError(502, "Request failed (502)")],
  ])("%s is said in the app's own words", async (_what, error) => {
    mocks.checkout.mockRejectedValue(error);
    page();
    await press("Renew");
    await press("Pay now");
    expect((await screen.findByRole("alert")).textContent).toMatch(/^The payment page could not be opened\. Nothing has been paid\./);
  });

  it("an answer with no web address to go to is a failure, not a jump", async () => {
    mocks.checkout.mockResolvedValue({ id: "p1", redirectUrl: "javascript:alert(1)" });
    page();
    await press("Renew");
    await press("Pay now");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(mocks.assign).not.toHaveBeenCalled();
  });
});

describe("back from the gateway", () => {
  const back = (id: string) => {
    vi.stubGlobal("location", { pathname: "/settings/payment", search: `?payment=${id}`, assign: mocks.assign });
    const replace = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    page();
    return replace;
  };
  const cleared = (replace: ReturnType<typeof back>) => expect(replace).toHaveBeenCalledWith(null, "", "/settings/payment");

  it("paid for SMS: received, what was added, and the balance is read again", async () => {
    const replace = back("p1");
    expect(await screen.findByText("Payment received.")).toBeTruthy();
    expect(screen.getByText("200 SMS added to your balance.")).toBeTruthy();
    expect(mocks.get).toHaveBeenCalledWith("p1");
    cleared(replace);
    await waitFor(() => expect(mocks.summary.mock.calls.length).toBeGreaterThan(1));
  });

  it("paid to renew: the new end date", async () => {
    mocks.get.mockResolvedValue(payment({ kind: "renew", months: 3, sms: null, amount: 1500, endsOn: "2027-04-30" }));
    back("p1");
    expect(await screen.findByText("Your monthly subscription now ends: 30/04/2027")).toBeTruthy();
  });

  it.each([["failed", "The payment did not go through."], ["cancelled", "The payment was cancelled."]] as const)(
    "%s: said plainly", async (status, title) => {
      mocks.get.mockResolvedValue(payment({ status }));
      const replace = back("p1");
      expect(await screen.findByText(title)).toBeTruthy();
      expect(screen.getByText("Nothing was taken by this app and nothing was added.")).toBeTruthy();
      expect(screen.queryByText("Payment received.")).toBeNull();
      cleared(replace);
    });

  it("pending: waiting, the address kept, and Check again finds it paid", async () => {
    mocks.get.mockResolvedValueOnce(payment({ status: "pending" }));
    const replace = back("p1");
    expect(await screen.findByText("We are still waiting for the payment gateway's answer.")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    await press("Check again");
    expect(await screen.findByText("Payment received.")).toBeTruthy();
    cleared(replace);
  });

  it("an answer that did not come is not called a failed payment", async () => {
    mocks.get.mockRejectedValue(new TypeError("Failed to fetch"));
    const replace = back("p1");
    expect(await screen.findByText("Could not check your payment.")).toBeTruthy();
    expect(screen.queryByText("The payment did not go through.")).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it("a payment the server could not name is not asked for", async () => {
    const replace = back("unknown");
    expect(await screen.findByText("We could not find this payment.")).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
    cleared(replace);
  });

  it("no payment in the address: nothing is said", async () => {
    page();
    await screen.findByText("120 SMS");
    expect(mocks.get).not.toHaveBeenCalled();
    expect(document.querySelector("[data-payment-outcome]")).toBeNull();
  });
});
