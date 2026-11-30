// Linking Samsara trailers to TMS trailers by name. A wrong trailer on a truck
// is worse than none, so a link is made only when it is one to one:
//
// - the name and the unit number are split into runs of letters and digits and
//   upper-cased; a unit fits a name when the unit's runs stand in a row among
//   the name's runs ("27730" and "T-27730" both fit "Trailer T-27730");
// - a unit without a digit ("DRY") is never linked;
// - a name that fits several units is `several_trailers`; a unit that several
//   names fit makes each of those names `shared_trailer`; a name that fits no
//   unit is `no_trailer`. None of these links anything.
//
// Pure: no I/O, so the sync and a settings screen can share it.

import type { TelematicsTrailer } from "./types";

export interface TrailerMatch {
  trailerId: string;
  externalId: string;
}

export interface UnlinkedTrailer {
  externalId: string;
  name: string;
  reason: "no_trailer" | "several_trailers" | "shared_trailer";
  /** The units in question: the contested trailer for shared_trailer, every fitting one for several_trailers. */
  trailerIds: string[];
}

function runs(s: string): string[] {
  return s
    .split(/[^\p{L}\p{N}]+/u)
    .filter((r) => r !== "")
    .map((r) => r.toUpperCase());
}

/** Whether `part` stands in a row inside `whole`. */
function inARow(whole: readonly string[], part: readonly string[]): boolean {
  if (part.length === 0 || part.length > whole.length) return false;
  for (let i = 0; i + part.length <= whole.length; i++) {
    if (part.every((r, j) => whole[i + j] === r)) return true;
  }
  return false;
}

export function matchTrailers(
  trailers: readonly { id: string; unit_number: string }[],
  provider: readonly TelematicsTrailer[],
): { matched: TrailerMatch[]; unlinked: UnlinkedTrailer[] } {
  const units = trailers
    .map((t) => ({ id: t.id, runs: runs(t.unit_number) }))
    .filter((u) => u.runs.some((r) => /\p{N}/u.test(r)));

  const fits = provider.map((p) => {
    const name = runs(p.name);
    return units.filter((u) => inARow(name, u.runs)).map((u) => u.id);
  });
  const namesOf = new Map<string, number>();
  for (const ids of fits) for (const id of new Set(ids)) namesOf.set(id, (namesOf.get(id) ?? 0) + 1);

  const matched: TrailerMatch[] = [];
  const unlinked: UnlinkedTrailer[] = [];
  provider.forEach((p, i) => {
    const ids = [...new Set(fits[i])];
    const base = { externalId: p.externalId, name: p.name };
    if (ids.length === 0) unlinked.push({ ...base, reason: "no_trailer", trailerIds: [] });
    else if (ids.length > 1) unlinked.push({ ...base, reason: "several_trailers", trailerIds: ids });
    else if ((namesOf.get(ids[0]) ?? 0) > 1) unlinked.push({ ...base, reason: "shared_trailer", trailerIds: ids });
    else matched.push({ trailerId: ids[0], externalId: p.externalId });
  });
  return { matched, unlinked };
}
