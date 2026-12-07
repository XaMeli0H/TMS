// Apple's road time for late risk (decision 432). Server only. One stop per
// call; what leaves the server is the truck's position rounded to 2 decimals
// and the stop's coordinates rounded to 4, no names, no ids. Never throws: any
// failure is null and late risk falls back to the time rule.
//
// The answer is kept in this process as an arrival time per stop, so between
// calls (at most one per stop in ETA_CALL_EVERY_MIN) the sweep still has a road
// answer instead of flipping to the time rule and back. Each server instance
// has its own map; a cold one simply asks again.
import "server-only";
import { appleCall } from "@/lib/maps/apple-client";
import { ETA_CALL_EVERY_MIN, needsEtaCall, type EtaStop, type TruckPosition } from "./eta";

const KEEP_MS = 30 * 60_000;
const MAX_ENTRIES = 2000;
const known = new Map<string, { calledAt: number; arriveAt: number | null }>();

/** For tests. */
export function resetRoadEtaState(): void {
  known.clear();
}

async function askApple(from: TruckPosition, to: { lat: number; lng: number }): Promise<number | null> {
  const r = await appleCall("/v1/etas", {
    origin: `${from.lat.toFixed(2)},${from.lng.toFixed(2)}`,
    destinations: `${to.lat.toFixed(4)},${to.lng.toFixed(4)}`,
    transportType: "Automobile",
  });
  if (!r.ok) return null;
  const etas = (r.body as { etas?: unknown } | null)?.etas;
  const s = Array.isArray(etas) ? (etas[0] as { expectedTravelTimeSeconds?: unknown } | undefined)?.expectedTravelTimeSeconds : undefined;
  return typeof s === "number" && Number.isFinite(s) && s >= 0 && s < 7 * 86_400 ? s : null;
}

/** The road time from the position to the stop now, asking Apple only when `needsEtaCall` says so. */
export async function roadEtaFor(stopId: string, stop: EtaStop, position: TruckPosition | null, now: Date, ask = askApple): Promise<{ seconds: number } | null> {
  const t = now.getTime();
  const prev = known.get(stopId);
  if (prev !== undefined && t - prev.calledAt > KEEP_MS) known.delete(stopId);
  const last = known.get(stopId);
  if (position !== null && stop.lat !== null && stop.lng !== null && needsEtaCall(stop, position, last ? new Date(last.calledAt).toISOString() : null, now)) {
    let seconds: number | null = null;
    try {
      seconds = await ask(position, { lat: stop.lat, lng: stop.lng });
    } catch {
      seconds = null;
    }
    if (known.size >= MAX_ENTRIES) known.delete(known.keys().next().value as string);
    known.set(stopId, { calledAt: t, arriveAt: seconds === null ? null : t + seconds * 1000 });
    return seconds === null ? null : { seconds };
  }
  if (last && last.arriveAt !== null && t - last.calledAt < ETA_CALL_EVERY_MIN * 60_000 * 3) {
    return { seconds: Math.max(0, (last.arriveAt - t) / 1000) };
  }
  return null;
}
