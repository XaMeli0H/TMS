import { checkOffered } from "@/lib/masterdata/references";
import { parseDriverForm } from "./form";
import { DRIVER_LIST } from "./list";

const base = { driver_number: " d-107 ", first_name: "Ray", last_name: "Okafor", status: "active", driver_type: "company" };

describe("parseDriverForm", () => {
  it("normalises the number, the phone, the CDL state and an empty email", () => {
    expect(parseDriverForm({ ...base, phone: "312.555.0143", cdl_state: "il", email: "" })).toMatchObject({
      ok: true,
      value: { driver_number: "D-107", phone: "+13125550143", cdl_state: "IL", email: null },
    });
  });

  it("a terminated driver needs a termination date", () => {
    expect(parseDriverForm({ ...base, status: "terminated" })).toMatchObject({ ok: false, fieldErrors: { terminated_on: "required" } });
  });

  it("the termination date is not before the hire date", () => {
    expect(parseDriverForm({ ...base, status: "terminated", hired_on: "2026-05-01", terminated_on: "2026-04-30" })).toMatchObject({
      ok: false,
      fieldErrors: { terminated_on: "before_hire" },
    });
    expect(parseDriverForm({ ...base, status: "terminated", hired_on: "2026-05-01", terminated_on: "2026-05-01" })).toMatchObject({ ok: true });
  });

  it("holds the papers' expiry and the hire day to a plausible range with the room's today (ACC-6)", () => {
    const today = "2026-11-17";
    expect(parseDriverForm({ ...base, cdl_expires_on: "1900-01-01", medical_card_expires_on: "2099-01-01", hired_on: "2027-01-01", first_name: " " }, today)).toEqual({
      ok: false,
      fieldErrors: {
        first_name: "required",
        cdl_expires_on: "date_out_of_range:1990-01-01:2056-11-17",
        medical_card_expires_on: "date_out_of_range:1990-01-01:2056-11-17",
        hired_on: "date_out_of_range:1950-01-01:2026-11-17",
      },
    });
    expect(parseDriverForm({ ...base, cdl_expires_on: "2028-03-01", hired_on: "1998-06-01" }, today)).toMatchObject({ ok: true });
    // Without today (the import, until it adopts the rule) the range is not applied.
    expect(parseDriverForm({ ...base, cdl_expires_on: "1900-01-01" })).toMatchObject({ ok: true });
  });

  it("reports every field: a blank first name and bad states", () => {
    expect(parseDriverForm({ ...base, first_name: " ", cdl_state: "ILL", home_state: "XX" })).toMatchObject({
      ok: false,
      fieldErrors: { first_name: "required", cdl_state: "invalid_state", home_state: "invalid_state" },
    });
  });

  it("normalises a full driver; references are uuids or null", () => {
    expect(
      parseDriverForm({
        ...base,
        status: "suspended",
        driver_type: "owner_operator",
        phone: "(312) 555-0188",
        email: " Ray.Okafor@Example.test ",
        team_id: "6F1C2B9E-6A0B-4C55-9F2D-0C3B1E7A8D10",
        fleet_manager_member_id: "",
        cdl_number: " o1234567 ",
        cdl_state: "in",
        cdl_expires_on: "2028-03-31",
        medical_card_expires_on: "2027-01-15",
        hired_on: "2024-02-12",
        terminated_on: "",
        home_city: " Gary ",
        home_state: "in",
        external_driver_id: "",
        notes: " Prefers Midwest lanes ",
      }),
    ).toEqual({
      ok: true,
      value: {
        driver_number: "D-107",
        first_name: "Ray",
        last_name: "Okafor",
        status: "suspended",
        driver_type: "owner_operator",
        phone: "+13125550188",
        email: "ray.okafor@example.test",
        team_id: "6f1c2b9e-6a0b-4c55-9f2d-0c3b1e7a8d10",
        fleet_manager_member_id: null,
        cdl_number: "O1234567",
        cdl_state: "IN",
        cdl_expires_on: "2028-03-31",
        medical_card_expires_on: "2027-01-15",
        hired_on: "2024-02-12",
        terminated_on: null,
        home_city: "Gary",
        home_state: "IN",
        external_driver_id: null,
        notes: "Prefers Midwest lanes",
      },
    });
  });

  it("refuses an unknown status, type and a malformed team id", () => {
    expect(parseDriverForm({ ...base, status: "retired", driver_type: "lease", team_id: "north" })).toMatchObject({
      ok: false,
      fieldErrors: { status: "invalid", driver_type: "invalid", team_id: "invalid" },
    });
  });
});

describe("checkOffered", () => {
  const offered = { team_id: ["t1", "t2"], fleet_manager_member_id: ["m1"] };

  it("accepts null and offered ids", () => {
    expect(checkOffered({ team_id: "t2", fleet_manager_member_id: null }, offered)).toEqual({});
  });

  it("refuses an id that was not offered", () => {
    expect(checkOffered({ team_id: "t9", fleet_manager_member_id: "m9" }, offered)).toEqual({ team_id: "invalid_choice", fleet_manager_member_id: "invalid_choice" });
  });

  it("keeps the record's current value even when it is no longer offered (an archived team, a deactivated manager)", () => {
    expect(checkOffered({ team_id: "t9", fleet_manager_member_id: "m9" }, offered, { team_id: "t9", fleet_manager_member_id: "m1" })).toEqual({
      fleet_manager_member_id: "invalid_choice",
    });
  });
});

describe("DRIVER_LIST", () => {
  it("has a tab per status in order, then all and archived", () => {
    expect(Object.keys(DRIVER_LIST.tabs)).toEqual(["active", "pre_hire", "lead", "suspended", "terminated", "all", "archived"]);
  });

  it("reads the driver_list view and searches the contact and licence columns", () => {
    expect(DRIVER_LIST.source).toBe("driver_list");
    expect(DRIVER_LIST.search).toEqual(["first_name", "last_name", "driver_number", "phone", "email", "cdl_number"]);
    expect(DRIVER_LIST.sort).toMatchObject({ name: "last_name", number: "driver_number", team: "team_name", cdl: "cdl_expires_on", medical: "medical_card_expires_on" });
    expect(DRIVER_LIST.filters).toEqual({ driver_type: { column: "driver_type" }, team: { column: "team_id" }, dispatcher: { column: "fleet_manager_member_id" } });
  });
});
