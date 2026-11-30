// The one-line-per-room output of scripts/telematics-sync.mjs, kept apart so a
// unit test can check it without running a sweep or sending any request
// (src/lib/telematics/sync-script.test.ts). Pure: a result in, a string out.

/** The automatic import's check, when the run held one: " · auto import 2 added 1 skipped 0 plates" or " · auto import <code>". */
function autoImport(r) {
  const a = r.autoImport;
  if (!a) return "";
  return a.code ? ` · auto import ${a.code}` : ` · auto import ${a.added} added ${a.skipped} skipped ${a.plates} plates`;
}

/** The vitals step's count, when the run reported one: " 7 vitals" or " 0 vitals · vitals skipped budget". */
function vitals(r) {
  if (typeof r.vitals !== "number") return r.vitalsSkipped ? ` · vitals skipped ${r.vitalsSkipped}` : "";
  return ` ${r.vitals} vitals${r.vitalsSkipped ? ` · vitals skipped ${r.vitalsSkipped}` : ""}`;
}

/** The trailer step's count, when the run reported one: " 3 trailers", " 3 trailers 1 dropped" or " 0 trailers · trailers skipped budget". */
function trailers(r) {
  if (typeof r.trailers !== "number") return r.trailersSkipped ? ` · trailers skipped ${r.trailersSkipped}` : "";
  const dropped = r.trailersDropped ? ` ${r.trailersDropped} dropped` : "";
  return ` ${r.trailers} trailers${dropped}${r.trailersSkipped ? ` · trailers skipped ${r.trailersSkipped}` : ""}`;
}

/** The camera still step's count, when the run reported one: " 2 stills" or " 0 stills · stills skipped budget". */
function stills(r) {
  if (typeof r.stills !== "number") return r.stillsSkipped ? ` · stills skipped ${r.stillsSkipped}` : "";
  return ` ${r.stills} stills${r.stillsSkipped ? ` · stills skipped ${r.stillsSkipped}` : ""}`;
}

/** "<room id> ok 12 positions 9 clocks 7 vitals 3 trailers 2 stills", "<room id> auth", "<room id> skipped budget". */
export function line(r) {
  if (r.skipped) return `${r.organizationId} skipped ${r.skipped}`;
  if (r.ok) return `${r.organizationId} ok ${r.positions} positions ${r.clocks} clocks${vitals(r)}${trailers(r)}${stills(r)}${autoImport(r)}`;
  return `${r.organizationId} ${r.code ?? "internal"}${autoImport(r)}`;
}
