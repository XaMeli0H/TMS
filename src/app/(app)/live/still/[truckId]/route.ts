// GET /live/still/[truckId]: a truck's last road-camera still, for the unit card.
// Samsara's link never leaves the server: it is read with the service role,
// fetched here (10 s in all, an image type, at most 5 MB) and the bytes are sent
// on. Samsara answers its link with a redirect to where the image is stored: up
// to three hops are followed by hand, each to a public https name only. Anything missing, foreign, expired or failing is a plain 404;
// so is a user without the Live map. The link is never logged or returned.
import { requireModule } from "@/lib/auth/guards";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import { failureReason, isGenericType, isRasterType, isSamsaraHost, mediaType, redirectTarget, servedType, STILL_FETCH_TIMEOUT_MS, STILL_MAX_BYTES, STILL_MAX_REDIRECTS, typeReason } from "@/lib/telematics/still-image";
import { readStillLink } from "@/lib/telematics/stills";
import { SIM_STILL_URL } from "@/lib/telematics/types";

export const dynamic = "force-dynamic";

/** For the simulator's link marker (SIM_STILL_URL): the demo picture, served by the app itself. */
const DEMO_STILL = "/demo/camera-still.png";

/** One log line per refused upstream answer: a reason code only, never the link, its host or an error message. */
const refuse = (reason: string) => {
  console.error(`[stills] still not served: ${reason}`);
  return notFound();
};

const notFound = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" } });

/** The body's bytes; the refusal reason without any ("empty") or past the cap ("too_large", the read is cancelled there). */
async function readCapped(res: Response): Promise<Uint8Array | "empty" | "too_large"> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > STILL_MAX_BYTES) {
    await res.body?.cancel().catch(() => {});
    return "too_large";
  }
  if (!res.body) return "empty";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > STILL_MAX_BYTES) {
      await reader.cancel().catch(() => {});
      return "too_large";
    }
    chunks.push(value);
  }
  if (size === 0) return "empty";
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

async function serve(s: { organization: { id: string } | null }, truckId: string): Promise<Response> {
  if (!s.organization || !isUuid(truckId)) return notFound();
  const id = truckId.toLowerCase();
  const supabase = await createClient();
  const { data, error } = await supabase.from("truck_camera_stills").select("kind, taken_at, url_expires_at").eq("organization_id", s.organization.id).eq("truck_id", id).maybeSingle();
  if (error) console.error("[stills] row read failed:", error.code);
  const row = data as { url_expires_at: string } | null;
  if (!row || !(Date.parse(row.url_expires_at) > Date.now())) return notFound();
  const link = await readStillLink(s.organization.id, id);
  if (!link || !(Date.parse(link.expiresAt) > Date.now())) return notFound();
  if (link.url === SIM_STILL_URL) return new Response(null, { status: 302, headers: { location: DEMO_STILL, "cache-control": "private, max-age=60" } });
  if (!isSamsaraHost(link.url)) return refuse("host");
  try {
    // One timeout for the whole chain, the body included.
    const signal = AbortSignal.timeout(STILL_FETCH_TIMEOUT_MS);
    let url = link.url;
    let res: Response;
    for (let hop = 0; ; hop++) {
      res = await fetch(url, { redirect: "manual", signal, headers: { accept: "image/*" } });
      if (![301, 302, 303, 307, 308].includes(res.status)) break;
      await res.body?.cancel().catch(() => {});
      if (hop >= STILL_MAX_REDIRECTS) return refuse("redirect_loop");
      const next = redirectTarget(url, res.headers.get("location"));
      if (!next) return refuse("redirect_host");
      url = next;
    }
    const upstreamType = mediaType(res.headers.get("content-type"));
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      return refuse(`status_${res.status}`);
    }
    if (!isRasterType(upstreamType) && !isGenericType(upstreamType)) {
      await res.body?.cancel().catch(() => {});
      return refuse(typeReason(upstreamType));
    }
    const bytes = await readCapped(res);
    if (typeof bytes === "string") return refuse(bytes);
    const type = servedType(upstreamType, bytes);
    if (!type) return refuse(typeReason(upstreamType));
    return new Response(bytes as BodyInit, {
      status: 200,
      headers: { "content-type": type, "content-length": String(bytes.byteLength), "cache-control": "private, max-age=60", "x-content-type-options": "nosniff" },
    });
  } catch (e) {
    // Timeout, refused redirect, network failure: the error text may quote the link, so only names and codes are logged.
    return refuse(failureReason(e));
  }
}

export async function GET(_request: Request, ctx: { params: Promise<{ truckId: string }> }): Promise<Response> {
  try {
    const s = await requireModule("dispatch");
    const { truckId } = await ctx.params;
    return await serve(s, truckId);
  } catch {
    // No session, no Live map (requireModule redirects): a missing picture, not a page.
    return notFound();
  }
}
