import type { Miles, TripLoad, TripStop } from "./types";

/**
 * The trip's shared order of stops and its miles (point 5, spec sections E–G).
 * Pure: the trip actions, the trip panel and the seed import it. The database
 * function that writes the order checks the same rules (0046).
 */

const tenths = (mi: number) => Math.round(mi * 10);
const fromTenths = (t: number) => t / 10;

function bySequence(stops: readonly TripStop[]): Map<string, TripStop[]> {
  const out = new Map<string, TripStop[]>();
  for (const s of stops) out.set(s.load_id, [...(out.get(s.load_id) ?? []), s]);
  for (const list of out.values()) list.sort((a, b) => a.sequence - b.sequence);
  return out;
}

/** Departed stops first, then by appointment start; each load's own sequence is kept. */
export function defaultOrder(stops: readonly TripStop[]): string[] {
  const queues = [...bySequence(stops).values()].map((q) => [...q]);
  const out: string[] = [];
  const before = (a: TripStop, b: TripStop) => (a.departed !== b.departed ? a.departed : a.appointment_start < b.appointment_start);
  for (;;) {
    let best: TripStop[] | null = null;
    for (const q of queues) if (q.length && (!best || before(q[0], best[0]))) best = q;
    if (!best) return out;
    out.push(best.shift()!.stop_id);
  }
}

/** Every stop exactly once, each load's sequence kept, departed stops before the others. */
export function orderProblem(stops: readonly TripStop[], order: readonly string[]): null | "trip_order_invalid" {
  const byId = new Map(stops.map((s) => [s.stop_id, s]));
  if (order.length !== stops.length || new Set(order).size !== order.length) return "trip_order_invalid";
  const lastSeq = new Map<string, number>();
  let open = false;
  for (const id of order) {
    const s = byId.get(id);
    if (!s) return "trip_order_invalid";
    const prev = lastSeq.get(s.load_id);
    if (prev !== undefined && s.sequence < prev) return "trip_order_invalid";
    lastSeq.set(s.load_id, s.sequence);
    if (!s.departed) open = true;
    else if (open) return "trip_order_invalid";
  }
  return null;
}

/** The order with `stopId` moved one place; null when it leaves the list, breaks a rule, or moves a departed stop. */
export function moveInOrder(stops: readonly TripStop[], order: readonly string[], stopId: string, delta: -1 | 1): string[] | null {
  const i = order.indexOf(stopId);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= order.length) return null;
  if (stops.some((s) => s.departed && (s.stop_id === order[i] || s.stop_id === order[j]))) return null;
  const next = [...order];
  [next[i], next[j]] = [next[j], next[i]];
  return orderProblem(stops, next) ? null : next;
}

/**
 * The order after the stops changed: gone stops leave; a new stop goes right
 * after its load's previous stop, or before its next one when it is the first,
 * and never inside the departed prefix. A load with nothing in the order goes last.
 * The result is always one save_trip_plan takes: see `savable`.
 */
export function withNewStops(order: readonly string[], stops: readonly TripStop[]): string[] {
  const byId = new Map(stops.map((s) => [s.stop_id, s]));
  const out = order.filter((id) => byId.has(id));
  const fresh = stops.filter((s) => !out.includes(s.stop_id)).sort((a, b) => (a.load_id === b.load_id ? a.sequence - b.sequence : a.load_id < b.load_id ? -1 : 1));
  for (const s of fresh) {
    const own = out.map((id, pos) => ({ s: byId.get(id)!, pos })).filter((x) => x.s.load_id === s.load_id);
    const prev = own.filter((x) => x.s.sequence < s.sequence).at(-1);
    const next = own.find((x) => x.s.sequence > s.sequence);
    let at = prev ? prev.pos + 1 : next ? next.pos : out.length;
    let departed = 0;
    while (departed < out.length && byId.get(out[departed])!.departed) departed++;
    at = Math.max(at, departed);
    out.splice(at, 0, s.stop_id);
  }
  return savable(out, byId);
}

/** Each load's places in `list` filled with that load's stops in its own sequence. */
function inOwnSequence(list: readonly TripStop[]): TripStop[] {
  const queues = bySequence(list);
  return list.map((s) => queues.get(s.load_id)!.shift()!);
}

/**
 * The order as the trip stands now: the departed stops first, in the order
 * they were departed (whatever was planned), then the open ones as planned;
 * each load's own sequence kept.
 */
function savable(order: readonly string[], byId: ReadonlyMap<string, TripStop>): string[] {
  const list = order.map((id) => byId.get(id)!);
  const at = (s: TripStop) => (s.departed_at ? Date.parse(s.departed_at) : null);
  const departed = list
    .filter((s) => s.departed)
    .sort((a, b) => {
      const [x, y] = [at(a), at(b)];
      return x === null || y === null ? 0 : x - y;
    });
  return [...inOwnSequence(departed), ...inOwnSequence(list.filter((s) => !s.departed))].map((s) => s.stop_id);
}

/** `total` split by `weights` in 0.1 units, largest remainder first; equal when every weight is 0. */
export function splitTotal(total: number, weights: ReadonlyMap<string, number>): Map<string, number> {
  const keys = [...weights.keys()];
  const out = new Map<string, number>();
  if (keys.length === 0) return out;
  const t = tenths(total);
  const sum = keys.reduce((a, k) => a + Math.max(0, weights.get(k)!), 0);
  const w = (k: string) => (sum > 0 ? Math.max(0, weights.get(k)!) / sum : 1 / keys.length);
  const raw = keys.map((k) => ({ k, exact: t * w(k) }));
  const floors = raw.map((r) => ({ ...r, units: Math.floor(r.exact) }));
  let left = t - floors.reduce((a, r) => a + r.units, 0);
  const order = [...floors].sort((a, b) => b.exact - b.units - (a.exact - a.units));
  for (const r of order) {
    if (left <= 0) break;
    r.units += 1;
    left -= 1;
  }
  for (const r of floors) out.set(r.k, fromTenths(r.units));
  return out;
}

