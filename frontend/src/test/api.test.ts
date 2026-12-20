import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, request, setCsrf } from "../services/api";

const ok = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

describe("API client", () => {
  afterEach(() => { vi.restoreAllMocks(); setCsrf(null); });
  it("sends the CSRF header on unsafe methods only and includes credentials", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(() => ok({ ok: true }));
    setCsrf("tok123");
    await request("GET", "/api/x");
    await request("POST", "/api/y", { a: 1 });
    const [, getInit] = f.mock.calls[0];
    const [, postInit] = f.mock.calls[1];
    expect((getInit!.headers as Record<string, string>)["x-visim-csrf"]).toBeUndefined();
    expect((postInit!.headers as Record<string, string>)["x-visim-csrf"]).toBe("tok123");
    expect(postInit!.credentials).toBe("include");
  });
  it("stores a CSRF token returned by login", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(() => ok({ user: {}, csrf_token: "fresh", redirect: "/user/dashboard" }));
    await api.userLogin({ email: "a@b.org", password: "x" });
    await api.logout();
    expect((f.mock.calls[1][1]!.headers as Record<string, string>)["x-visim-csrf"]).toBe("fresh");
  });
  it("turns structured errors into ApiError messages", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => ok({ error: { status: 403, message: "administrator role required" } }, 403));
    await expect(api.admin.dashboard()).rejects.toMatchObject({ status: 403, message: "administrator role required" });
    vi.spyOn(globalThis, "fetch").mockImplementation(() => ok({ error: { status: 422, message: "validation failed", details: [{ loc: ["body", "budget"], msg: "must be >= 0" }] } }, 422));
    await expect(request("POST", "/api/simulations", {})).rejects.toThrow("budget: must be >= 0");
  });
  it("reports network failures clearly", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.reject(new TypeError("fail")));
    const e = (await request("GET", "/api/health").catch((x) => x)) as ApiError;
    expect(e).toBeInstanceOf(ApiError);
    expect(e.status).toBe(0);
  });
});
