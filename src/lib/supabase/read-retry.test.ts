import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { READ_ONLY_RPCS, withReadRetry } from "./read-retry";

const BASE = "http://127.0.0.1:55321/rest/v1";
const gateway502 = () =>
  new Response(JSON.stringify({ message: "An invalid response was received from the upstream server" }), { status: 502 });
const ok = () => new Response("[]", { status: 200 });

describe("withReadRetry", () => {
  it("asks once more when the gateway fails a read-only function", async () => {
    const inner = vi.fn().mockResolvedValueOnce(gateway502()).mockResolvedValueOnce(ok());
    const res = await withReadRetry(inner)(`${BASE}/rpc/dispatcher_options`, { method: "POST", body: "{}" });
    expect(res.status).toBe(200);
    expect(inner).toHaveBeenCalledTimes(2);
    expect(inner.mock.calls[1][1]).toMatchObject({ method: "POST", body: "{}" });
  });

  it("asks only once more: a second failure is returned as is", async () => {
    const inner = vi.fn().mockImplementation(async () => gateway502());
    const res = await withReadRetry(inner)(`${BASE}/rpc/stats_maintenance`, { method: "POST", body: "{}" });
    expect(res.status).toBe(502);
    expect(inner).toHaveBeenCalledTimes(2);
  });

  it("never repeats a function that may change data", async () => {
    const inner = vi.fn().mockResolvedValueOnce(gateway502());
    const res = await withReadRetry(inner)(`${BASE}/rpc/advance_load`, { method: "POST", body: "{}" });
    expect(res.status).toBe(502);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("never repeats a table write or another status", async () => {
    const inner = vi.fn().mockImplementation(async () => gateway502());
    await withReadRetry(inner)(`${BASE}/loads`, { method: "POST", body: "{}" });
    expect(inner).toHaveBeenCalledTimes(1);
    const inner500 = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 500 }));
    await withReadRetry(inner500)(`${BASE}/rpc/dispatcher_options`, { method: "POST", body: "{}" });
    expect(inner500).toHaveBeenCalledTimes(1);
  });

  it("reads the function name from a URL object and ignores the query", async () => {
    const inner = vi.fn().mockResolvedValueOnce(gateway502()).mockResolvedValueOnce(ok());
    await withReadRetry(inner)(new URL(`${BASE}/rpc/audit_entity_feed?select=*`), { method: "POST", body: "{}" });
    expect(inner).toHaveBeenCalledTimes(2);
  });
});

/** The last definition of each function across the migrations: is it stable or immutable? */
function lastVolatility(): Map<string, boolean> {
  const dir = path.join(process.cwd(), "supabase/migrations");
  const readOnly = new Map<string, boolean>();
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    const create = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_0-9]+)\s*\(([\s\S]*?)\$(\w*)\$/gi;
    for (const m of sql.matchAll(create)) readOnly.set(m[1].toLowerCase(), /\b(stable|immutable)\b/i.test(m[2]));
    const alter = /alter\s+function\s+(?:public\.)?([a-z_0-9]+)\s*\([^)]*\)\s*(stable|immutable|volatile)/gi;
    for (const m of sql.matchAll(alter)) readOnly.set(m[1].toLowerCase(), m[2].toLowerCase() !== "volatile");
  }
  return readOnly;
}

describe("READ_ONLY_RPCS", () => {
  it("lists only functions the database itself keeps from writing (stable or immutable)", () => {
    const readOnly = lastVolatility();
    const wrong = [...READ_ONLY_RPCS].filter((name) => readOnly.get(name) !== true);
    expect(wrong).toEqual([]);
  });
});
