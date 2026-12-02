// The rate confirmation reads per room (platform settings page): pure sum.

export interface RateConUsageRow {
  organizationId: string;
  roomName: string;
  reads: number;
  inputTokens: number;
  outputTokens: number;
}

/** Sums `rows` per room, most reads first, then room name; a room without a known name shows its id. */
export function summarizeRateConReads(
  rows: readonly { organization_id: string; input_tokens: number; output_tokens: number }[],
  names: ReadonlyMap<string, string>,
): RateConUsageRow[] {
  const by = new Map<string, RateConUsageRow>();
  for (const r of rows) {
    const u = by.get(r.organization_id) ?? { organizationId: r.organization_id, roomName: names.get(r.organization_id) ?? r.organization_id, reads: 0, inputTokens: 0, outputTokens: 0 };
    u.reads += 1;
    u.inputTokens += r.input_tokens;
    u.outputTokens += r.output_tokens;
    by.set(r.organization_id, u);
  }
  return [...by.values()].sort((a, b) => b.reads - a.reads || a.roomName.localeCompare(b.roomName));
}
