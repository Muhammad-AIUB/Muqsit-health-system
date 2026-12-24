import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adminApi, ApiError, isSignedOut, onAuthFailure } from "../../../admin/src/lib/api";
import { installApiStub, type ApiStub } from "@/test/apiStub";

// The admin console's own `apiFetch` (admin/src/lib/api.ts). The admin has no test
// runner, so it is held here, like adminCopies.test.ts. The rule: an admin is signed
// out only when the server REFUSES the session, never because it did not answer.

const LIST = "/admin/registrations";

let api: ApiStub;
let signedOut: ReturnType<typeof vi.fn>;
let stop: () => void;
beforeEach(() => {
  api = installApiStub();
  signedOut = vi.fn();
  stop = onAuthFailure(signedOut);
});
afterEach(async () => {
  stop();
  // `attemptRefresh` releases its in-flight promise on a 0 ms timer; let it.
  await new Promise((r) => setTimeout(r, 0));
  api.restore();
});

const failure = (p: Promise<unknown>) => p.then(() => { throw new Error("expected a failure"); }, (e: unknown) => e);

describe("admin apiFetch — silent 401 refresh", () => {
  it("refreshes once and sends the request again", async () => {
    api.on("GET", LIST, { status: 401 }).on("POST", "/auth/refresh").on("GET", LIST, { json: [] });
    await expect(adminApi.listRegistrations()).resolves.toEqual([]);
    expect(signedOut).not.toHaveBeenCalled();
  });

  it.each([401, 403])("a refresh refused with %i ends the session", async (status) => {
    api.on("GET", LIST, { status: 401, json: { message: "Unauthorized" } }).on("POST", "/auth/refresh", { status });
    const e = await failure(adminApi.listRegistrations());
    expect(e).toBeInstanceOf(ApiError);
    expect(signedOut).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no network", { networkError: "Failed to fetch" }],
    ["502, the API restarting", { status: 502 }],
    ["429, the rate limit", { status: 429 }],
  ])("a refresh that got no answer about the session keeps it: %s", async (_name, answer) => {
    api.on("GET", LIST, { status: 401, json: { message: "Unauthorized" } }).on("POST", "/auth/refresh", answer);
    const e = await failure(adminApi.listRegistrations());
    expect(signedOut).not.toHaveBeenCalled();
    // Not an ApiError: the screens then show their own words, not "Unauthorized".
    expect(e).not.toBeInstanceOf(ApiError);
  });

  it("the next request after an unreachable refresh tries again, and succeeds", async () => {
    api.on("GET", LIST, { status: 401 }).on("POST", "/auth/refresh", { networkError: "Failed to fetch" });
    await failure(adminApi.listRegistrations());
    await new Promise((r) => setTimeout(r, 0));
    api.on("GET", LIST, { status: 401 }).on("POST", "/auth/refresh").on("GET", LIST, { json: [] });
    await expect(adminApi.listRegistrations()).resolves.toEqual([]);
    expect(signedOut).not.toHaveBeenCalled();
  });
});

// The access cookie lives 15 minutes, the refresh cookie much longer: a reload after
// the first is gone asks /auth/me, and must renew the session, not show the sign-in form.
describe("opening or reloading the console", () => {
  const ME = "/auth/me";
  const admin = { id: "a1", email: "a@x.test", name: "A", role: "admin" };

  it("an expired access cookie is renewed, and the admin stays signed in", async () => {
    api.on("GET", ME, { status: 401 }).on("POST", "/auth/refresh").on("GET", ME, { json: admin });
    await expect(adminApi.me()).resolves.toEqual(admin);
    expect(signedOut).not.toHaveBeenCalled();
  });

  it("a refused refresh means signed out", async () => {
    api.on("GET", ME, { status: 401 }).on("POST", "/auth/refresh", { status: 401 });
    expect(isSignedOut(await failure(adminApi.me()))).toBe(true);
  });

  it.each([
    ["no network", { networkError: "Failed to fetch" }],
    ["502", { status: 502 }],
  ])("a server that did not answer does not: %s", async (_name, answer) => {
    api.on("GET", ME, answer);
    expect(isSignedOut(await failure(adminApi.me()))).toBe(false);
    api.on("GET", ME, { status: 401 }).on("POST", "/auth/refresh", answer);
    expect(isSignedOut(await failure(adminApi.me()))).toBe(false);
  });
});

describe("a 401 that is itself the answer", () => {
  it("wrong credentials are never followed by a refresh", async () => {
    api.on("POST", "/auth/login", { status: 401, json: { message: "Invalid email/phone or password" } });
    const e = await failure(adminApi.login("a@x.test", "wrong"));
    expect((e as Error).message).toBe("Invalid email/phone or password");
    expect(signedOut).not.toHaveBeenCalled();
  });
});
