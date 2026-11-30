import { milesText, trailerLines, trailerView, type TrailerFix } from "./trailer-pairing";

const NOW = new Date("2026-11-29T18:00:00Z");
const MI_PER_DEG = (3958.8 * Math.PI) / 180;
const minAgo = (m: number, s = 0) => new Date(NOW.getTime() - m * 60000 - s * 1000).toISOString();
/** A fix `northMi` miles north and `eastMi` miles east of the base point (heading north unless given). */
const fix = (o: Partial<TrailerFix> & { northMi?: number; eastMi?: number } = {}): TrailerFix => {
  const { northMi = 0, eastMi = 0, ...rest } = o;
  return { lat: 41.5 + northMi / MI_PER_DEG, lng: -88 + eastMi / (MI_PER_DEG * Math.cos((41.5 * Math.PI) / 180)), speedMph: 0, headingDeg: 0, at: minAgo(1), label: null, ...rest };
};
const A = "a";
const state = (truck: TrailerFix | null, trailer: TrailerFix | null, now = NOW) => trailerView({ truck, assigned: { id: A, fix: trailer }, others: [], now }).assigned?.state ?? null;
const cand = (id: string, o: Parameters<typeof fix>[0] = {}) => ({ id, unit_number: `U${id}`, fix: fix({ speedMph: 60, ...o }) });
const hook = (truck: TrailerFix, others: ReturnType<typeof cand>[], assigned: { id: string; fix: TrailerFix | null } | null = null) => trailerView({ truck, assigned, others, now: NOW }).movingWith;

describe("assigned trailer: comparable fixes", () => {
  const truck = fix();
  it("0.5 mi is with the truck, 0.51 mi is away (equal times, speed 0)", () => {
    expect(state(truck, fix({ northMi: 0.5 }))).toBe("with_truck");
    expect(state(truck, fix({ northMi: 0.51 }))).toBe("away");
  });
  it("60 mph (the older fix), 60 s apart: 1.4 mi with the truck, 1.6 and 2.6 mi away (0.5 + 1 mi, not more)", () => {
    const t = fix({ at: minAgo(1) });
    const old = (northMi: number) => fix({ speedMph: 60, at: minAgo(2), northMi });
    expect(state(t, old(1.4))).toBe("with_truck");
    expect(state(t, old(1.6))).toBe("away");
    expect(state(t, old(2.6))).toBe("away");
  });
  it("only the OLDER fix's speed counts: a fast newer truck does not widen the allowance", () => {
    expect(state(fix({ speedMph: 60, at: minAgo(1) }), fix({ speedMph: 0, at: minAgo(2), northMi: 1.4 }))).toBe("away");
  });
  it("only the OLDER fix's speed counts when the truck is the older fix: a truck at 0 mph and a newer trailer at 60 mph, 60 s and 1.4 mi apart, are away", () => {
    expect(state(fix({ speedMph: 0, at: minAgo(2) }), fix({ speedMph: 60, at: minAgo(1), northMi: 1.4 }))).toBe("away");
  });
  it("the drop: the trailer's last fix 10 min old at 0 mph, the truck 8 mi on at 60 mph: away", () => {
    expect(state(fix({ speedMph: 60, northMi: 8 }), fix({ at: minAgo(10) }))).toBe("away");
  });
  it("fixes 15 min apart are comparable, 16 min apart are not", () => {
    expect(state(fix({ at: minAgo(1) }), fix({ at: minAgo(16), northMi: 0.4 }))).toBe("with_truck");
    expect(state(fix({ at: minAgo(1) }), fix({ at: minAgo(17), northMi: 0.4 }))).toBe("last_seen");
  });
  it("the allowance is capped at 15 mi (70 mph, 15 min apart: 15.4 with the truck, 16 away)", () => {
    const t = fix({ at: minAgo(1) });
    expect(state(t, fix({ speedMph: 70, at: minAgo(16), northMi: 15.4 }))).toBe("with_truck");
    expect(state(t, fix({ speedMph: 70, at: minAgo(16), northMi: 16 }))).toBe("away");
  });
});

