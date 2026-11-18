import { ACTIVE_STATUSES } from "./model";
import { LOAD_TABS, loadTabs, withRoomTabs } from "./tabs";

describe("load tabs", () => {
  it("contract values", () => {
    expect(Object.keys(LOAD_TABS)).toEqual(["active", "booked", "delivered", "needs_billing", "all", "cancelled"]);
    expect(LOAD_TABS.active.in).toEqual({ status: ["assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver"] });
    expect(LOAD_TABS.needs_billing).toMatchObject({ eq: { status: "delivered" }, in: { billing_status: ["not_ready", "missing_paperwork", "ready_to_bill"] } });
  });

  it("each tab, in full", () => {
    expect(LOAD_TABS).toEqual({
      active: { label: "Active", archived: false, in: { status: [...ACTIVE_STATUSES] } },
      booked: { label: "Booked", archived: false, eq: { status: "booked" } },
      delivered: { label: "Delivered", archived: false, eq: { status: "delivered" } },
      // Imported history (0031) is never billed in TMS.
      needs_billing: { label: "Needs billing", archived: false, eq: { status: "delivered" }, in: { billing_status: ["not_ready", "missing_paperwork", "ready_to_bill"] }, isNull: ["imported_at"] },
      all: { label: "All", archived: false },
      cancelled: { label: "Cancelled", archived: false, eq: { status: "cancelled" } },
    });
  });
});

describe("the tabs a room sees (A1-2)", () => {
  it("no Needs billing while the room's Accounting module is off; every tab otherwise", () => {
    expect(Object.keys(loadTabs(true))).toEqual(["active", "booked", "delivered", "all", "cancelled"]);
    expect(loadTabs(false)).toEqual(LOAD_TABS);
  });
});

describe("withRoomTabs (A1 fix round 1, ruling 3)", () => {
  it("keeps the spec and swaps in the room's tabs", () => {
    const spec = { source: "load_list", tabs: LOAD_TABS, defaultTab: "active" };
    expect(withRoomTabs(spec, true)).toEqual({ ...spec, tabs: loadTabs(true) });
    expect(withRoomTabs(spec, false).tabs).toBe(LOAD_TABS);
  });
});
