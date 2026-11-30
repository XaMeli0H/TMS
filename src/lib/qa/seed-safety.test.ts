// Safety (Phase 7): the seed's papers and accidents (scripts/seed-data/safety.ts)
// are ones the app could have saved, name the master data's own drivers and
// units, and give the Expirations list every state and the log every status.
import { DEMO_MASTER_DATA, OTHER_ROOM_MASTER_DATA } from "../../../scripts/seed-data/master-data";
import { SAFETY_ACCIDENTS, SAFETY_PAPERS } from "../../../scripts/seed-data/safety";
import { addDays, expirationState } from "@/lib/safety/expirations";
import { itemKindsFor } from "@/lib/safety/model";

const TODAY = "2026-11-15";
const ROOMS = { demo: DEMO_MASTER_DATA, other: OTHER_ROOM_MASTER_DATA } as const;

describe("seed: Safety", () => {
  for (const [room, data] of Object.entries(ROOMS) as [keyof typeof ROOMS, (typeof ROOMS)[keyof typeof ROOMS]][]) {
    it(`${room}: every paper fits its owner's type, names a live owner, and is named when it is Other`, () => {
      const owners = {
        driver: data.drivers.filter((d) => d.fields.status !== "terminated").map((d) => d.fields.driver_number),
        truck: data.trucks.map((t) => t.unit_number),
        trailer: data.trailers.map((t) => t.unit_number),
      };
      for (const p of SAFETY_PAPERS[room]) {
        expect(itemKindsFor(p.owner)).toContain(p.kind);
        expect(owners[p.owner]).toContain(p.number);
        expect(Boolean(p.title)).toBe(p.kind === "other");
      }
      const keys = SAFETY_PAPERS[room].filter((p) => p.kind !== "other").map((p) => `${p.owner}:${p.number}:${p.kind}`);
      expect(new Set(keys).size).toBe(keys.length);
    });

    it(`${room}: accidents name the room's drivers and units, with unique descriptions`, () => {
      const list = SAFETY_ACCIDENTS[room];
      expect(new Set(list.map((a) => a.description)).size).toBe(list.length);
      for (const a of list) {
        if (a.driver) expect(data.drivers.map((d) => d.fields.driver_number)).toContain(a.driver);
        if (a.truck) expect(data.trucks.map((t) => t.unit_number)).toContain(a.truck);
        if (a.trailer) expect(data.trailers.map((t) => t.unit_number)).toContain(a.trailer);
        if (a.closed) expect(a.closed.daysAgo).toBeLessThan(a.daysAgo);
        expect(a.statusDaysAgo).toBeLessThanOrEqual(a.daysAgo);
        expect(Boolean(a.closed)).toBe(a.status === "closed");
        if (a.closed) expect(a.statusDaysAgo).toBe(a.closed.daysAgo);
      }
    });
  }

  it("Demo Carrier has an accident in every status", () => {
    expect(new Set(SAFETY_ACCIDENTS.demo.map((a) => a.status))).toEqual(new Set(["open", "waiting_police_report", "waiting_insurance", "in_repair", "closed"]));
  });

  it("Demo Carrier has papers in every state, and an open and a closed accident", () => {
    const states = new Set(SAFETY_PAPERS.demo.map((p) => expirationState(addDays(TODAY, p.expiresIn), TODAY)));
    expect([...states].sort()).toEqual(["expired", "expiring", "ok"]);
    expect(SAFETY_ACCIDENTS.demo.filter((a) => a.closed)).toHaveLength(1);
    expect(SAFETY_ACCIDENTS.demo.filter((a) => !a.closed).length).toBeGreaterThan(0);
  });
});