describe("assigned trailer: not comparable or no truck fix", () => {
  it("a trailer fix 120 min old is comparable, 121 min old is not", () => {
    expect(state(fix({ at: minAgo(115) }), fix({ at: minAgo(120) }))).toBe("with_truck");
    expect(state(fix({ at: minAgo(115) }), fix({ at: minAgo(121) }))).toBe("last_seen");
  });
  it("truck fix 110 min old, trailer fix 121 min old: not with the truck", () => {
    expect(state(fix({ at: minAgo(110) }), fix({ at: minAgo(121) }))).toBe("last_seen");
    expect(state(fix({ at: minAgo(110) }), fix({ at: minAgo(121), northMi: 2 }))).toBe("away");
  });
  it("not comparable but within 0.5 mi: last_seen; beyond: away", () => {
    expect(state(fix(), fix({ at: minAgo(30), northMi: 0.5 }))).toBe("last_seen");
    expect(state(fix(), fix({ at: minAgo(30), northMi: 0.6 }))).toBe("away");
  });
  it("a trailer fix 24 h old keeps those rules (near: last_seen, far: away); 24 h + 1 min old is last_seen near and far", () => {
    const t = fix({ at: minAgo(1) });
    expect(state(t, fix({ at: minAgo(24 * 60), northMi: 0.4 }))).toBe("last_seen");
    expect(state(t, fix({ at: minAgo(24 * 60), northMi: 118 }))).toBe("away");
    expect(state(t, fix({ at: minAgo(24 * 60 + 1), northMi: 0.4 }))).toBe("last_seen");
    expect(state(t, fix({ at: minAgo(24 * 60 + 1), northMi: 118 }))).toBe("last_seen");
    const dead = fix({ at: minAgo(24 * 60 + 1), northMi: 118, label: "Joliet, IL" });
    const v = trailerView({ truck: t, assigned: { id: A, fix: dead }, others: [], now: NOW });
    expect(v.assigned).toEqual({ state: "last_seen", label: "Joliet, IL", at: dead.at });
    expect(trailerLines(v, NOW, "America/Chicago")).toEqual([{ text: "Last seen Joliet, IL · 1 d ago", tone: "muted", state: "last_seen" }]);
  });
  it("a truck fix older than 120 min or none: last_seen", () => {
    const a = fix({ label: "Joliet, IL", at: minAgo(130) });
    expect(trailerView({ truck: fix({ at: minAgo(121) }), assigned: { id: A, fix: a }, others: [], now: NOW }).assigned).toEqual({ state: "last_seen", label: "Joliet, IL", at: a.at });
    expect(state(null, a)).toBe("last_seen");
  });
  it("a stale truck fix is last_seen even beside a fresh trailer fix (the truck guard, not the not-comparable branch)", () => {
    expect(state(fix({ at: minAgo(121) }), fix({ at: minAgo(115) }))).toBe("last_seen");
    expect(state(fix({ at: minAgo(121) }), fix({ at: minAgo(115), northMi: 2 }))).toBe("last_seen");
  });
  it("no assigned trailer or no point: assigned null; far trailer: away with miles", () => {
    expect(trailerView({ truck: fix(), assigned: null, others: [], now: NOW }).assigned).toBeNull();
    expect(state(fix(), null)).toBeNull();
    const v = trailerView({ truck: fix(), assigned: { id: A, fix: fix({ northMi: 118 }) }, others: [], now: NOW }).assigned as { miles: number };
    expect(milesText(v.miles)).toBe("118 mi");
  });
});

