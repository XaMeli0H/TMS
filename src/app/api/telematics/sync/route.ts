// GET and POST /api/telematics/sync: the once-a-minute cron sweep of every
// enabled room. Vercel Cron calls with GET and `Authorization: Bearer
// $CRON_SECRET`; the local script and a manual trigger POST. Both are the same
// guarded handler.
//
// Public as this exact path only (src/lib/auth/public-paths.ts), because the
// caller has no session; the shared secret is the only key. A session cookie
// is never read here and never runs the sweep. The response carries room ids,
// counts and codes only: no names, no error text, no token. Other methods get
// Next's own 405. Every response is no-store.

import { cronSecretMatches } from "@/lib/telematics/cron-auth";
import type { RoomSyncResult } from "@/lib/telematics/sync-core";
import { syncAllRooms } from "@/lib/telematics/sync-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const NO_STORE = { "cache-control": "no-store" };

/** Only the fields a cron log needs; anything else on a result is dropped. */
function publicResult(r: RoomSyncResult): RoomSyncResult {
  const out: RoomSyncResult = { organizationId: r.organizationId, ok: r.ok, positions: r.positions, clocks: r.clocks };
  if (r.skipped) out.skipped = r.skipped;
  if (r.code) out.code = r.code;
  if (r.rejected) out.rejected = { future: r.rejected.future, invalid: r.rejected.invalid, unmatched: r.rejected.unmatched };
  if (r.rejectedClocks) {
    const c = r.rejectedClocks;
    out.rejectedClocks = { future: c.future, invalid: c.invalid, unmatched: c.unmatched, ambiguous: c.ambiguous };
  }
  if (r.autoImport) {
    const a = r.autoImport;
    out.autoImport = { added: a.added, skipped: a.skipped, plates: a.plates, ...(a.code ? { code: a.code } : {}) };
  }
  return out;
}

async function handle(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.trim() === "") {
    return Response.json({ error: "not_configured" }, { status: 503, headers: NO_STORE });
  }
  if (!cronSecretMatches(request.headers.get("authorization"), secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  try {
    const rooms = await syncAllRooms();
    return Response.json({ rooms: rooms.map(publicResult) }, { headers: NO_STORE });
  } catch {
    return Response.json({ error: "internal" }, { status: 500, headers: NO_STORE });
  }
}

export const GET = handle;
export const POST = handle;
