import { DEFAULT_ENABLED_MODULES } from "@/lib/rights/modules";
import { parseRoomForm, roomNameKey, roomNameTaken, roomTwinLine, sharedRoomNames, validateRoomInput } from "./rooms";

describe("validateRoomInput", () => {
  it("contract values (Task 8 brief)", () => {
    expect(validateRoomInput({ name: "  ", timezone: "America/Chicago", enabledModules: [] })).toMatchObject({ ok: false, field: "name" });
    expect(validateRoomInput({ name: "Demo", timezone: "Europe/Berlin", enabledModules: [] })).toMatchObject({ ok: false, field: "timezone" });
    expect(validateRoomInput({ name: "Demo", timezone: "America/Chicago", enabledModules: ["loads", "hack", "admin"] })).toEqual({
      ok: true,
      value: { name: "Demo", timezone: "America/Chicago", enabledModules: ["loads"] },
    });
  });

  it("cleans the name like every other display name and caps its length", () => {
    expect(validateRoomInput({ name: "  Demo \t Carrier ", timezone: "America/Chicago", enabledModules: [] })).toMatchObject({ ok: true, value: { name: "Demo Carrier" } });
    expect(validateRoomInput({ name: "‏‮", timezone: "America/Chicago", enabledModules: [] })).toEqual({ ok: false, field: "name", code: "room_name_required" });
    expect(validateRoomInput({ name: "x".repeat(121), timezone: "America/Chicago", enabledModules: [] })).toEqual({ ok: false, field: "name", code: "room_name_too_long" });
    expect(validateRoomInput({ name: "x".repeat(120), timezone: "America/Chicago", enabledModules: [] })).toMatchObject({ ok: true });
  });

  it("accepts only the US zones the database accepts", () => {
    for (const tz of ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"]) {
      expect(validateRoomInput({ name: "Demo", timezone: tz, enabledModules: [] }), tz).toMatchObject({ ok: true });
    }
    for (const tz of ["", "UTC", "america/chicago", "America/Chicago "]) {
      expect(validateRoomInput({ name: "Demo", timezone: tz, enabledModules: [] }), tz).toEqual({ ok: false, field: "timezone", code: "invalid_timezone" });
    }
  });

  it("keeps catalogue keys once, in catalogue order; admin is always on and never stored", () => {
    const r = validateRoomInput({ name: "Demo", timezone: "America/Chicago", enabledModules: ["reports", "loads", "loads", "__proto__", "Admin", "admin", "dispatch"] });
    expect(r).toEqual({ ok: true, value: { name: "Demo", timezone: "America/Chicago", enabledModules: ["loads", "dispatch", "reports"] } });
    const all = validateRoomInput({ name: "Demo", timezone: "America/Chicago", enabledModules: [...DEFAULT_ENABLED_MODULES, "admin"] });
    expect(all).toEqual({ ok: true, value: { name: "Demo", timezone: "America/Chicago", enabledModules: DEFAULT_ENABLED_MODULES } });
  });

  it("checks the name before the time zone", () => {
    expect(validateRoomInput({ name: "", timezone: "nope", enabledModules: [] })).toMatchObject({ field: "name" });
  });
});

describe("parseRoomForm", () => {
  const form = (entries: [string, string][]) => {
    const f = new FormData();
    for (const [k, v] of entries) f.append(k, v);
    return f;
  };

  it("reads name, time zone and every ticked module", () => {
    expect(parseRoomForm(form([["name", "Demo"], ["timezone", "America/Denver"], ["enabled_modules", "loads"], ["enabled_modules", "drivers"]]))).toEqual({
      name: "Demo",
      timezone: "America/Denver",
      enabledModules: ["loads", "drivers"],
    });
  });

  it("missing fields read as empty, never as undefined", () => {
    expect(parseRoomForm(form([]))).toEqual({ name: "", timezone: "", enabledModules: [] });
  });
});

describe("room names (decision 9)", () => {
  const live = [
    { id: "a", name: "North Freight" },
    { id: "b", name: "South  Haul" },
  ];
  it("compares trimmed, with inner spaces collapsed, case ignored", () => {
    expect(roomNameKey("  South \t Haul ")).toBe("south haul");
    expect(roomNameTaken(" south haul", live)).toBe(true);
    expect(roomNameTaken("South Haulage", live)).toBe(false);
  });
  it("the room itself does not count (a rename of its own case, a restore)", () => {
    expect(roomNameTaken("NORTH FREIGHT", live, "a")).toBe(false);
    expect(roomNameTaken("NORTH FREIGHT", live, "b")).toBe(true);
  });
  it("same-named rooms get a second line: time zone and the creation day in the room's zone", () => {
    expect([...sharedRoomNames([{ name: "Acme" }, { name: "acme " }, { name: "Other" }])]).toEqual(["acme"]);
    expect(roomTwinLine({ timezone: "America/Chicago", createdAt: "2026-03-05T03:00:00Z" })).toBe("Central · created Mar 4, 2026");
  });
});
