// Fix round 2, ruling 2: every producer of an update's `changes` stores only
// column-style keys with {from, to} pairs — what record_audit_event (migration
// 0001) now accepts. A producer that broke the rule would turn its save into
// "saved but not recorded".
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CUSTOMER_FIELDS } from "@/lib/customers/model";
import { DRIVER_FIELDS } from "@/lib/drivers/model";
import { diffValues } from "@/lib/masterdata/diff";
import { PLACE_FIELDS } from "@/lib/places/model";
import { TEAM_FIELDS } from "@/lib/teams/model";
import { TRAILER_FIELDS } from "@/lib/trailers/model";
import { TRUCK_FIELDS } from "@/lib/trucks/model";
import { LOAD_AUDIT_FIELDS } from "./feed";
import { loadUpdatePayload, type ChangeCharge, type ChangeStop } from "./load-changes";
import { CHANGE_KEY, changesProblem } from "./shape";

describe("changesProblem (the rule record_audit_event applies)", () => {
  it("accepts column-style keys with exactly {from, to}", () => {
    expect(changesProblem({})).toBeNull();
    expect(changesProblem({ changes: {} })).toBeNull();
    expect(changesProblem({ changes: { notes: { from: null, to: "x" }, a1_b: { from: 1, to: 2 }, ["a".repeat(63)]: { from: 1, to: 2 } } })).toBeNull();
  });

  it("refuses the reviewer's forged keys and their near variants, and anything but a pair", () => {
    const pair = { from: "not_ready", to: "paid" };
    for (const changes of [
      { "billing status from Not ready to Paid": 1 },
      { billing_status_from_Not_ready_to_Paid: 1 },
      { "billing_status ": pair },
      { Billing_status: pair },
      { "1status": pair },
      { _status: pair },
      { "billing-status": pair },
      { "billing_status​": pair },
      { ["a".repeat(64)]: pair },
      { notes: 1 },
      { notes: null },
      { notes: [1, 2] },
      { notes: { from: 1 } },
      { notes: { from: 1, to: 2, note: "x" } },
    ]) {
      expect(changesProblem({ changes }), JSON.stringify(changes)).not.toBeNull();
    }
    for (const changes of [[], "x", 1, null]) expect(changesProblem({ changes })).not.toBeNull();
  });
});

describe("every producer of `changes` conforms", () => {
  it("the shared diff helper: pairs only, for the keys it is given", () => {
    const before = { status: "active", notes: null, odometer_mi: 10, vin: "" };
    const after = { status: "needs_repair", notes: "x", odometer_mi: 12, vin: null, year: 2020 };
    expect(changesProblem({ changes: diffValues(before, after) })).toBeNull();
  });

  it("the master-data forms: every field a form parses is a column-style key with a label, so its update row is shown and accepted", () => {
    const maps: Record<string, Record<string, unknown>> = {
      trucks: TRUCK_FIELDS,
      trailers: TRAILER_FIELDS,
      drivers: DRIVER_FIELDS,
      teams: TEAM_FIELDS,
      customers: CUSTOMER_FIELDS,
      places: PLACE_FIELDS,
    };
    for (const [dir, labels] of Object.entries(maps)) {
      const keys = [...readFileSync(join("src/lib", dir, "form.ts"), "utf8").matchAll(/^\s+(\w+): \{ kind: /gm)].map((m) => m[1]);
      expect(keys.length, dir).toBeGreaterThan(0);
      for (const k of keys) {
        expect(k, `${dir}.${k}`).toMatch(CHANGE_KEY);
        expect(Object.hasOwn(labels, k), `${dir}: the field ${k} has no label in its FIELDS map`).toBe(true);
      }
    }
  });

  it("the load's update: its fields, stops and charges (a reorder is a flag beside the changes, not a pair)", () => {
    const stop = (id: string, type: string): ChangeStop => ({ id, stop_type: type, place_id: "p", appointment_start: "2030-01-01T00:00:00Z", appointment_end: null, reference: null, notes: null });
    const charge = (id: string, cents: number): ChangeCharge => ({ id, kind: "misc", amount_cents: cents, description: null });
    const before = { load: { customer_id: "c1", notes: null, driver_id: "d1" }, stops: [stop("s1", "pickup"), stop("s2", "delivery")], charges: [charge("a", 100), charge("b", 200)] };
    const fields = ["customer_id", "notes", "driver_id"] as const;
    const edited = loadUpdatePayload(fields, before, { load: { customer_id: "c2", notes: "x", driver_id: "d1" }, stops: [stop("s1", "pickup")], charges: [charge("a", 100)] });
    expect(edited).toEqual({ changes: { customer_id: { from: "c1", to: "c2" }, notes: { from: null, to: "x" }, stops: { from: 2, to: 1 }, charges: { from: 300, to: 100 } } });
    expect(changesProblem(edited!)).toBeNull();
    const reordered = loadUpdatePayload(fields, before, { load: before.load, stops: before.stops, charges: [charge("b", 200), charge("a", 100)] });
    expect(reordered).toEqual({ changes: {}, charges_reordered: true });
    expect(changesProblem(reordered!)).toBeNull();
  });

  it("the load's fields (actions/loads.ts LOAD_FIELDS) are column-style and labelled in the load's feed map", () => {
    const text = readFileSync("src/lib/actions/loads.ts", "utf8");
    const list = /const LOAD_FIELDS = \[([\s\S]*?)\] as const;/.exec(text)?.[1] ?? "";
    const keys = [...list.matchAll(/"(\w+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(10);
    for (const k of [...keys, "stops", "charges"]) {
      expect(k).toMatch(CHANGE_KEY);
      expect(Object.hasOwn(LOAD_AUDIT_FIELDS, k), k).toBe(true);
    }
  });

  it("no other file builds `changes` (team and settings record before/after; the load's builder is load-changes.ts, the dispatcher reassign's is reassign.ts)", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []));
    const producers = walk("src").filter((f) => /\{\s*changes\s*[,}:]/.test(readFileSync(f, "utf8")));
    expect(producers.sort()).toEqual(["src/lib/audit/load-changes.ts", "src/lib/dispatchers/reassign.ts", "src/lib/masterdata/mutate.ts"]);
  });
});
