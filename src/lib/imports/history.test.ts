import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseCsv } from "./csv";
import { historyIndex, planHistory, readCents, readDayTime, readMiles, refMessage, timeOfDay, yearsBefore, type HistoryRefs } from "./history";
import { buildTable, type ImportTable } from "./table";

// The fixture is fictional; the names are the demo seed's (customers, drivers D-101..D-112, trucks 1031.., trailers 27721..).
const FIXTURE = readFileSync(join(__dirname, "fixtures", "load-history.csv"), "utf8");
const TZ = "America/Chicago";
const TODAY = "2026-11-18";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const REFS: HistoryRefs = {
  customers: [
    { id: id(1), name: "TQL", mc_number: "411000", archived_at: null },
    { id: id(2), name: "Coyote Logistics", mc_number: null, archived_at: null },
    // Archived today: fine for history.
    { id: id(3), name: "Schneider", mc_number: null, archived_at: "2026-10-01T00:00:00Z" },
    { id: id(4), name: "C.H. Robinson", mc_number: "0123456", archived_at: null },
  ],
  drivers: [
    { id: id(11), driver_number: "D-101", first_name: "Marcus", last_name: "Delaney", archived_at: null },
    { id: id(12), driver_number: "D-102", first_name: "Terrence", last_name: "Holloway", archived_at: null },
    // Terminated and archived: fine for history.
    { id: id(13), driver_number: "D-112", first_name: "Wayne", last_name: "Tibbs", archived_at: "2026-10-01T00:00:00Z" },
    { id: id(14), driver_number: "D-120", first_name: "Sam", last_name: "Lee", archived_at: null },
    { id: id(15), driver_number: "D-121", first_name: "Sam", last_name: "Lee", archived_at: null },
  ],
  trucks: [
    { id: id(21), unit_number: "1031", archived_at: null },
    { id: id(22), unit_number: "1032", archived_at: null },
    { id: id(23), unit_number: "1040", archived_at: "2026-10-01T00:00:00Z" },
  ],
  trailers: [{ id: id(31), unit_number: "27721", archived_at: null }],
  imported: [],
};

function table(csv: string): ImportTable {
  const built = buildTable({ rows: parseCsv(csv), marker: null });
  if (!built.ok) throw new Error(built.code);
  return built.table;
}

const HEAD = "Old load number,Customer,Pickup city,Pickup state,Pickup date,Delivery city,Delivery state,Delivery date,Driver,Truck,Status";
const one = (line: string, refs: HistoryRefs = REFS, today = TODAY) => planHistory(table(`${HEAD}\n${line}\n`), refs, today, TZ).rows[0];

describe("the fixture", () => {
  it("is read as the load history by its headers", () => {
    const t = table(FIXTURE);
    expect(t.section).toBe("loads");
    expect(t.by).toBe("headers");
    expect(t.ignored).toEqual([]);
    expect(t.rows).toHaveLength(5);
  });

  it("plans four new loads and one error, with the values the database function takes", () => {
    const plan = planHistory(table(FIXTURE), REFS, TODAY, TZ);
    expect(plan.counts).toEqual({ new: 4, same: 0, fill: 0, update: 0, conflict: 0, error: 1 });
    const [a, b, c, bad, cancelled] = plan.rows;
    expect(a.record).toBe("H-1001 · Joliet, IL to Denver, CO");
    expect(a.values).toEqual({
      row: 2,
      legacy: "H-1001",
      customer_id: id(1),
      customer_ref: "3142728",
      status: "delivered",
      driver_id: id(11),
      truck_id: id(21),
      trailer_id: id(31),
      // 08:00 and 14:30 Central (CST in March before the 8th: UTC-6).
      pickup_at: "2026-03-02T14:00:00.000Z",
      delivery_at: "2026-03-04T20:30:00.000Z",
      pickup_city: "Joliet",
      pickup_state: "IL",
      pickup_tz: "America/Chicago",
      delivery_city: "Denver",
      delivery_state: "CO",
      delivery_tz: "America/Denver",
      linehaul_cents: 245000,
      fuel_surcharge_cents: 31000,
      other_cents: null,
      loaded_mi: 1003.5,
      empty_mi: 42,
    });
    // Delivered by default; the driver by name; no time is noon (CST).
    expect(b.values).toMatchObject({ status: "delivered", driver_id: id(11), pickup_at: "2026-03-05T18:00:00.000Z", linehaul_cents: 198000, other_cents: 7500, trailer_id: null });
    // A terminated, archived driver and an archived truck and customer are fine for history; noon CDT after March 8.
    expect(c.values).toMatchObject({ customer_id: id(3), driver_id: id(13), truck_id: id(23), pickup_at: "2026-03-09T17:00:00.000Z", empty_mi: null });
    expect(bad.label).toBe("error");
    expect(bad.errors.map((e) => [e.field, e.value])).toEqual([["delivery_date", "02/30/2026"]]);
    expect(bad.errors[0].message).toMatch(/real date/);
    // A cancelled load needs no crew and no money.
    expect(cancelled.values).toMatchObject({ status: "cancelled", driver_id: null, truck_id: null, linehaul_cents: null, customer_id: id(4) });
  });
});

