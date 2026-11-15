// GET /api/maps/token: a fresh MapKit JS token for the live map's
// authorizationCallback. Only people who may open the live map (requireModule("dispatch") first, the page's own guard); 404 when
// Apple Maps is not configured, so the browser falls back to the MapLibre map.
// The body is the token alone; nothing about the key or the environment is
// ever returned or logged. Every response is no-store.
import { requireModule } from "@/lib/auth/guards";
import { appleMapsConfig, signMapKitToken } from "@/lib/maps/apple-token";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(): Promise<Response> {
  await requireModule("dispatch");
  const config = appleMapsConfig();
  if (!config) return new Response("Not found", { status: 404, headers: NO_STORE });
  let token: string;
  try {
    token = signMapKitToken(config);
  } catch {
    return new Response("Token unavailable", { status: 500, headers: NO_STORE });
  }
  return new Response(token, { status: 200, headers: { ...NO_STORE, "content-type": "text/plain; charset=utf-8" } });
}
