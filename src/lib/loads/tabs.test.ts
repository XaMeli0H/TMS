import { ACTIVE_STATUSES } from "./model";
import { LOAD_TABS } from "./tabs";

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
      needs_billing: { label: "Needs billing", archived: false, eq: { status: "delivered" }, in: { billing_status: ["not_ready", "missing_paperwork", "ready_to_bill"] } },
      all: { label: "All", archived: false },
      cancelled: { label: "Cancelled", archived: false, eq: { status: "cancelled" } },
    });
  });
});
