/**
 * Speed check (Platform settings): the numbers of one run, measured in the
 * owner's browser. Each measure is repeated; a failed sample is null.
 */

export type SpeedSummary = { median: number; min: number; max: number; count: number };

export type SpeedRow = {
  label: string;
  /** Browser time of each round, ms (null when the request failed). */
  total: (number | null)[];
  /** Server time of each round, ms, as the server reported it (empty when it reports none). */
  server: (number | null)[];
};

export type SpeedRun = {
  at: string;
  rounds: number;
  region: string;
  alg: string;
  coldRounds: number;
  rows: SpeedRow[];
  errors: string[];
};

/** What the speed check's server route answers (src/app/api/platform/speed/route.ts). */
export type SpeedProbe = {
  region: string;
  cold: boolean;
  serverMs: number;
  /** Present for the parts step: time of each part on the server, ms (claims: the JWT checked locally; getUser: a round trip to Auth; db: one database read). */
  parts?: { claims: number; getUser: number; db: number };
  alg?: string;
};

export function summarize(samples: readonly (number | null)[]): SpeedSummary | null {
  const ok = samples.filter((s): s is number => s !== null).sort((a, b) => a - b);
  if (ok.length === 0) return null;
  const mid = Math.floor(ok.length / 2);
  const median = ok.length % 2 === 1 ? ok[mid] : (ok[mid - 1] + ok[mid]) / 2;
  return { median: Math.round(median), min: Math.round(ok[0]), max: Math.round(ok[ok.length - 1]), count: ok.length };
}

/** The run as plain text, one line per measure, for the owner to paste into a message. */
export function formatSpeedReport(run: SpeedRun): string {
  const lines = [`Speed check ${run.at} · ${run.rounds} rounds · server ${run.region} · sign-in ${run.alg} · cold starts ${run.coldRounds}`];
  for (const row of run.rows) {
    const total = summarize(row.total);
    if (!total) {
      lines.push(`${row.label}: not measured`);
      continue;
    }
    let line = `${row.label}: total median ${total.median} ms (${total.min}–${total.max})`;
    const server = summarize(row.server);
    if (server) line += `, server ${server.median} ms, road ${Math.max(0, total.median - server.median)} ms`;
    if (total.count < run.rounds) line += `, ${total.count} of ${run.rounds} measured`;
    lines.push(line);
  }
  for (const e of run.errors) lines.push(`Error: ${e}`);
  return lines.join("\n");
}