describe("rows", () => {
  it("names an unknown customer, driver or truck and the section to import first", () => {
    const r = one("X1,Acme Hauling,Joliet,IL,03/02/2026,Denver,CO,03/04/2026,D-999,9999,");
    expect(r.label).toBe("error");
    expect(r.errors.map((e) => e.message)).toEqual([
      'Customer "Acme Hauling" is not in TMS. Import customers first, or check the spelling.',
      'Driver "D-999" is not in TMS. Import drivers first, or check the spelling.',
      'Truck "9999" is not in TMS. Import trucks first, or check the spelling.',
    ]);
  });

  it("finds a customer by MC number and refuses a name two drivers share", () => {
    expect(one("X2,MC 123456,Joliet,IL,03/02/2026,Denver,CO,03/04/2026,D-101,1031,").values?.customer_id).toBe(id(4));
    const r = one("X3,TQL,Joliet,IL,03/02/2026,Denver,CO,03/04/2026,Sam Lee,1031,");
    expect(r.errors[0].message).toBe('More than one driver matches "Sam Lee". Use the driver number instead.');
  });

  it("asks for the crew of a delivered load only", () => {
    expect(one("X4,TQL,Joliet,IL,03/02/2026,Denver,CO,03/04/2026,,,").errors.map((e) => [e.field, e.message])).toEqual([
      ["driver", "Required for a delivered load."],
      ["truck", "Required for a delivered load."],
    ]);
    expect(one("X5,TQL,Joliet,IL,03/02/2026,Denver,CO,03/04/2026,,,Cancelled").label).toBe("new");
    expect(one("X6,TQL,Joliet,IL,03/02/2026,Denver,CO,03/04/2026,D-101,1031,Lost").errors.map((e) => e.message)).toEqual(["Use one of: Delivered, Cancelled."]);
  });

  it("keeps the dates in order, within a month, not in the future and not older than five years", () => {
    expect(one("X7,TQL,Joliet,IL,03/04/2026,Denver,CO,03/02/2026,D-101,1031,").errors[0]).toMatchObject({ field: "delivery_date", message: "Delivery is before pickup." });
    expect(one("X8,TQL,Joliet,IL,03/01/2026,Denver,CO,04/02/2026,D-101,1031,").errors[0].message).toBe("Delivery is more than 31 days after pickup.");
    expect(one("X9,TQL,Joliet,IL,11/18/2026,Denver,CO,11/19/2026,D-101,1031,").errors[0]).toMatchObject({ field: "delivery_date", code: "date_in_future" });
    expect(one("X10,TQL,Joliet,IL,11/17/2021,Denver,CO,11/19/2021,D-101,1031,").errors[0]).toMatchObject({ field: "pickup_date", code: "import_date_too_old" });
    expect(one("X11,TQL,Joliet,IL,11/18/2021,Denver,CO,11/19/2021,D-101,1031,").label).toBe("new");
    expect(one("X12,TQL,Joliet,IL,11/18/2026,Denver,CO,11/18/2026,D-101,1031,").label).toBe("new");
    expect(one("X13,TQL,Joliet,IL,3/2/26,Denver,CO,03/04/2026,D-101,1031,").errors[0].code).toBe("import_two_digit_year");
  });

  it("is a conflict when its old number is on another row or already imported", () => {
    const plan = planHistory(table(`${HEAD}\nH-7,TQL,Joliet,IL,03/02/2026,Denver,CO,03/04/2026,D-101,1031,\nh-7 ,TQL,Gary,IN,03/05/2026,Dallas,TX,03/07/2026,D-101,1031,\n`), REFS, TODAY, TZ);
    expect(plan.rows.map((r) => [r.label, r.conflict])).toEqual([
      ["conflict", "Another row of this file has the same old load number (row 3)."],
      ["conflict", "Another row of this file has the same old load number (row 2)."],
    ]);
    const again = one("H-1001,TQL,Joliet,IL,03/02/2026,Denver,CO,03/04/2026,D-101,1031,", { ...REFS, imported: [{ legacy_load_number: "h-1001", load_number: "2603-00012" }] });
    expect([again.label, again.conflict]).toEqual(["conflict", "Already in TMS as load 2603-00012."]);
  });

  it("takes a corrected cell from the preview", () => {
    const t = table(FIXTURE);
    const plan = planHistory(t, REFS, TODAY, TZ, { "5:delivery_date": "03/14/2026" });
    expect(plan.rows[3].label).toBe("new");
    expect(plan.rows[3].values?.delivery_at).toBe("2026-03-14T17:00:00.000Z");
  });
});