const nulls = (ordered: readonly TripStop[]) => new Map<string, Miles>([...new Set(ordered.map((s) => s.load_id))].map((id) => [id, { loaded_mi: null, empty_mi: null }]));

/**
 * Each load's share of the chain's miles. `legMiles` is the route over the
 * stops in order: the empty deadhead legs first, then one leg per pair of
 * neighbouring stops. A loaded leg is split equally among the loads on board;
 * a leg with nobody on board is the empty miles of the load of its end stop;
 * the deadhead is the empty miles of the first stop's load. Without legs for
 * every pair the shares are unknown (null).
 */
export function legShares(ordered: readonly TripStop[], legMiles: readonly { miles: number; empty: boolean }[] | null): Map<string, Miles> {
  const legs = legMiles?.filter((l) => !l.empty) ?? [];
  if (!legMiles || ordered.length < 2 || legs.length !== ordered.length - 1) return nulls(ordered);
  const loaded = new Map<string, number>();
  const empty = new Map<string, number>();
  for (const s of ordered) {
    loaded.set(s.load_id, 0);
    empty.set(s.load_id, 0);
  }
  const add = (m: Map<string, number>, id: string, t: number) => m.set(id, m.get(id)! + t);
  const deadhead = legMiles.filter((l) => l.empty).reduce((a, l) => a + tenths(l.miles), 0);
  add(empty, ordered[0].load_id, deadhead);
  const firstPickup = new Map<string, number>();
  const lastDelivery = new Map<string, number>();
  ordered.forEach((s, pos) => {
    if (s.stop_type === "pickup" && !firstPickup.has(s.load_id)) firstPickup.set(s.load_id, pos);
    if (s.stop_type === "delivery") lastDelivery.set(s.load_id, pos);
  });
  legs.forEach((leg, k) => {
    const onBoard = [...firstPickup.keys()].filter((id) => firstPickup.get(id)! <= k && (lastDelivery.get(id) ?? -1) >= k + 1);
    if (onBoard.length === 0) {
      add(empty, ordered[k + 1].load_id, tenths(leg.miles));
      return;
    }
    for (const [id, mi] of splitTotal(leg.miles, new Map(onBoard.map((id) => [id, 1])))) add(loaded, id, tenths(mi));
  });
  return new Map([...loaded.keys()].map((id) => [id, { loaded_mi: fromTenths(loaded.get(id)!), empty_mi: fromTenths(empty.get(id)!) }]));
}

/**
 * Frozen loads keep their stored miles; the trip's total minus theirs goes to
 * the other loads in their shares' proportion (never below zero).
 */
export function withFrozen(shares: ReadonlyMap<string, Miles>, loads: readonly TripLoad[]): Map<string, Miles> {
  const out = new Map<string, Miles>();
  const frozen = loads.filter((l) => l.frozen && shares.has(l.id));
  const open = [...shares.keys()].filter((id) => !frozen.some((l) => l.id === id));
  for (const l of frozen) out.set(l.id, { loaded_mi: l.loaded_mi, empty_mi: l.empty_mi });
  const part = (key: keyof Miles) => {
    const all = [...shares.values()].map((m) => m[key]);
    if (all.some((v) => v === null)) {
      for (const id of open) out.set(id, { ...(out.get(id) ?? { loaded_mi: null, empty_mi: null }), [key]: null });
      return;
    }
    const total = all.reduce<number>((a, v) => a + v!, 0);
    const kept = frozen.reduce((a, l) => a + (l[key] ?? 0), 0);
    const split = splitTotal(Math.max(0, total - kept), new Map(open.map((id) => [id, shares.get(id)![key]!])));
    for (const id of open) out.set(id, { ...(out.get(id) ?? { loaded_mi: null, empty_mi: null }), [key]: split.get(id)! });
  };
  part("loaded_mi");
  part("empty_mi");
  return out;
}

/** The trip's gross, miles and RPM (rate basis = all charges but lumper, as on the load card), RPM in whole cents. */
export function tripTotals(
  loads: readonly TripLoad[],
  miles: ReadonlyMap<string, Miles>,
): { grossCents: number; loadedMi: number | null; emptyMi: number | null; rpmLoadedCents: number | null; rpmAllCents: number | null } {
  const grossCents = loads.reduce((a, l) => a + l.total_cents, 0);
  const basis = loads.reduce((a, l) => a + l.rate_basis_cents, 0);
  const m = loads.map((l) => miles.get(l.id) ?? { loaded_mi: null, empty_mi: null });
  if (m.length === 0 || m.some((x) => x.loaded_mi === null)) return { grossCents, loadedMi: null, emptyMi: null, rpmLoadedCents: null, rpmAllCents: null };
  const loadedMi = fromTenths(m.reduce((a, x) => a + tenths(x.loaded_mi!), 0));
  const emptyMi = fromTenths(m.reduce((a, x) => a + tenths(x.empty_mi ?? 0), 0));
  const allMi = fromTenths(tenths(loadedMi) + tenths(emptyMi));
  return {
    grossCents,
    loadedMi,
    emptyMi,
    rpmLoadedCents: loadedMi > 0 ? Math.round(basis / loadedMi) : null,
    rpmAllCents: allMi > 0 ? Math.round(basis / allMi) : null,
  };
}
