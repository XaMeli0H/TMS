import type { LiveTruckRow, LoadListRow } from "@/types/database";
import { placePrefill } from "@/lib/places/prefill";
import { compassPoint, coordinatesText, newPlaceHref, speedText, truckLoads, unitHos, vitalsView, ENGINE_TEXT, LOW_FUEL_PERCENT, VITALS_STALE_MIN } from "./unit-card";

describe("compassPoint", () => {
  it("names the nearest of eight points, wrapping any angle", () => {
    expect(compassPoint(0)).toBe("N");
    expect(compassPoint(22)).toBe("N");
    expect(compassPoint(23)).toBe("NE");
    expect(compassPoint(100)).toBe("E");
    expect(compassPoint(180)).toBe("S");
    expect(compassPoint(315)).toBe("NW");
    expect(compassPoint(359)).toBe("N");
    expect(compassPoint(-90)).toBe("W");
    expect(compassPoint(450)).toBe("E");
  });

  it("has nothing to say without a finite heading", () => {
    expect(compassPoint(null)).toBeNull();
    expect(compassPoint(undefined)).toBeNull();
    expect(compassPoint(Number.NaN)).toBeNull();
  });
});

describe("speedText", () => {
  it("speed and heading, either alone, or nothing", () => {
    expect(speedText(54.4, 315)).toBe("54 mph · heading NW");
    expect(speedText(0, null)).toBe("0 mph");
    expect(speedText(null, 90)).toBe("Heading E");
    expect(speedText(null, null)).toBeNull();
  });
});

describe("coordinatesText and newPlaceHref", () => {
  it("six decimals at most, trailing zeros dropped", () => {
    expect(coordinatesText(41.8781, -87.6298)).toBe("41.8781, -87.6298");
    expect(coordinatesText(41.123456789, -87.1)).toBe("41.123457, -87.1");
  });

  it("opens New place with the point and the label, which the Places form reads back", () => {
    const href = newPlaceHref(41.52, -88.08, "1200 W Main St, Joliet, IL 60431");
    expect(href).toBe("/places?new=1&lat=41.52&lng=-88.08&label=1200+W+Main+St%2C+Joliet%2C+IL+60431");
    const sp = Object.fromEntries(new URL(href, "https://tms.internal").searchParams);
    expect(placePrefill(sp)).toEqual({ lat: "41.52", lng: "-88.08", name: "1200 W Main St, Joliet, IL 60431", address_line1: "1200 W Main St", city: "Joliet", state: "IL", zip: "60431" });
  });

  it("leaves the label out when there is none", () => {
    expect(newPlaceHref(41.52, -88.08, null)).toBe("/places?new=1&lat=41.52&lng=-88.08");
    expect(newPlaceHref(41.52, -88.08, "  ")).toBe("/places?new=1&lat=41.52&lng=-88.08");
  });
});

describe("unitHos", () => {
  const row = (o: Partial<LiveTruckRow>) =>
    ({ duty_status: "driving", drive_remaining_min: 125, shift_remaining_min: 300, cycle_remaining_min: 2460, hos_captured_at: "2026-11-16T19:30:00Z", ...o }) as LiveTruckRow;

  it("the live view's clock as HosTiles reads it", () => {
    expect(unitHos(row({}))).toEqual({ duty_status: "driving", drive_remaining_min: 125, shift_remaining_min: 300, cycle_remaining_min: 2460, captured_at: "2026-11-16T19:30:00Z" });
    expect(unitHos(row({ duty_status: null }))?.duty_status).toBe("unknown");
  });

  it("no clock without a usable report time", () => {
    expect(unitHos(row({ hos_captured_at: null }))).toBeNull();
    expect(unitHos(row({ hos_captured_at: "not a time" }))).toBeNull();
  });
});

describe("truckLoads", () => {
  const load = (id: string, o: Partial<LoadListRow>) => ({ id, load_number: `2611-${id}`, status: "en_route_to_receiver", truck_id: "T1", first_pickup_at: "2026-11-16T10:00:00Z", ...o }) as LoadListRow;

  it("the load under way and the earliest planned one after it", () => {
    const loads = [
      load("3", { status: "assigned", first_pickup_at: "2026-11-19T10:00:00Z" }),
      load("2", { status: "assigned", first_pickup_at: "2026-11-18T10:00:00Z" }),
      load("1", { status: "loaded" }),
      load("9", { truck_id: "T2" }),
    ];
    const r = truckLoads(loads, "T1", "1");
    expect(r.current?.id).toBe("1");
    expect(r.next?.id).toBe("2");
  });

  it("the live view's active load first among loads under way, else the earliest pickup", () => {
    const loads = [load("1", { first_pickup_at: "2026-11-15T10:00:00Z" }), load("2", { first_pickup_at: "2026-11-16T10:00:00Z" })];
    expect(truckLoads(loads, "T1", "2").current?.id).toBe("2");
    expect(truckLoads(loads, "T1", null).current?.id).toBe("1");
  });

  it("only planned loads: no current one, the next is the earliest (no pickup time last)", () => {
    const loads = [load("1", { status: "assigned", first_pickup_at: null }), load("2", { status: "assigned", first_pickup_at: "2026-11-18T10:00:00Z" })];
    expect(truckLoads(loads, "T1", "2")).toEqual({ current: null, next: loads[1] });
  });

  it("nothing for a truck without active loads; delivered or booked rows are not the truck's load", () => {
    expect(truckLoads([load("1", { status: "delivered" }), load("2", { status: "booked" })], "T1", null)).toEqual({ current: null, next: null });
    expect(truckLoads([], "T1", null)).toEqual({ current: null, next: null });
  });
});