describe("cells", () => {
  it("reads days with and without a time", () => {
    expect(readDayTime("03/15/2026")).toEqual({ date: "2026-03-15", time: null });
    expect(readDayTime("2026-03-15T08:05:00")).toEqual({ date: "2026-03-15", time: "08:05" });
    expect(readDayTime("3/15/2026 12:30 AM")).toEqual({ date: "2026-03-15", time: "00:30" });
    expect(readDayTime("3/15/2026 13:30 PM")).toEqual({ error: "invalid_date" });
    expect(readDayTime(new Date(Date.UTC(2026, 2, 15, 9, 45)))).toEqual({ date: "2026-03-15", time: "09:45" });
    expect(readDayTime(new Date(Date.UTC(2026, 2, 15)))).toEqual({ date: "2026-03-15", time: null });
    expect(readDayTime(46096.75)).toEqual({ date: "2026-03-15", time: "18:00" });
    expect(readDayTime("")).toBeNull();
    expect(timeOfDay("7:5")).toBeNull();
  });

  it("reads money and miles within their limits", () => {
    expect(readCents("$2,450.50")).toBe(245050);
    expect(readCents(12.345)).toBe(1235);
    expect(readCents("-5")).toEqual({ error: "invalid_money" });
    expect(readCents("10000000.01")).toEqual({ error: "out_of_range" });
    expect(readCents("abc")).toEqual({ error: "invalid_money" });
    expect(readMiles("1,003.46 mi")).toBe(1003.5);
    expect(readMiles(10001)).toEqual({ error: "out_of_range" });
  });

  it("goes back five years from today, February 29 included", () => {
    expect(yearsBefore("2026-11-18", 5)).toBe("2021-11-18");
    expect(yearsBefore("2028-02-29", 5)).toBe("2023-02-28");
  });

  it("matches live records before archived ones", () => {
    const ix = historyIndex({ ...REFS, trucks: [{ id: id(1), unit_number: "77", archived_at: "2026-01-01T00:00:00Z" }, { id: id(2), unit_number: "77", archived_at: null }] });
    expect(ix.truck("77")).toEqual({ id: id(2) });
    expect(refMessage("trailer", "X", "several")).toBe('More than one trailer matches "X". Use the unit number instead.');
  });
});
