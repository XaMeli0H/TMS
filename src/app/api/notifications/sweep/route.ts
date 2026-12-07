// GET and POST /api/notifications/sweep: the once-a-minute notifications sweep
// of every room (spec B "Sweep"), called by pg_cron through
// supabase/cloud/schedule-notifications.sql with `Authorization: Bearer
// $CRON_SECRET`. Public as this exact path only (src/lib/auth/public-paths.ts):
// the caller has no session, the shared secret is the only key. The response
// carries room ids, counts and codes only. Every response is no-store.

import { sweepAllRooms } from "@/lib/notifications/server";
import { cronSecretMatches } from "@/lib/telematics/cron-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const NO_STORE = { "cache-control": "no-store" };

async function handle(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.trim() === "") {
    return Response.json({ error: "not_configured" }, { status: 503, headers: NO_STORE });
  }
  if (!cronSecretMatches(request.headers.get("authorization"), secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  try {
    const rooms = await sweepAllRooms();
    return Response.json(
      { rooms: rooms.map((r) => ({ organizationId: r.organizationId, ok: r.ok, ...(r.code ? { code: r.code } : {}), ...(r.skipped ? { skipped: true } : {}), created: r.created ?? 0, pushed: r.pushed ?? 0, resolved: r.resolved ?? 0, archived: r.archived ?? 0 })) },
      { headers: NO_STORE },
    );
  } catch {
    return Response.json({ error: "internal" }, { status: 500, headers: NO_STORE });
  }
}

export const GET = handle;
export const POST = handle;
