// The load card's miles lines (spec 2026-12-01, "Where numbers show"): the
// planned miles, the actual ones when any is known, and the rate per loaded
// and per all miles (loadRpm: actual when present). Pure.
import { formatMiles } from "@/lib/format/distance";
import { loadRpm } from "./money";

export interface CardMilesInput {
  loaded_mi: number | null;
  empty_mi: number | null;
  loaded_mi_estimated: boolean;
  empty_mi_estimated: boolean;
  actual_loaded_mi?: number | null;
  actual_empty_mi?: number | null;
}

const part = (v: number | null, est: boolean) => (v === null ? "—" : `${formatMiles(v)} mi${est ? " est." : ""}`);
const perMile = (rate: string) => rate.replace(/\/mi$/, "");

/**
 * "Loaded 1,240 mi est. · Empty 85 mi est. · Total 1,325 mi"; "Actual 1,262 + 91 = 1,353 mi"
 * (a missing part, and then the total, is a dash); "RPM $2.41 loaded · $2.26 all-mile (est.)".
 * `rateCents` is rateBasisCents of the charges. Each line null when it has nothing to say.
 */
export function cardMiles(l: CardMilesInput, rateCents: number): { planned: string | null; actual: string | null; rpm: string | null } {
  const al = l.actual_loaded_mi ?? null;
  const ae = l.actual_empty_mi ?? null;
  const planned = l.loaded_mi === null && l.empty_mi === null ? null : `Loaded ${part(l.loaded_mi, l.loaded_mi_estimated)} · Empty ${part(l.empty_mi, l.empty_mi_estimated)} · Total ${formatMiles((l.loaded_mi ?? 0) + (l.empty_mi ?? 0))} mi`;
  const actual = al === null && ae === null ? null : `Actual ${al === null ? "—" : formatMiles(al)} + ${ae === null ? "—" : formatMiles(ae)} = ${al !== null && ae !== null ? formatMiles(al + ae) : "—"} mi`;
  let rpm: string | null = null;
  if (rateCents > 0) {
    const r = loadRpm({ rate_cents: rateCents, loaded_mi: l.loaded_mi, empty_mi: l.empty_mi, actual_loaded_mi: al, actual_empty_mi: ae });
    if (r.loaded) rpm = `RPM ${perMile(r.loaded)} loaded${r.allMile ? ` · ${perMile(r.allMile)} all-mile` : ""} (${r.allMileActual ? "actual" : "est."})`;
  }
  return { planned, actual, rpm };
}
