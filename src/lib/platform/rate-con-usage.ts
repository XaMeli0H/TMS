import "server-only";
import { requirePlatform } from "@/lib/auth/guards";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { summarizeRateConReads, type RateConUsageRow } from "./rate-con-usage-core";

export type { RateConUsageRow } from "./rate-con-usage-core";

// Rate confirmation reads of every room for the platform settings page: a
// cross-room read, like the rooms list (room-queries.ts), so it calls
// requirePlatform() itself and reads through the service client.

/** Reads and tokens per room over the last `days` days, most reads first. */
export async function rateConUsage(days = 30): Promise<RateConUsageRow[]> {
  await requirePlatform();
  const svc = createAdminClient();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = await readAll<{ organization_id: string; input_tokens: number; output_tokens: number }>((from, to) =>
    svc
      .from("rate_con_reads")
      .select("organization_id, input_tokens, output_tokens")
      .gte("created_at", since)
      .order("id")
      .range(from, to),
  );
  const ids = [...new Set(rows.map((r) => r.organization_id))];
  if (ids.length === 0) return [];
  const { data, error } = await svc.from("organizations").select("id, name").in("id", ids);
  if (error) throw new Error(`rate con usage: rooms: ${error.message}`);
  return summarizeRateConReads(rows, new Map((data ?? []).map((o) => [o.id as string, o.name as string])));
}
