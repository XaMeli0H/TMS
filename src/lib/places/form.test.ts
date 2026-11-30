import { parsePlaceForm } from "./form";
import { PLACE_FILTERS, PLACE_LIST } from "./list";

const p = { name: "Prairie Foods DC", address_line1: "1200 W Fulton St", city: "Chicago", state: "il", zip: "60607" };

describe("parsePlaceForm", () => {
  it("fills the time zone from the state and the defaults; no coordinates is fine", () => {
    expect(parsePlaceForm({ ...p, lat: "", lng: "" })).toMatchObject({
      ok: true,
      value: { state: "IL", lat: null, lng: null, timezone: "America/Chicago", geofence_radius_m: 500, overnight_parking: "unknown", is_banned: false, tags: [] },
    });
  });

  it("wants both coordinates or neither", () => {
    expect(parsePlaceForm({ ...p, lat: "41.8781", lng: "" })).toMatchObject({ ok: false, fieldErrors: { lng: "coordinates_incomplete" } });
    expect(parsePlaceForm({ ...p, lat: "", lng: "-87.6298" })).toMatchObject({ ok: false, fieldErrors: { lat: "coordinates_incomplete" } });
    expect(parsePlaceForm({ ...p, lat: "41.8781", lng: "-87.6298" })).toMatchObject({ ok: true, value: { lat: 41.8781, lng: -87.6298 } });
  });

  it("refuses coordinates outside the US (lat 18..72, lng -180..-65)", () => {
    expect(parsePlaceForm({ ...p, lat: "41.88", lng: "87.63" })).toMatchObject({ ok: false, fieldErrors: { lng: "out_of_range" } });
    expect(parsePlaceForm({ ...p, lat: "17.9", lng: "-87.63" })).toMatchObject({ ok: false, fieldErrors: { lat: "out_of_range" } });
    expect(parsePlaceForm({ ...p, lat: "north", lng: "-87.63" })).toMatchObject({ ok: false, fieldErrors: { lat: "invalid" } });
  });

  it("keeps a time zone the user chose over the state's main zone", () => {
    expect(parsePlaceForm({ ...p, state: "TX", city: "El Paso", timezone: "America/Denver" })).toMatchObject({ ok: true, value: { timezone: "America/Denver" } });
  });

  it("refuses a zone outside the US list and a bad state", () => {
    expect(parsePlaceForm({ ...p, timezone: "Europe/Berlin" })).toMatchObject({ ok: false, fieldErrors: { timezone: "invalid" } });
    expect(parsePlaceForm({ ...p, state: "ILL" })).toMatchObject({ ok: false, fieldErrors: { state: "invalid_state" } });
  });

  it("requires the address and checks the radius, parking and tags", () => {
    expect(parsePlaceForm({ name: "", address_line1: "", city: "", state: "" })).toMatchObject({
      ok: false,
      fieldErrors: { name: "required", address_line1: "required", city: "required", state: "required" },
    });
    expect(parsePlaceForm({ ...p, geofence_radius_m: "49" })).toMatchObject({ ok: false, fieldErrors: { geofence_radius_m: "out_of_range" } });
    expect(parsePlaceForm({ ...p, overnight_parking: "maybe" })).toMatchObject({ ok: false, fieldErrors: { overnight_parking: "invalid" } });
    const eleven = Array.from({ length: 11 }, (_, i) => `t${i}`).join(", ");
    expect(parsePlaceForm({ ...p, tags: eleven })).toMatchObject({ ok: false, fieldErrors: { tags: "too_long" } });
    expect(parsePlaceForm({ ...p, tags: "x".repeat(31) })).toMatchObject({ ok: false, fieldErrors: { tags: "too_long" } });
    expect(parsePlaceForm({ ...p, tags: "Lumper, drop yard, lumper", is_banned: "on", overnight_parking: "yes", geofence_radius_m: "800" })).toMatchObject({
      ok: true,
      value: { tags: ["lumper", "drop yard"], is_banned: true, overnight_parking: "yes", geofence_radius_m: 800 },
    });
  });

  it("zone without coordinates is refused; with coordinates it is kept", () => {
    expect(parsePlaceForm({ ...p, zone_kind: "yard", lat: "", lng: "" })).toMatchObject({ ok: false, fieldErrors: { zone_kind: "zone_needs_coordinates" } });
    expect(parsePlaceForm({ ...p, zone_kind: "yard", lat: "41.8781", lng: "-87.6298" })).toMatchObject({ ok: true, value: { zone_kind: "yard" } });
    expect(parsePlaceForm({ ...p, zone_kind: "", lat: "", lng: "" })).toMatchObject({ ok: true, value: { zone_kind: null } });
    expect(parsePlaceForm({ ...p, zone_kind: "parking", lat: "41.8781", lng: "-87.6298" })).toMatchObject({ ok: false, fieldErrors: { zone_kind: "invalid" } });
  });

  it("a bad latitude keeps its own error and adds no zone error", () => {
    const r = parsePlaceForm({ ...p, zone_kind: "shop", lat: "north", lng: "" });
    expect(r).toMatchObject({ ok: false, fieldErrors: { lat: "invalid" } });
    expect(!r.ok && r.fieldErrors.zone_kind).toBeUndefined();
  });

  it("a half-filled coordinate pair gives only its own error, no zone error", () => {
    const r = parsePlaceForm({ ...p, zone_kind: "yard", lat: "", lng: "-87.6298" });
    expect(!r.ok && r.fieldErrors).toEqual({ lat: "coordinates_incomplete" });
  });

  it("shows the zone error together with other field errors", () => {
    const r = parsePlaceForm({ ...p, zone_kind: "yard", lat: "", lng: "", geofence_radius_m: "20" });
    expect(!r.ok && r.fieldErrors).toEqual({ geofence_radius_m: "out_of_range", zone_kind: "zone_needs_coordinates" });
  });

});

describe("PLACE_LIST", () => {
  it("tabs in order, All first and the default", () => {
    expect(Object.keys(PLACE_LIST.tabs)).toEqual(["all", "zones", "missing_coordinates", "banned", "archived"]);
    expect(PLACE_LIST.defaultTab).toBe("all");
    expect(PLACE_LIST.tabs.missing_coordinates).toMatchObject({ archived: false, isNull: ["lat"] });
    expect(PLACE_LIST.tabs.banned).toMatchObject({ archived: false, eq: { is_banned: true } });
    expect(PLACE_LIST.tabs.archived).toMatchObject({ archived: true });
  });

  it("sorts by name, city and state; filters overnight parking", () => {
    expect(Object.keys(PLACE_LIST.sort)).toEqual(["name", "city", "state"]);
    expect(PLACE_LIST.search).toEqual(["name", "address_line1", "city", "zip"]);
    expect(PLACE_FILTERS.map((f) => f.key)).toEqual(Object.keys(PLACE_LIST.filters));
    expect(PLACE_LIST.filters.parking).toEqual({ column: "overnight_parking" });
  });

  it("lists a Zones tab and a zone filter", () => {
    expect(Object.keys(PLACE_LIST.tabs).slice(0, 2)).toEqual(["all", "zones"]);
    expect(PLACE_LIST.tabs.zones).toEqual({ label: "Zones", archived: false, in: { zone_kind: ["yard", "shop", "restricted"] } });
    expect(PLACE_LIST.filters.zone).toEqual({ column: "zone_kind" });
    expect(PLACE_LIST.select).toContain("zone_kind");
  });
});
