// The demo master data (scripts/seed-data/master-data.ts) goes through the
// same form validation as the screens, and its equipment history is one the
// database and the screens can live with: no unit or driver holds two things
// at once, nothing ends in the future, nobody terminated holds equipment.
import { DEMO_MASTER_DATA, OTHER_ROOM_MASTER_DATA, addDays, assignmentPeriods, fleetOptionKey, hookPeriods, formFields, unitFormFields, type SeedMasterData } from "../../../scripts/seed-data/master-data";
import { parseCustomerForm } from "@/lib/customers/form";
import { parseDriverForm } from "@/lib/drivers/form";
import { expiryTone } from "@/lib/masterdata/expiry";
import { parsePlaceForm } from "@/lib/places/form";
import { timezoneForState } from "@/lib/places/timezone";
import { parseTeamForm } from "@/lib/teams/form";
import { parseTrailerForm } from "@/lib/trailers/form";
import { parseTruckForm } from "@/lib/trucks/form";

const d = DEMO_MASTER_DATA;
const today = "2026-11-14";
const ROOMS: [string, SeedMasterData][] = [
  ["demo", DEMO_MASTER_DATA],
  ["other", OTHER_ROOM_MASTER_DATA],
];
// A uuid the form accepts in place of the team and manager ids the seed resolves.
const SOME_ID = "00000000-0000-4000-8000-000000000001";

