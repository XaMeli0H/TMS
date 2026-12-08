import { render, screen } from "@testing-library/react";

const rows = vi.hoisted(() => ({ value: [] as unknown[] }));
vi.mock("@/lib/equipment/queries", () => ({ listAssignments: vi.fn(async () => rows.value) }));
vi.mock("./release-button", () => ({ ReleaseButton: ({ label }: { label: string }) => <button type="button">{label}</button> }));

const hook = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/fleet/hooks", () => ({ openHookForTruck: vi.fn(async () => hook.value) }));

import { DriverEquipmentSections, UnitDriverSections } from "./equipment-section";

const row = (id: string, driver: string, seat: "primary" | "co") => ({
  id,
  organization_id: "o1",
  driver_id: `d-${id}`,
  asset_type: "truck",
  truck_id: "t1",
  trailer_id: null,
  seat,
  started_at: "2026-11-02T15:00:00Z",
  ended_at: null,
  created_by: null,
  note: null,
  created_at: "2026-11-02T15:00:00Z",
  updated_at: "2026-11-02T15:00:00Z",
  driver_name: driver,
  unit_number: "1090",
});

describe("UnitDriverSections, truck seats (dispatchers Task 6)", () => {
  it("shows the truck's Driver and Co-driver rows by seat", async () => {
    rows.value = [row("a2", "Dana Ortiz", "co"), row("a1", "Lee Park", "primary")];
    render(await UnitDriverSections({ organizationId: "o1", type: "truck", unitId: "t1", tz: "America/Chicago", canRelease: true, canOpenDrivers: false }));
    expect(screen.getByText("Driver").closest("li")?.textContent).toContain("Lee Park");
    expect(screen.getByText("Co-driver").closest("li")?.textContent).toContain("Dana Ortiz");
    expect(screen.getByRole("button", { name: "Release truck from Dana Ortiz" })).toBeTruthy();
  });

  it("shows an open co-driver seat as a dash, and no co-driver row for a trailer", async () => {
    rows.value = [row("a1", "Lee Park", "primary")];
    const { unmount } = render(await UnitDriverSections({ organizationId: "o1", type: "truck", unitId: "t1", tz: "America/Chicago", canRelease: false, canOpenDrivers: false }));
    expect(screen.getByText("Co-driver").closest("li")?.textContent).toContain("—");
    unmount();
    rows.value = [{ ...row("a1", "Lee Park", "primary"), asset_type: "trailer", truck_id: null, trailer_id: "r1" }];
    render(await UnitDriverSections({ organizationId: "o1", type: "trailer", unitId: "r1", tz: "America/Chicago", canRelease: false, canOpenDrivers: false }));
    expect(screen.queryByText("Co-driver")).toBeNull();
  });

  it("offers Assign driver / Assign co-driver only for an empty truck seat with an href", async () => {
    rows.value = [row("a1", "Lee Park", "primary")];
    const base = { organizationId: "o1", type: "truck", unitId: "t1", tz: "America/Chicago", canRelease: true, canOpenDrivers: false } as const;
    const { unmount } = render(await UnitDriverSections({ ...base, assignHref: { primary: "/trucks?id=t1&assign=primary", co: "/trucks?id=t1&assign=co" } }));
    expect(screen.queryByRole("link", { name: "Assign driver" })).toBeNull();
    expect(screen.getByRole("link", { name: "Assign co-driver" }).getAttribute("href")).toBe("/trucks?id=t1&assign=co");
    unmount();
    render(await UnitDriverSections(base));
    expect(screen.queryByRole("link", { name: /Assign/ })).toBeNull();
  });

  // The co seat needs the truck's driver first (assign_equipment: seat_primary_required).
  it("offers Assign co-driver only once the truck has a driver", async () => {
    rows.value = [];
    render(await UnitDriverSections({ organizationId: "o1", type: "truck", unitId: "t1", tz: "America/Chicago", canRelease: true, canOpenDrivers: false, assignHref: { primary: "/p", co: "/c" } }));
    expect(screen.getByRole("link", { name: "Assign driver" }).getAttribute("href")).toBe("/p");
    expect(screen.queryByRole("link", { name: "Assign co-driver" })).toBeNull();
    expect(screen.getByText("Co-driver").closest("li")?.textContent).toContain("—");
  });

  it("shows no assign link for a trailer", async () => {
    rows.value = [];
    render(await UnitDriverSections({ organizationId: "o1", type: "trailer", unitId: "r1", tz: "America/Chicago", canRelease: true, canOpenDrivers: false, assignHref: { primary: "/x" } }));
    expect(screen.queryByRole("link", { name: /Assign/ })).toBeNull();
  });
});

describe("DriverEquipmentSections, trailer from the truck's hook", () => {
  const props = { organizationId: "o1", driverId: "d-a1", tz: "America/Chicago", canRelease: true, assignTruckHref: null, canOpenTrailers: false, canOpenTrucks: false };
  const openHook = { id: "h1", truck_id: "t1", truck_unit: "1090", trailer_id: "r1", trailer_unit: "T-77", started_at: "2026-11-05T15:00:00Z", ended_at: null, note: null };

  it("shows the hooked trailer read-only with the truck, and no buttons on its row", async () => {
    rows.value = [row("a1", "Lee Park", "co")];
    hook.value = openHook;
    render(await DriverEquipmentSections(props));
    const li = screen.getByText("Trailer").closest("li");
    expect(li?.textContent).toContain("T-77");
    expect(li?.textContent).toContain("on truck 1090");
    expect(li?.textContent).toContain("since");
    expect(li?.querySelector("button, a")).toBeNull();
  });

  it("shows a dash without a truck or without a hook", async () => {
    rows.value = [];
    hook.value = openHook;
    const { unmount } = render(await DriverEquipmentSections(props));
    expect(screen.getByText("Trailer").closest("li")?.textContent).toContain("—");
    unmount();
    rows.value = [row("a1", "Lee Park", "primary")];
    hook.value = null;
    render(await DriverEquipmentSections(props));
    expect(screen.getByText("Trailer").closest("li")?.textContent).toContain("—");
  });

  it("links the trailer and the truck only with the rights", async () => {
    rows.value = [row("a1", "Lee Park", "primary")];
    hook.value = openHook;
    const { unmount } = render(await DriverEquipmentSections(props));
    expect(screen.queryByRole("link", { name: "T-77" })).toBeNull();
    expect(screen.queryByRole("link", { name: "1090" })).toBeNull();
    unmount();
    render(await DriverEquipmentSections({ ...props, canOpenTrailers: true, canOpenTrucks: true }));
    expect(screen.getByRole("link", { name: "T-77" }).getAttribute("href")).toBe("/trailers?tab=all&id=r1");
    expect(screen.getByRole("link", { name: "1090" }).getAttribute("href")).toBe("/trucks?tab=all&id=t1");
  });

  it("keeps Assign truck / Change and Release on the truck row only", async () => {
    rows.value = [row("a1", "Lee Park", "primary")];
    hook.value = null;
    render(await DriverEquipmentSections({ ...props, assignTruckHref: "/drivers?assign=truck" }));
    expect(screen.getByRole("link", { name: "Change truck" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Release truck" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /trailer/i })).toBeNull();
  });
});
