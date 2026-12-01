import { TRUCK_FIELDS } from "@/lib/trucks/model";
import { TRAILER_FIELDS } from "@/lib/trailers/model";
import { render, screen } from "@testing-library/react";
import { AuditFeed, changeLines } from "./audit-feed";

describe("changeLines", () => {
  it("names enum changes with their labels and lists other fields", () => {
    expect(changeLines({ status: { from: "active", to: "needs_repair" } }, TRUCK_FIELDS)).toEqual(["Changed status from Active to Needs repair"]);
    expect(changeLines({ status: { from: "active", to: "on_hold" }, odometer_mi: { from: 1, to: 2 }, notes: { from: null, to: "x" } }, TRUCK_FIELDS)).toEqual([
      "Changed status from Active to On hold",
      "Changed odometer, notes",
    ]);
  });
  it("keeps the label's own case after the first word (R minor)", () => {
    expect(changeLines({ vin: { from: null, to: "X" }, external_vehicle_id: { from: null, to: "1" } }, TRUCK_FIELDS)).toEqual(["Changed VIN, telematics vehicle ID"]);
  });
  it("never names a field without a label (fix round 2, ruling 2)", () => {
    expect(changeLines({ payment_terms_days: { from: 30, to: 45 } })).toEqual(["Changed 1 field"]);
  });
});

// ── The component: rows through audit_entity_feed, names as the database gives them, any payload ──

const rpc = vi.fn();
const from = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc, from }) }));

/** A recording query builder: every call is kept; awaiting it gives `result`. */
function builder(result: { data: unknown; error: unknown }) {
  const calls: [string, unknown[]][] = [];
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in"]) b[m] = (...args: unknown[]) => (calls.push([m, args]), b);
  b.then = (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok);
  return { b, calls };
}