describe("demo master data", () => {
  it("has the planned number of rows", () => {
    expect([d.trucks.length, d.trailers.length, d.teams.length, d.drivers.length, d.customers.length, d.places.length]).toEqual([14, 16, 2, 14, 13, 28]);
    expect(OTHER_ROOM_MASTER_DATA.trucks.map((t) => t.unit_number)).toEqual(["1041", "1042"]);
    expect(OTHER_ROOM_MASTER_DATA.drivers).toHaveLength(1);
  });

  it("has zones and home yards for the zones feature", () => {
    const kind = (name: string) => d.places.find((p) => p.name === name)?.zone_kind;
    expect(kind("Demo Carrier Yard")).toBe("yard");
    expect(kind("Demo Carrier Yard FL")).toBe("yard");
    expect(d.places.filter((p) => p.zone_kind === "restricted")).toHaveLength(1);
    expect(d.places.filter((p) => p.zone_kind === "shop")).toHaveLength(1);
    for (const t of d.trailers) if (t.home_yard) expect(kind(t.home_yard), t.home_yard).toBe("yard");
    expect(d.trailers.filter((t) => t.home_yard === "Demo Carrier Yard")).toHaveLength(4);
    expect(d.trailers.filter((t) => t.home_yard === "Demo Carrier Yard FL")).toHaveLength(3);
    // The home yard is not a form field: the unit's form strings leave it out.
    const t = d.trailers.find((x) => x.home_yard)!;
    expect(unitFormFields(t, today, {})).not.toHaveProperty("home_yard");
  });

  it.each(ROOMS)("passes the same form validation as the screens (%s room)", (_room, data) => {
    const failures: string[] = [];
    const check = (what: string, r: { ok: boolean; fieldErrors?: Record<string, string> }) => {
      if (!r.ok) failures.push(`${what}: ${JSON.stringify(r.fieldErrors)}`);
    };
    // The room's own names (0032) as the seed resolves them, and without them (the preset when one was archived).
    const own = Object.fromEntries((data.fleetOptions ?? []).map((o) => [fleetOptionKey(o.kind, o.label), SOME_ID]));
    for (const ids of [own, {}]) {
      for (const t of data.trucks) check(`truck ${t.unit_number}`, parseTruckForm(unitFormFields(t, today, ids), today));
      for (const t of data.trailers) check(`trailer ${t.unit_number}`, parseTrailerForm(unitFormFields(t, today, ids), today));
    }
    for (const t of data.teams) check(`team ${t.name}`, parseTeamForm({ name: t.name, manager_member_id: t.managerEmail ? SOME_ID : "" }));
    for (const x of data.drivers) {
      check(`driver ${x.fields.driver_number}`, parseDriverForm({ ...formFields(x.fields, today), team_id: x.team ? SOME_ID : "", fleet_manager_member_id: x.fleetManagerEmail ? SOME_ID : "" }, today));
    }
    for (const c of data.customers) check(`customer ${c.name}`, parseCustomerForm(formFields(c, today)));
    for (const p of data.places) check(`place ${p.name}`, parsePlaceForm(formFields(p, today)));
    expect(failures).toEqual([]);
  });

  it.each(ROOMS)("has unique unit and driver numbers, team, customer and place names (%s room)", (_room, data) => {
    const dupes = (xs: string[]) => xs.filter((x, i) => xs.indexOf(x) !== i);
    expect(dupes(data.trucks.map((t) => t.unit_number.trim().toUpperCase()))).toEqual([]);
    expect(dupes(data.trailers.map((t) => t.unit_number.trim().toUpperCase()))).toEqual([]);
    expect(dupes(data.drivers.map((x) => x.fields.driver_number.trim().toUpperCase()))).toEqual([]);
    expect(dupes(data.teams.map((t) => t.name))).toEqual([]);
    expect(dupes(data.customers.map((c) => c.name))).toEqual([]);
    expect(dupes(data.places.map((p) => p.name))).toEqual([]);
    // MC numbers are unique among live customers of a room.
    expect(dupes(data.customers.flatMap((c) => (c.mc_number ? [c.mc_number.replace(/\D/g, "").replace(/^0+/, "")] : [])))).toEqual([]);
  });

  it("references only teams, units and drivers it defines", () => {
    for (const [, data] of ROOMS) {
      const teams = new Set(data.teams.map((t) => t.name));
      for (const x of data.drivers) if (x.team) expect(teams.has(x.team), x.team).toBe(true);
      const drivers = new Set(data.drivers.map((x) => x.fields.driver_number));
      const units = { truck: new Set(data.trucks.map((t) => t.unit_number)), trailer: new Set(data.trailers.map((t) => t.unit_number)) };
      for (const a of data.assignments) {
        expect(drivers.has(a.driverNumber), a.driverNumber).toBe(true);
        expect(units[a.assetType].has(a.unitNumber), a.unitNumber).toBe(true);
      }
    }
  });

  it("gives every place a time zone from its state, except El Paso", () => {
    for (const p of d.places) {
      const r = parsePlaceForm(formFields(p, today));
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      const tz = r.value.timezone;
      expect(tz === timezoneForState(p.state) || (p.city === "El Paso" && tz === "America/Denver"), `${p.name} (${p.city}, ${p.state}): ${String(tz)}`).toBe(true);
    }
    expect(d.places.find((p) => p.city === "El Paso")?.timezone).toBe("America/Denver");
  });

  describe("equipment history", () => {
    const now = new Date("2026-11-14T15:30:00Z");

    it.each(ROOMS)("never holds one unit twice or equips a terminated driver (%s room)", (_room, data) => {
      const rows = assignmentPeriods(data.assignments, now);
      const status = new Map(data.drivers.map((x) => [x.fields.driver_number, x.fields.status]));
      for (const r of rows) {
        // Finite, never in the future, never starting after the end.
        expect(Number.isFinite(r.startedAt.getTime()), `${r.driverNumber} ${r.unitNumber} start`).toBe(true);
        expect(r.startedAt.getTime()).toBeLessThanOrEqual(now.getTime());
        if (r.endedAt) {
          expect(Number.isFinite(r.endedAt.getTime())).toBe(true);
          expect(r.endedAt.getTime(), `${r.driverNumber} ${r.unitNumber} ends in the future`).toBeLessThanOrEqual(now.getTime());
          expect(r.startedAt.getTime(), `${r.driverNumber} ${r.unitNumber} starts after its end`).toBeLessThan(r.endedAt.getTime());
        } else {
          // Open rows only for active drivers.
          expect(status.get(r.driverNumber), `${r.driverNumber} holds ${r.unitNumber}`).toBe("active");
        }
      }
      // Half-open periods [start, end), an open row runs on forever: no two rows of one unit,
      // nor of one driver and type, overlap (closed against closed and against open).
      const overlap = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
        a.startedAt.getTime() < (b.endedAt?.getTime() ?? Infinity) && b.startedAt.getTime() < (a.endedAt?.getTime() ?? Infinity);
      const clashes: string[] = [];
      for (let i = 0; i < rows.length; i++) {
        for (let j = i + 1; j < rows.length; j++) {
          const a = rows[i];
          const b = rows[j];
          const sameUnit = a.assetType === b.assetType && a.unitNumber === b.unitNumber && (a.seat ?? "primary") === (b.seat ?? "primary"); // one row per truck and seat
          const sameDriver = a.assetType === b.assetType && a.driverNumber === b.driverNumber;
          if ((sameUnit || sameDriver) && overlap(a, b)) clashes.push(`${a.driverNumber}/${a.unitNumber} × ${b.driverNumber}/${b.unitNumber}`);
        }
      }
      expect(clashes).toEqual([]);
      for (const x of data.drivers.filter((x) => x.fields.status === "terminated")) {
        expect(rows.filter((r) => r.driverNumber === x.fields.driver_number && r.endedAt === null)).toEqual([]);
      }
    });

    it("an offset of 0 days means now, not later", () => {
      const [r] = assignmentPeriods([{ driverNumber: "D-1", assetType: "truck", unitNumber: "1", startedDaysAgo: 3, endedDaysAgo: 0 }], now);
      expect(r.endedAt?.getTime()).toBe(now.getTime());
    });

    it("demo room: D-101 to D-109 hold trucks 1031 to 1039, D-120 the co seat of 1031, plus two closed rows; no driver holds a trailer", () => {
      for (const [room, data] of ROOMS) expect(data.assignments.filter((a) => a.assetType === "trailer"), `${room} room`).toEqual([]);
      const open = assignmentPeriods(d.assignments, now).filter((r) => r.endedAt === null);
      const held = open
        .filter((r) => r.assetType === "truck" && r.seat !== "co")
        .map((r) => `${r.driverNumber}:${r.unitNumber}`)
        .sort();
      expect(held).toEqual(Array.from({ length: 9 }, (_, i) => `D-10${i + 1}:${1031 + i}`));
      expect(open.filter((r) => r.seat === "co").map((r) => `${r.driverNumber}:${r.unitNumber}`)).toEqual(["D-120:1031"]);
      // A co seat sits next to another driver's primary seat that was open when it began.
      for (const c of open.filter((r) => r.seat === "co")) {
        const p = open.find((r) => r.assetType === "truck" && r.unitNumber === c.unitNumber && r.seat !== "co");
        expect(p && p.driverNumber !== c.driverNumber && p.startedAt <= c.startedAt, `${c.driverNumber} co seat of ${c.unitNumber}`).toBe(true);
      }
      expect(d.assignments.filter((a) => a.endedDaysAgo !== null)).toHaveLength(2);
      // Truck 1040 is free: the end-to-end checks give it to a pre-hire driver.
      expect(open.some((r) => r.unitNumber === "1040")).toBe(false);
    });
  });

  describe("trailer hooks", () => {
    const now = new Date("2026-11-14T15:30:00Z");
    const hooks = hookPeriods(d.hooks, now);
    const open = hooks.filter((h) => h.endedAt === null);

    it("demo room: trucks 1031 to 1039 pull trailers 27721 to 27729, the other room has none", () => {
      expect(open.map((h) => `${h.truckUnit}:${h.trailerUnit}`).sort()).toEqual(Array.from({ length: 9 }, (_, i) => `${1031 + i}:${27721 + i}`));
      expect(OTHER_ROOM_MASTER_DATA.hooks).toEqual([]);
    });

    it("no truck and no trailer has two open hooks", () => {
      expect(new Set(open.map((h) => h.truckUnit)).size).toBe(open.length);
      expect(new Set(open.map((h) => h.trailerUnit)).size).toBe(open.length);
    });

    it("every hook names units of the room, and closed hooks end after they start and not later than now", () => {
      const trucks = new Set(d.trucks.map((t) => t.unit_number));
      const trailers = new Set(d.trailers.map((t) => t.unit_number));
      for (const h of hooks) {
        expect(trucks.has(h.truckUnit), `truck ${h.truckUnit}`).toBe(true);
        expect(trailers.has(h.trailerUnit), `trailer ${h.trailerUnit}`).toBe(true);
        expect(h.startedAt.getTime()).toBeLessThanOrEqual(now.getTime());
        if (h.endedAt) {
          expect(h.endedAt.getTime(), `${h.truckUnit}/${h.trailerUnit}`).toBeGreaterThan(h.startedAt.getTime());
          expect(h.endedAt.getTime(), `${h.truckUnit}/${h.trailerUnit} ends in the future`).toBeLessThanOrEqual(now.getTime());
        }
      }
    });

    // Half-open periods [start, end), an open hook runs on forever. The database guards only open hooks
    // (one per truck, one per trailer), so closed history that overlaps would be saved as it is, and a load
    // on such a day could get a different trailer in the database than in these tests.
    const hookClashes = (hs: ReturnType<typeof hookPeriods>): string[] => {
      const out: string[] = [];
      const overlap = (a: (typeof hs)[number], b: (typeof hs)[number]) =>
        a.startedAt.getTime() < (b.endedAt?.getTime() ?? Infinity) && b.startedAt.getTime() < (a.endedAt?.getTime() ?? Infinity);
      for (let i = 0; i < hs.length; i++) {
        for (let j = i + 1; j < hs.length; j++) {
          const [a, b] = [hs[i], hs[j]];
          if ((a.truckUnit === b.truckUnit || a.trailerUnit === b.trailerUnit) && overlap(a, b)) out.push(`${a.truckUnit}/${a.trailerUnit} × ${b.truckUnit}/${b.trailerUnit}`);
        }
      }
      return out;
    };

    it("no truck and no trailer is in two hooks at once, closed history included", () => {
      expect(hookClashes(hooks)).toEqual([]);
    });

    it("the overlap check catches closed history that runs into the next hook, on either side", () => {
      const at = (truckUnit: string, trailerUnit: string, startedDaysAgo: number, endedDaysAgo: number | null) => ({ truckUnit, trailerUnit, startedDaysAgo, endedDaysAgo });
      // 1033 pulls 27731 until 29 days ago, but 27723 from 30 days ago: one day with two trailers.
      expect(hookClashes(hookPeriods([at("1033", "27731", 300, 29), at("1033", "27723", 30, null)], now))).toEqual(["1033/27731 × 1033/27723"]);
      // One trailer on two trucks for a day.
      expect(hookClashes(hookPeriods([at("1040", "27730", 400, 39), at("1041", "27730", 40, 10)], now))).toEqual(["1040/27730 × 1041/27730"]);
      // Back to back is fine: the old hook ends the moment the new one starts.
      expect(hookClashes(hookPeriods([at("1033", "27731", 300, 30), at("1033", "27723", 30, null)], now))).toEqual([]);
    });

    it("an open hook sits on a truck its driver holds, and starts after that truck period starts", () => {
      const trucks = assignmentPeriods(d.assignments, now).filter((r) => r.assetType === "truck" && r.endedAt === null && r.seat !== "co");
      for (const h of open) {
        const driver = `D-10${Number(h.trailerUnit) - 27721 + 1}`;
        const t = trucks.find((r) => r.unitNumber === h.truckUnit);
        expect(t?.driverNumber, `truck ${h.truckUnit}`).toBe(driver);
        expect(t!.startedAt.getTime()).toBeLessThan(h.startedAt.getTime());
      }
    });

    it("leaves active truck 1040 without a trailer and four active trailers free, for hooking on the screens", () => {
      // Pinned, not counted: 1040 is the truck e2e/master-data.spec.ts gives to D-110, and the free
      // trailers are named by the e2e specs (27730 live, 27735 safety and phone).
      const active = (xs: readonly { unit_number: string; status?: string }[]) => xs.filter((x) => x.status === "active").map((x) => x.unit_number);
      expect(active(d.trucks).filter((u) => !open.some((h) => h.truckUnit === u))).toEqual(["1040"]);
      expect(active(d.trailers).filter((u) => !open.some((h) => h.trailerUnit === u))).toEqual(["27730", "27731", "27735", "27736"]);
    });

    it("an offset of 0 days means now, not later", () => {
      const [r] = hookPeriods([{ truckUnit: "1", trailerUnit: "2", startedDaysAgo: 3, endedDaysAgo: 0 }], now);
      expect(r.endedAt?.getTime()).toBe(now.getTime());
    });
  });

  it("has one expired and two soon-expiring truck inspections", () => {
    const tones = d.trucks.map((t) => expiryTone(unitFormFields(t, today, {}).annual_inspection_expires_on || null, today));
    expect(tones.filter((x) => x === "bad")).toHaveLength(1);
    expect(tones.filter((x) => x === "warn")).toHaveLength(2);
    expect(expiryTone(unitFormFields(d.trucks.find((t) => t.unit_number === "1031")!, today, {}).annual_inspection_expires_on, today)).toBe("bad");
  });

  it("has two expired CDLs (suspended D-111; active D-116, company rules) and one medical card that expires within 30 days", () => {
    const tone = (k: "cdl_expires_on" | "medical_card_expires_on") => d.drivers.map((x) => expiryTone(formFields(x.fields, today)[k] || null, today));
    expect(tone("cdl_expires_on").filter((x) => x === "bad")).toHaveLength(2);
    expect(tone("cdl_expires_on").filter((x) => x === "warn")).toHaveLength(0);
    expect(tone("medical_card_expires_on").filter((x) => x === "warn")).toHaveLength(1);
    expect(tone("medical_card_expires_on").filter((x) => x === "bad")).toHaveLength(0);
  });

  it("has the planned statuses", () => {
    const count = (xs: readonly { status?: string }[]) => xs.reduce<Record<string, number>>((acc, x) => ({ ...acc, [x.status!]: (acc[x.status!] ?? 0) + 1 }), {});
    expect(count(d.trucks)).toEqual({ active: 10, needs_repair: 1, out_of_service: 1, on_hold: 1, for_sale: 1 });
    expect(count(d.trailers)).toEqual({ active: 13, needs_repair: 1, inactive: 1, for_sale: 1 });
    expect(count(d.drivers.map((x) => x.fields))).toEqual({ active: 11, pre_hire: 1, suspended: 1, terminated: 1 });
    expect(count(d.customers)).toEqual({ active: 10, prospect: 1, inactive: 1, do_not_use: 1 });
  });

  it("0032: the demo room's own names are used, a truck has no expiration date, an ELD and a toll device", () => {
    const labels = (d.fleetOptions ?? []).map((o) => o.label);
    const used = [...d.trucks, ...d.trailers].flatMap((u) => Object.values(u.own ?? {}));
    expect(new Set(used)).toEqual(new Set(labels));
    const ids = Object.fromEntries((d.fleetOptions ?? []).map((o) => [fleetOptionKey(o.kind, o.label), SOME_ID]));
    // A name is matched with its kind: an ownership name never fills the type picker.
    expect(unitFormFields({ unit_number: "X1", status: "active", equipment_type: "dry_van", own: { equipment_type: "Lease to own" } }, today, ids).equipment_type).toBe("dry_van");
    const t1043 = parseTruckForm(unitFormFields(d.trucks.find((t) => t.unit_number === "1043")!, today, ids), today);
    expect(t1043).toMatchObject({ ok: true, value: { ownership: "custom", ownership_option_id: SOME_ID } });
    expect(parseTrailerForm(unitFormFields(d.trailers.find((t) => t.unit_number === "27736")!, today, ids), today)).toMatchObject({ ok: true, value: { equipment_type: "custom" } });
    expect(parseTruckForm(unitFormFields(d.trucks.find((t) => t.unit_number === "1038")!, today, ids), today)).toMatchObject({
      ok: true,
      value: { registration_no_expiry: true, registration_expires_on: null, eld_mac_address: "02:54:4D:53:10:38", toll_device_number: "TMS-0001038" },
    });
  });

  it("has 14 dry vans of 53 ft, one reefer and one Conestoga of 48 ft (the room's own type; a flatbed only if it was archived)", () => {
    // As seeded: the own name wins over the row's preset (unitFormFields with the room's ids).
    const ids = Object.fromEntries((d.fleetOptions ?? []).map((o) => [fleetOptionKey(o.kind, o.label), SOME_ID]));
    const kinds = d.trailers.map((t) => {
      const r = parseTrailerForm(unitFormFields(t, today, ids), today);
      if (!r.ok) throw new Error(t.unit_number);
      return r.value.equipment_type === "custom" ? `${t.own?.equipment_type} ${r.value.length_ft}` : `${r.value.equipment_type} ${r.value.length_ft}`;
    });
    expect(kinds.filter((k) => k === "dry_van 53")).toHaveLength(14);
    expect(kinds.filter((k) => k.startsWith("reefer"))).toHaveLength(1);
    expect(kinds.filter((k) => k === "Conestoga 48")).toHaveLength(1);
    expect(kinds.filter((k) => k.startsWith("flatbed"))).toHaveLength(0);
    expect(d.trailers.find((t) => t.unit_number === "27736")).toMatchObject({ equipment_type: "flatbed", own: { equipment_type: "Conestoga" } });
  });

  it("uses invented street names and an unmistakably fictional do-not-use customer", () => {
    expect(d.customers.find((c) => c.status === "do_not_use")?.name).toBe("Example Freight Brokers");
    const streets = [...d.places, ...OTHER_ROOM_MASTER_DATA.places].map((p) => p.address_line1);
    expect(new Set(streets).size).toBe(streets.length);
    expect(d.places.find((p) => p.is_banned === "on")?.address_line1).toBe("180 Nowhere Dock Rd");
  });

  it("has one active broker with declined credit and rating 1, with an invented name (point 9's warning)", () => {
    const risky = d.customers.filter((c) => c.credit_status === "declined");
    expect(risky.map((c) => [c.name, c.status, c.rating])).toEqual([["Redline Freight Partners", "active", "1"]]);
  });

  it("uses only reserved phone numbers and test or local e-mail domains", () => {
    const all = JSON.stringify([DEMO_MASTER_DATA, OTHER_ROOM_MASTER_DATA]);
    for (const m of all.matchAll(/"(?:phone)":"([^"]*)"/g)) expect(m[1].replace(/\D/g, "")).toMatch(/^1?\d{3}55501\d{2}$/);
    for (const m of all.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+)/g)) expect(m[1]).toMatch(/\.(test|local)$/);
  });
});

describe("addDays", () => {
  it("counts calendar days from the given date across month, year and leap-day edges", () => {
    expect(addDays("2026-11-14", 0)).toBe("2026-11-14");
    expect(addDays("2026-11-14", 17)).toBe("2026-12-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09"); // a daylight-saving day is still one calendar day
  });

  it("refuses anything but a calendar date", () => {
    expect(() => addDays("2026-11-14T00:00:00Z", 1)).toThrow();
  });
});