describe("moving with", () => {
  const truck = fix({ speedMph: 60, northMi: 0, at: minAgo(1) });
  /** 30 s older, at the point the truck had 30 s earlier (0.5 mi back at 60 mph), same heading and speed. */
  const hooked = (o: Parameters<typeof fix>[0] = {}) => cand("h", { at: minAgo(1, 30), northMi: -0.5, ...o });

  it("a true hook is named", () => {
    expect(hook(truck, [hooked()])).toEqual({ id: "h", unit_number: "Uh", besideAssigned: false });
  });
  it("two hooked candidates: nothing", () => {
    expect(hook(truck, [hooked(), { ...hooked(), id: "i" }])).toBeNull();
  });
  it("a moving truck with one stopped paired trailer: nothing", () => {
    expect(hook(truck, [hooked({ speedMph: 0 })])).toBeNull();
  });
  it("a stopped truck: ten stopped trailers within 0.3 mi and one passing at 12 mph: nothing", () => {
    const parked = fix({ speedMph: 0 });
    const ten = Array.from({ length: 10 }, (_, i) => cand(`s${i}`, { speedMph: 0, northMi: 0.02 * i }));
    expect(hook(parked, [...ten, cand("p", { speedMph: 12, northMi: 0.1 })])).toBeNull();
  });
  it("a truck at 9 mph is not moving", () => {
    expect(hook(fix({ speedMph: 9 }), [cand("h", { speedMph: 60 })])).toBeNull();
  });
  it("a stale truck fix: nothing", () => {
    const t = fix({ speedMph: 60, at: minAgo(121) });
    expect(hook(t, [cand("h", { at: minAgo(121) })])).toBeNull();
  });
  it("a candidate moving 9 mph (same spot and time as the truck): nothing; at 10 mph it hooks", () => {
    expect(hook(truck, [cand("h", { at: truck.at, speedMph: 9 })])).toBeNull();
    expect(hook(truck, [cand("h", { at: truck.at, speedMph: 10 })])?.id).toBe("h");
  });
  it("a truck fix 121 min old with a candidate 119 min old (2 min apart): nothing; a candidate 121 min old beside a 119 min truck: nothing", () => {
    expect(hook(fix({ speedMph: 60, at: minAgo(121) }), [cand("h", { at: minAgo(121) })])).toBeNull();
    const t = fix({ speedMph: 60, at: minAgo(119) });
    expect(hook(t, [cand("h", { at: minAgo(119) })])?.id).toBe("h");
    expect(hook(t, [cand("h", { at: minAgo(121), northMi: -2 })])).toBeNull();
    expect(hook(fix({ speedMph: 60, at: minAgo(121) }), [cand("h", { at: minAgo(119), northMi: 2 })])).toBeNull();
  });
  it("a candidate fix older than 120 min: nothing (even beside an equally old truck)", () => {
    const t = fix({ speedMph: 60, at: minAgo(121) });
    expect(trailerView({ truck: t, assigned: null, others: [cand("h", { at: minAgo(121) })], now: NOW }).movingWith).toBeNull();
    // fresh truck, stale candidate: also fails the 2-minute gap
    expect(hook(truck, [cand("h", { at: minAgo(121) })])).toBeNull();
  });
  it("fixes 2 min apart still hook (exact), 3 min apart do not", () => {
    const t = fix({ speedMph: 60, at: minAgo(1) });
    // older by 2 min, 2 mi back at 60 mph: lands on the truck
    expect(hook(t, [cand("h", { at: minAgo(3), northMi: -2 })])?.id).toBe("h");
    expect(hook(t, [cand("h", { at: minAgo(4), northMi: -3 })])).toBeNull();
  });
  it("headings 30 degrees apart hook; 31 and 45 do not", () => {
    // Same spot, equal times: only the heading differs.
    expect(hook(truck, [cand("h", { at: truck.at, headingDeg: 30 })])?.id).toBe("h");
    expect(hook(truck, [cand("h", { at: truck.at, headingDeg: 31 })])).toBeNull();
    expect(hook(truck, [cand("h", { at: truck.at, headingDeg: 45 })])).toBeNull();
    expect(hook({ ...truck, headingDeg: 350 }, [cand("h", { at: truck.at, headingDeg: 20 })])?.id).toBe("h");
  });
  it("an unknown heading on either side: nothing", () => {
    expect(hook(truck, [cand("h", { at: truck.at, headingDeg: null })])).toBeNull();
    expect(hook({ ...truck, headingDeg: null }, [cand("h", { at: truck.at })])).toBeNull();
  });
  it("a convoy neighbour 0.8 mi behind the truck, fixes 1 min apart (the truck older), same heading: nothing (dead reckoning)", () => {
    expect(hook(fix({ speedMph: 60, at: minAgo(2) }), [cand("c", { at: minAgo(1), northMi: -0.8 })])).toBeNull();
  });
  it("a neighbour 1.5 mi behind, its fix a minute older than the truck's: carried 1 mi it is still 0.5 mi short: nothing", () => {
    expect(hook(truck, [cand("c", { at: minAgo(2), northMi: -1.5 })])).toBeNull();
  });
  it("east-bound hook (heading 90, offset in longitude, 2 min older, 2 mi west): named", () => {
    const t = fix({ speedMph: 60, headingDeg: 90, at: minAgo(1) });
    expect(hook(t, [cand("e", { headingDeg: 90, at: minAgo(3), eastMi: -2 })])?.id).toBe("e");
    expect(hook(t, [cand("e", { headingDeg: 90, at: minAgo(3), eastMi: 2 })])).toBeNull();
    expect(hook(t, [cand("e", { headingDeg: 90, at: minAgo(3), eastMi: -2.4 })])).toBeNull();
  });
  it("the OLDER fix's heading and speed carry it: an older candidate at 30 mph heading 80 for 2 min lands 1 mi along 80 degrees", () => {
    const t = fix({ speedMph: 60, headingDeg: 100, at: minAgo(1) });
    const back = (o: { eastMi: number; northMi: number }) => ({ eastMi: -o.eastMi, northMi: -o.northMi });
    const along = { eastMi: Math.sin((80 * Math.PI) / 180), northMi: Math.cos((80 * Math.PI) / 180) };
    expect(hook(t, [cand("o", { speedMph: 30, headingDeg: 80, at: minAgo(3), ...back(along) })])?.id).toBe("o");
    // the same offset by the newer fix's 60 mph (2 mi) would not match
    expect(hook(t, [cand("o", { speedMph: 30, headingDeg: 80, at: minAgo(3), ...back({ eastMi: 2 * along.eastMi, northMi: 2 * along.northMi }) })])).toBeNull();
  });
  it("the same when the TRUCK is the older fix", () => {
    const t = fix({ speedMph: 30, headingDeg: 80, at: minAgo(3) });
    const along = { eastMi: Math.sin((80 * Math.PI) / 180), northMi: Math.cos((80 * Math.PI) / 180) };
    expect(hook(t, [cand("n", { speedMph: 60, headingDeg: 100, at: minAgo(1), ...along })])?.id).toBe("n");
    expect(hook(t, [cand("n", { speedMph: 60, headingDeg: 100, at: minAgo(1), eastMi: 2 * along.eastMi, northMi: 2 * along.northMi })])).toBeNull();
  });
  it("the OLDER fix's heading, with margin: older 60 mph heading 72 for 2 min, newer heading 100 (28 degrees apart); the newer heading would miss by 0.97 mi, their mean by 0.49 mi", () => {
    const along = (h: number, mi: number) => ({ eastMi: mi * Math.sin((h * Math.PI) / 180), northMi: mi * Math.cos((h * Math.PI) / 180) });
    const back = (o: { eastMi: number; northMi: number }) => ({ eastMi: -o.eastMi, northMi: -o.northMi });
    // The candidate is the older fix: 2 mi back along 72 degrees from the truck.
    const t = fix({ speedMph: 60, headingDeg: 100, at: minAgo(1) });
    expect(hook(t, [cand("o", { headingDeg: 72, at: minAgo(3), ...back(along(72, 2)) })])?.id).toBe("o");
    // Where the newer heading would carry it from: nothing.
    expect(hook(t, [cand("o", { headingDeg: 72, at: minAgo(3), ...back(along(100, 2)) })])).toBeNull();
    // The truck is the older fix: the candidate 2 mi on along the truck's 72 degrees.
    const older = fix({ speedMph: 60, headingDeg: 72, at: minAgo(3) });
    expect(hook(older, [cand("n", { headingDeg: 100, at: minAgo(1), ...along(72, 2) })])?.id).toBe("n");
    expect(hook(older, [cand("n", { headingDeg: 100, at: minAgo(1), ...along(100, 2) })])).toBeNull();
  });
  it("the match distance: 0.29 mi off hooks, 0.31 mi off does not (same time, same heading)", () => {
    expect(hook(truck, [cand("h", { at: truck.at, northMi: 0.29 })])?.id).toBe("h");
    expect(hook(truck, [cand("h", { at: truck.at, northMi: 0.31 })])).toBeNull();
  });
  it("a truck at exactly 10 mph hooks", () => {
    expect(hook(fix({ speedMph: 10, at: minAgo(1) }), [cand("h", { at: minAgo(1) })])?.id).toBe("h");
  });
  it("the assigned trailer with the truck plus a neighbour 0.8 mi behind: no moving-with", () => {
    const v = trailerView({ truck, assigned: { id: A, fix: fix({ speedMph: 60 }) }, others: [cand("c", { northMi: -0.8 })], now: NOW });
    expect(v.assigned).toEqual({ state: "with_truck" });
    expect(v.movingWith).toBeNull();
  });
  it("a hooked candidate beside an assigned trailer that is away: named, warn", () => {
    const v = trailerView({ truck, assigned: { id: A, fix: fix({ at: minAgo(10), northMi: -8 }) }, others: [hooked()], now: NOW });
    expect(v.assigned?.state).toBe("away");
    expect(v.movingWith).toEqual({ id: "h", unit_number: "Uh", besideAssigned: true });
  });
  it("the assigned trailer itself never counts as moving-with", () => {
    const v = trailerView({ truck, assigned: { id: "h", fix: fix({ at: minAgo(10), northMi: -8 }) }, others: [hooked()], now: NOW });
    expect(v.movingWith).toBeNull();
  });
  it("an assigned trailer with no point still counts as beside an assigned trailer", () => {
    expect(hook(truck, [hooked()], { id: A, fix: null })?.besideAssigned).toBe(true);
  });
  it("a with-the-truck assigned trailer with a convoy-hooked candidate (the candidate on the truck): nothing, the trailer is with it", () => {
    const v = trailerView({ truck, assigned: { id: A, fix: fix({ speedMph: 60 }) }, others: [hooked()], now: NOW });
    expect(v.movingWith).toBeNull();
  });
});

