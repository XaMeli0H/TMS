import "server-only";
import { clientIp } from "@/lib/platform/login-limit";
import { MAX_DRIVER_BODY_BYTES } from "./driver-rules";
import { driverConfirm, driverStart, type DriverAnswer } from "./driver-upload";

// The HTTP edge of the driver upload link's routes (/api/u/<token>/start and
// /confirm, Phase 4 task 5): read a small JSON body, answer JSON that is never
// cached, indexed or sent on with a referrer. The route files only hand over.

/** Headers on every driver answer. */
export const DRIVER_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
};

/** Marks a body that was too large, not JSON, or not sent as JSON: the logic answers invalid_input once the link is known. */
export const UNREADABLE = Symbol("unreadable");

/**
 * The request's JSON body, read up to MAX_DRIVER_BODY_BYTES and no further.
 * Only `application/json` is read: a cross-site form cannot send it without a
 * preflight this app never answers.
 */
export async function readDriverBody(request: Request): Promise<unknown> {
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return UNREADABLE;
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_DRIVER_BODY_BYTES) return UNREADABLE;
  if (!request.body) return UNREADABLE;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_DRIVER_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return UNREADABLE;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return UNREADABLE;
  }
}

export function driverResponse(a: DriverAnswer): Response {
  return Response.json(a.body, { status: a.status, headers: DRIVER_HEADERS });
}

type Ctx = { params: Promise<{ token: string }> };

/** POST /api/u/<token>/start. */
export async function handleDriverStart(request: Request, ctx: Ctx): Promise<Response> {
  const { token } = await ctx.params;
  return driverResponse(await driverStart(token, clientIp(request.headers), await readDriverBody(request)));
}

/** POST /api/u/<token>/confirm. */
export async function handleDriverConfirm(request: Request, ctx: Ctx): Promise<Response> {
  const { token } = await ctx.params;
  return driverResponse(await driverConfirm(token, clientIp(request.headers), await readDriverBody(request)));
}