describe("vitalsView", () => {
  const NOW = new Date("2026-11-16T20:00:00Z");
  const TZ = "America/Chicago";
  const ago = (min: number) => new Date(NOW.getTime() - min * 60000).toISOString();
  const v = (o = {}) => ({ fuel_percent: 62, fuel_at: ago(5), engine_state: "on" as const, engine_at: ago(20), ...o });

  it("constants", () => {
    expect(LOW_FUEL_PERCENT).toBe(15);
    expect(VITALS_STALE_MIN).toBe(60);
    expect(ENGINE_TEXT).toEqual({ on: "Engine on", idle: "Idling", off: "Engine off" });
  });

  it("nothing without vitals", () => {
    expect(vitalsView(null, NOW, TZ)).toEqual({ fuel: null, engine: null });
  });

  it("a normal reading", () => {
    const r = vitalsView(v(), NOW, TZ);
    expect(r.fuel).toEqual({ text: "Fuel 62%", low: false, at: ago(5), ago: "5 min ago", stale: false });
    expect(r.engine).toEqual({ state: "on", text: "Engine on", at: ago(20) });
  });

  it("each engine state has its text", () => {
    expect(vitalsView(v({ engine_state: "idle" }), NOW, TZ).engine?.text).toBe("Idling");
    expect(vitalsView(v({ engine_state: "off" }), NOW, TZ).engine?.text).toBe("Engine off");
  });

  it("low fuel: 15 is low, 16 is not; 0 and 100 are valid", () => {
    expect(vitalsView(v({ fuel_percent: 15 }), NOW, TZ).fuel).toMatchObject({ text: "Low fuel 15%", low: true });
    expect(vitalsView(v({ fuel_percent: 16 }), NOW, TZ).fuel).toMatchObject({ text: "Fuel 16%", low: false });
    expect(vitalsView(v({ fuel_percent: 0 }), NOW, TZ).fuel).toMatchObject({ text: "Low fuel 0%", low: true });
    expect(vitalsView(v({ fuel_percent: 100 }), NOW, TZ).fuel).toMatchObject({ text: "Fuel 100%" });
  });

  it("stale only when older than 60 minutes", () => {
    expect(vitalsView(v({ fuel_at: ago(60) }), NOW, TZ).fuel?.stale).toBe(false);
    expect(vitalsView(v({ fuel_at: ago(61) }), NOW, TZ).fuel).toMatchObject({ stale: true, ago: "1 h ago" });
    const old = vitalsView(v({ engine_at: ago(200) }), NOW, TZ).engine;
    expect(old).toEqual({ state: "on", text: "Engine on", at: ago(200) });
    expect(old).not.toHaveProperty("ago");
    expect(old).not.toHaveProperty("stale");
  });

  it("a time in the future reads as now", () => {
    expect(vitalsView(v({ fuel_at: ago(-3) }), NOW, TZ).fuel).toMatchObject({ ago: "now", stale: false });
  });

  it("a part is null on missing or unreadable value or time, or fuel out of range", () => {
    expect(vitalsView(v({ fuel_percent: null }), NOW, TZ).fuel).toBeNull();
    expect(vitalsView(v({ fuel_at: null }), NOW, TZ).fuel).toBeNull();
    expect(vitalsView(v({ fuel_at: "garbage" }), NOW, TZ).fuel).toBeNull();
    expect(vitalsView(v({ fuel_percent: -1 }), NOW, TZ).fuel).toBeNull();
    expect(vitalsView(v({ fuel_percent: 101 }), NOW, TZ).fuel).toBeNull();
    expect(vitalsView(v({ fuel_percent: Number.NaN }), NOW, TZ).fuel).toBeNull();
    expect(vitalsView(v({ engine_state: null }), NOW, TZ).engine).toBeNull();
    expect(vitalsView(v({ engine_state: "weird" as never }), NOW, TZ).engine).toBeNull();
    expect(vitalsView(v({ engine_at: null }), NOW, TZ).engine).toBeNull();
    expect(vitalsView(v({ engine_at: "nope" }), NOW, TZ).engine).toBeNull();
    expect(vitalsView(v({ engine_at: null }), NOW, TZ).fuel).not.toBeNull();
  });
});