describe("trailerLines", () => {
  const TZ = "America/Chicago";
  it("exact strings", () => {
    const away = { assigned: { state: "away" as const, miles: 118.2, label: "Joliet, IL", at: minAgo(125) }, movingWith: { id: "x", unit_number: "27845", besideAssigned: true } };
    expect(trailerLines(away, NOW, TZ)).toEqual([
      { text: "Not with the truck · 118 mi away · Joliet, IL · 2 h ago", tone: "warn", state: "away" },
      { text: "Samsara sees 27845 moving with the truck", tone: "warn", state: "moving_with", trailerId: "x", unit: "27845" },
    ]);
    expect(trailerLines({ assigned: { state: "with_truck" }, movingWith: null }, NOW, TZ)).toEqual([{ text: "With the truck", tone: "ok", state: "with_truck" }]);
    expect(trailerLines({ assigned: { state: "last_seen", label: "Joliet, IL", at: minAgo(125) }, movingWith: null }, NOW, TZ)[0]).toMatchObject({ text: "Last seen Joliet, IL · 2 h ago", tone: "muted" });
  });
  it("the place is the provider's label trimmed to City, ST, as the truck list shows it", () => {
    const raw = "I-65 S, Lowell, IN";
    expect(trailerLines({ assigned: { state: "away", miles: 118.2, label: raw, at: minAgo(125) }, movingWith: null }, NOW, TZ)[0].text).toBe("Not with the truck · 118 mi away · Lowell, IN · 2 h ago");
    expect(trailerLines({ assigned: { state: "last_seen", label: raw, at: minAgo(125) }, movingWith: null }, NOW, TZ)[0].text).toBe("Last seen Lowell, IN · 2 h ago");
  });
  it("label left out when null; 3.4 mi; thousands", () => {
    expect(trailerLines({ assigned: { state: "away", miles: 3.4, label: null, at: minAgo(5) }, movingWith: null }, NOW, TZ)[0].text).toBe("Not with the truck · 3.4 mi away · 5 min ago");
    expect(trailerLines({ assigned: { state: "last_seen", label: null, at: minAgo(5) }, movingWith: null }, NOW, TZ)[0].text).toBe("Last seen 5 min ago");
    expect(milesText(9.96)).toBe("10 mi");
    expect(milesText(1804.4)).toBe("1,804 mi");
  });
  it("moving-with tone: warn beside an assigned trailer even without a point, plain without one", () => {
    const m = (besideAssigned: boolean) => trailerLines({ assigned: null, movingWith: { id: "x", unit_number: "27730", besideAssigned } }, NOW, TZ)[0].tone;
    expect(m(true)).toBe("warn");
    expect(m(false)).toBe("plain");
  });
});