describe("AuditFeed", () => {
  const ORG = "00000000-0000-4000-8000-000000000001";
  const LOAD = "00000000-0000-4000-8000-000000000002";
  const D1 = "00000000-0000-4000-8000-0000000000d1";

  it("reads the feed of the active room through audit_entity_feed and shows each row's name and lines, whatever the payload", async () => {
    rpc.mockResolvedValue({
      data: [
        { id: "1", action: "update", actor_name: "Platform support", payload: { changes: { status: null, dispatcher_member_id: { from: null, to: "m" } } }, created_at: "2026-11-14T15:00:00Z" },
        { id: "2", action: "assign", actor_name: "Former Dispatcher", payload: { driver_id: D1, truck_id: null, trailer_id: null }, created_at: "2026-11-14T14:00:00Z" },
        { id: "3", action: "advance", actor_name: null, payload: { from: "booked", to: "assigned" }, created_at: "2026-11-14T13:00:00Z" },
        { id: "4", action: "update", actor_name: "Ann", payload: { changes: "garbage" }, created_at: "2026-11-14T12:00:00Z" },
        // Review I1: actions named like Object.prototype's properties, and an old 50,000-character action.
        { id: "5", action: "__proto__", actor_name: "Ann", payload: {}, created_at: "2026-11-14T11:00:00Z" },
        { id: "6", action: "constructor", actor_name: "Ann", payload: {}, created_at: "2026-11-14T10:59:00Z" },
        { id: "7", action: "toString", actor_name: "Ann", payload: {}, created_at: "2026-11-14T10:58:00Z" },
        { id: "8", action: "valueOf", actor_name: "Ann", payload: {}, created_at: "2026-11-14T10:57:00Z" },
        { id: "9", action: "hasOwnProperty", actor_name: "Ann", payload: {}, created_at: "2026-11-14T10:56:00Z" },
        { id: "10", action: "x".repeat(50_000), actor_name: "Ann", payload: {}, created_at: "2026-11-14T10:55:00Z" },
        // Review I3: a forged update row about billing prints nothing about billing.
        { id: "11", action: "update", actor_name: "Ann", payload: { changes: { billing_status: { from: "not_ready", to: "paid" } } }, created_at: "2026-11-14T10:54:00Z" },
      ],
      error: null,
    });
    const drivers = builder({ data: [{ id: D1, first_name: "Ana", last_name: "Ruiz" }], error: null });
    from.mockReset().mockImplementation(() => drivers.b);
    render((await AuditFeed({ organizationId: ORG, entityType: "load", entityId: LOAD, tz: "America/Chicago" }))!);
    expect(rpc).toHaveBeenCalledWith("audit_entity_feed", { p_org: ORG, p_entity_type: "load", p_entity_id: LOAD, p_limit: 20 });
    expect(from).toHaveBeenCalledWith("drivers");
    expect(drivers.calls).toContainEqual(["eq", ["organization_id", ORG]]);
    expect(screen.getByText("Changed dispatcher")).toBeInTheDocument();
    expect(screen.getByText("Assigned driver Ana Ruiz, no truck, no trailer")).toBeInTheDocument();
    expect(screen.getByText("Moved from Booked to Assigned")).toBeInTheDocument();
    expect(screen.getAllByText("Changed details")).toHaveLength(2);
    for (const name of ["Proto", "Constructor", "ToString", "ValueOf", "HasOwnProperty"]) expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.getByText(/^Xx+…$/).textContent).toHaveLength(300);
    expect(screen.queryByText(/billing|paid/i)).toBeNull();
    expect(screen.getByText(/^Platform support ·/)).toBeInTheDocument();
    expect(screen.getByText(/^Former Dispatcher ·/)).toBeInTheDocument();
    expect(screen.getByText(/^Unknown user ·/)).toBeInTheDocument();
  });

  it("renders nothing when the reader gets no rows (not a room admin) or the read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValue({ data: [], error: null });
    expect(await AuditFeed({ organizationId: ORG, entityType: "truck", entityId: LOAD, tz: "America/Chicago" })).toBeNull();
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await AuditFeed({ organizationId: ORG, entityType: "truck", entityId: LOAD, tz: "America/Chicago" })).toBeNull();
  });

  it("names the room's zone after each time only when the card asks for it (exploratory fix A2-1)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
    try {
      rpc.mockResolvedValue({ data: [{ id: "1", action: "create", actor_name: "Ann", payload: {}, created_at: "2026-11-14T23:54:00Z" }], error: null });
      from.mockReset();
      const { unmount } = render((await AuditFeed({ organizationId: ORG, entityType: "load", entityId: LOAD, tz: "America/New_York", zoneLabels: true }))!);
      expect(screen.getByText("Ann · Sat 11/14 6:54 PM EST")).toBeInTheDocument();
      unmount();
      render((await AuditFeed({ organizationId: ORG, entityType: "load", entityId: LOAD, tz: "America/New_York" }))!);
      expect(screen.getByText("Ann · Sat 11/14 6:54 PM")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("FL-3: an import's row says so and links to Import history; the provider's truck says it came from the provider", async () => {
    const RUN = "00000000-0000-4000-8000-0000000000f1";
    rpc.mockResolvedValue({
      data: [
        { id: "1", action: "archive", actor_name: "Ann", payload: { source: "import_undo", import_run_id: RUN }, created_at: "2026-11-15T12:00:00Z" },
        { id: "2", action: "create", actor_name: "Ann", payload: { source: "import", import_run_id: RUN }, created_at: "2026-11-14T12:00:00Z" },
        { id: "3", action: "create", actor_name: null, payload: { source: "auto_import" }, created_at: "2026-11-13T12:00:00Z" },
      ],
      error: null,
    });
    from.mockReset();
    render((await AuditFeed({ organizationId: ORG, entityType: "truck", entityId: LOAD, tz: "America/Chicago" }))!);
    expect(screen.getByRole("link", { name: "Created by import" })).toHaveAttribute("href", "/import/runs");
    expect(screen.getByRole("link", { name: "Archived by undo of an import" })).toHaveAttribute("href", "/import/runs");
    expect(screen.getByText("Added automatically from the provider").tagName).toBe("SPAN");
    expect(screen.getByText(/^Telematics provider ·/)).toBeInTheDocument();
  });

  it("names a trailer's home yards from the active room's places (0041)", async () => {
    const TRAILER = "00000000-0000-4000-8000-0000000000e1";
    const IL = "00000000-0000-4000-8000-0000000000a1";
    const FL = "00000000-0000-4000-8000-0000000000a2";
    rpc.mockResolvedValue({
      data: [{ id: "1", action: "update", actor_name: "Ann", payload: { changes: { home_place_id: { from: IL, to: FL } } }, created_at: "2026-11-30T12:00:00Z" }],
      error: null,
    });
    const places = builder({
      data: [
        { id: IL, name: "Demo Carrier Yard" },
        { id: FL, name: "Yard FL" },
      ],
      error: null,
    });
    from.mockReset().mockImplementation(() => places.b);
    render((await AuditFeed({ organizationId: ORG, entityType: "trailer", entityId: TRAILER, tz: "America/Chicago", fields: TRAILER_FIELDS }))!);
    expect(from).toHaveBeenCalledWith("places");
    expect(places.calls).toEqual([
      ["select", ["id, name"]],
      ["eq", ["organization_id", ORG]],
      ["in", ["id", [IL, FL]]],
    ]);
    expect(screen.getByText("Changed home yard from Demo Carrier Yard to Yard FL")).toBeInTheDocument();
  });
});
