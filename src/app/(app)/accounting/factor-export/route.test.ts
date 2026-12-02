import { beforeEach, describe, expect, it, vi } from "vitest";

const order: string[] = [];
const read = vi.fn<(...a: unknown[]) => Promise<unknown[]>>(async () => []);
vi.mock("@/lib/auth/guards", () => ({
  requireModule: vi.fn(async (...a: unknown[]) => (order.push(`guard:${a.join(",")}`), { organization: { id: "org-1" }, timezone: "America/Chicago" })),
}));
vi.mock("@/lib/accounting/queries", () => ({ getFactorCsvInvoices: (...a: unknown[]) => (order.push("read"), read(...a)) }));

import { GET } from "./route";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const get = (ids: string) => GET(new Request(`http://localhost/accounting/factor-export?ids=${ids}&room=other`));

describe("GET /accounting/factor-export", () => {
  beforeEach(() => {
    order.length = 0;
    read.mockClear();
  });
  it("checks accounting view first, then reads the chosen invoices of the session's room only", async () => {
    const res = await get(`${id(1)},${id(2)}`);
    expect(order).toEqual(["guard:accounting,view", "read"]);
    expect(read).toHaveBeenCalledWith("org-1", [id(1), id(2)]);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="factoring-\d{4}-\d{2}-\d{2}\.csv"$/);
  });
  it("refuses 101 ids and anything that is not an id, without reading", async () => {
    expect((await get(Array.from({ length: 101 }, (_, i) => id(i)).join(","))).status).toBe(400);
    expect((await get("x")).status).toBe(400);
    expect(read).not.toHaveBeenCalled();
  });
});
