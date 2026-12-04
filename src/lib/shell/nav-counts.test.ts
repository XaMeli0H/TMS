import type { SessionContext } from "@/lib/auth/session";

const count = vi.fn();
let allowed = true;
let groups: unknown;
vi.mock("./nav", () => ({ navFor: () => groups }));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: (_s: unknown, m: string, l: string) => allowed && m === "accounting" && l === "view" }));
vi.mock("@/lib/accounting/queries", () => ({ getPapersCompleteCount: (id: string) => count(id) }));

import { navWithCounts } from "./nav-counts";

const session = { organization: { id: "room-1" } } as unknown as SessionContext;
const of = (g: { items: { key: string; count?: number }[] }[], key: string) => g.flatMap((x) => x.items).find((i) => i.key === key);

beforeEach(() => {
  count.mockReset().mockResolvedValue(3);
  allowed = true;
  groups = [{ key: "backOffice", label: "Back office", items: [{ key: "accounting" }, { key: "safety" }] }];
});

it("puts the papers complete count of the active room on Accounting only", async () => {
  const g = await navWithCounts(session);
  expect(count).toHaveBeenCalledWith("room-1");
  expect(of(g, "accounting")?.count).toBe(3);
  expect(of(g, "safety")).not.toHaveProperty("count");
});

it("shows no number at zero", async () => {
  count.mockResolvedValue(0);
  expect(of(await navWithCounts(session), "accounting")?.count).toBeUndefined();
});

it("reads nothing when the menu has no Accounting, or without its right", async () => {
  allowed = false;
  await navWithCounts(session);
  allowed = true;
  groups = [{ key: "x", label: "x", items: [{ key: "loads" }] }];
  await navWithCounts(session);
  await navWithCounts({ organization: null } as unknown as SessionContext);
  expect(count).not.toHaveBeenCalled();
});

it("a failed count leaves the menu without a number", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  count.mockRejectedValue(new Error("down"));
  expect(of(await navWithCounts(session), "accounting")?.count).toBeUndefined();
  expect(log).toHaveBeenCalled();
});
