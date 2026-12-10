// GET /api/platform/speed?step=ping|parts — the speed check in Platform
// settings (src/components/platform/speed-check.tsx). Platform admins only:
// anyone else gets 404, as the platform pages. Reads nothing of a room and
// writes nothing.
//
// ping:  only the guard every page runs; the browser times the round trip.
// parts: the guard, then each part of a page's start timed again on the
//        server: the JWT checked locally (getClaims), a round trip to Auth
//        (getUser) and one database read.
import { requirePlatform } from "@/lib/auth/guards";
import type { SpeedProbe } from "@/lib/platform/speed";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** False after the first request this server instance answered: a cold start shows as true once. */
let warm = false;

const ms = (from: number) => Math.round((performance.now() - from) * 10) / 10;

export async function GET(request: Request): Promise<Response> {
  const session = await requirePlatform({ page: true });
  const started = performance.now();
  const cold = !warm;
  warm = true;
  const probe: SpeedProbe = { region: process.env.VERCEL_REGION ?? "local", cold, serverMs: 0 };

  if (new URL(request.url).searchParams.get("step") === "parts") {
    const supabase = await createClient();
    let t = performance.now();
    const { data: claims } = await supabase.auth.getClaims();
    const claimsMs = ms(t);
    t = performance.now();
    await supabase.auth.getUser();
    const getUserMs = ms(t);
    t = performance.now();
    await supabase.from("profiles").select("id").eq("id", session.userId).maybeSingle();
    probe.parts = { claims: claimsMs, getUser: getUserMs, db: ms(t) };
    probe.alg = claims?.header?.alg ?? "unknown";
  }

  probe.serverMs = ms(started);
  return Response.json(probe, { headers: { "cache-control": "no-store" } });
}
