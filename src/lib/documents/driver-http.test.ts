// The driver routes' HTTP edge: small JSON bodies only; answers never cached, indexed or sent on.
const start = vi.fn();
const confirm = vi.fn();
vi.mock("./driver-upload", () => ({ driverStart: (...a: unknown[]) => start(...a), driverConfirm: (...a: unknown[]) => confirm(...a) }));

import { DRIVER_HEADERS, driverResponse, handleDriverConfirm, handleDriverStart, readDriverBody, UNREADABLE } from "./driver-http";

const req = (body: BodyInit | null, type = "application/json", headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/u/x/start", { method: "POST", body, headers: { "content-type": type, ...headers } });

describe("readDriverBody", () => {
  it("reads a small JSON body", async () => {
    expect(await readDriverBody(req(JSON.stringify({ kind: "pod" })))).toEqual({ kind: "pod" });
    expect(await readDriverBody(req("{}", "application/json; charset=utf-8"))).toEqual({});
  });

  it("refuses other types, broken JSON, an empty body, and anything over 2 KB", async () => {
    expect(await readDriverBody(req("kind=pod", "application/x-www-form-urlencoded"))).toBe(UNREADABLE);
    expect(await readDriverBody(req("{", "application/json"))).toBe(UNREADABLE);
    expect(await readDriverBody(req(null))).toBe(UNREADABLE);
    expect(await readDriverBody(req(JSON.stringify({ name: "a".repeat(3000) })))).toBe(UNREADABLE);
    expect(await readDriverBody(req("{}", "application/json", { "content-length": "999999" }))).toBe(UNREADABLE);
    expect(await readDriverBody(req(new Uint8Array([0x7b, 0xff, 0x7d])))).toBe(UNREADABLE);
  });
});

describe("answers", () => {
  it("carry no-store, no-referrer and noindex", async () => {
    const r = driverResponse({ status: 404, body: { error: "link_inactive" } });
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: "link_inactive" });
    for (const [k, v] of Object.entries(DRIVER_HEADERS)) expect(r.headers.get(k)).toBe(v);
    expect(DRIVER_HEADERS["cache-control"]).toBe("no-store");
    expect(DRIVER_HEADERS["referrer-policy"]).toBe("no-referrer");
  });

  it("the handlers pass the path's token, the visitor's IP key and the body", async () => {
    start.mockResolvedValue({ status: 200, body: { upload: {} } });
    confirm.mockResolvedValue({ status: 200, body: { received: true } });
    const ctx = { params: Promise.resolve({ token: "tok" }) };
    await handleDriverStart(req("{\"kind\":\"bol\"}", "application/json", { "x-forwarded-for": "198.51.100.7, 10.0.0.1" }), ctx);
    expect(start).toHaveBeenCalledWith("tok", "198.51.100.7", { kind: "bol" });
    const r = await handleDriverConfirm(req("{}", "application/json"), ctx);
    expect(confirm).toHaveBeenCalledWith("tok", "unknown", {});
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
});
