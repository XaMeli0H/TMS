import "server-only";
import { randomUUID } from "node:crypto";
import { documentErrorCode } from "./db-errors";
import { driverCodeForDb, driverFileCode, driverFileRef, driverStatus, parseDriverConfirm, parseDriverStart, type DriverCode } from "./driver-rules";
import { documentPath } from "./paths";
import { countLinkStart, fileDriverDocument, readStoredObject, removeUnfiledObject, resolveUploadLink, signDocumentUpload, sweepUnfiledObjects } from "./storage";
import { hashUploadToken, isWellFormedToken } from "./token";
import { reserveUploadAttempt } from "./upload-limit";
import { judgeStoredObject, planUpload } from "./upload-plan";
import { notifyAfterAction } from "@/lib/notifications/server";
import type { UploadLinkResolved } from "@/types/database";

// The driver upload link's server logic (Phase 4, task 5), shared by the page
// /u/<token> and the routes /api/u/<token>/start and /confirm. No session:
// the token in the path is the only credential, and every input is hostile.
//
// Each request, in this order:
//   1. the limiter counts it per link and per IP (upload-limit.ts) — before
//      the token is even looked at, so a live and a dead token are limited
//      alike; a limiter outage refuses (fails closed);
//   2. the token must have the generated shape, then its SHA-256 is looked up
//      (upload_link_resolve, service key): unknown, expired, revoked, full or
//      closed all answer link_inactive with one status;
//   3. only then is the body interpreted (the routes read it, 2 KB at most,
//      before calling here; nothing in it is looked at before steps 1 and 2).
// The token itself is never logged, stored or answered: only its hash leaves
// this file (to the database). Logs say what failed, never with the token.
//
// start: the kind, name and size (parseDriverStart), then the start is counted
//   on the link (upload_link_start: at most 60 per link, ruling 1), then a
//   one-time upload URL for <room>/<load>/<uuid>.<ext> of the link's own load. The browser is
//   told only `<uuid>.<ext>` to confirm with; the room and load are added
//   here from the link, so a driver can never name another load's object.
// confirm: reads the stored object (size, recorded type, first bytes), judges
//   it as the office path does, files it with upload_link_add_document (which
//   checks the link again under its lock) and removes a refused object.
// Both sweep the load's folder first (sweepUnfiledObjects: unfiled objects
// older than two hours go).

export type DriverAnswer = { status: number; body: Record<string, unknown> };

/** The I/O the logic needs; the routes use the real ones, the tests pass fakes. */
export type DriverDeps = {
  reserve: typeof reserveUploadAttempt;
  resolve: typeof resolveUploadLink;
  begin: typeof countLinkStart;
  sweep: typeof sweepUnfiledObjects;
  sign: typeof signDocumentUpload;
  read: typeof readStoredObject;
  remove: typeof removeUnfiledObject;
  file: typeof fileDriverDocument;
  newFileId: () => string;
  /** The notices a filed document causes (best effort, never throws); absent in tests that do not care. */
  notify?: (org: string, loadId: string) => Promise<void>;
};

const REAL: DriverDeps = {
  reserve: reserveUploadAttempt,
  resolve: resolveUploadLink,
  begin: countLinkStart,
  sweep: sweepUnfiledObjects,
  sign: signDocumentUpload,
  read: readStoredObject,
  remove: removeUnfiledObject,
  file: fileDriverDocument,
  newFileId: randomUUID,
  notify: (org, loadId) => notifyAfterAction(org, ["papers_complete"], { type: "load", id: loadId }),
};

export const refusal = (code: DriverCode): DriverAnswer => ({ status: driverStatus(code), body: { error: code } });

const log = (what: string, e: unknown) => console.error(`[driver-upload] ${what}:`, e instanceof Error ? e.message : String(e));

type Gate = { ok: true; link: UploadLinkResolved; hash: string } | { ok: false; code: DriverCode };

/** Steps 1 and 2 above: the limiter, then the token. */
async function gate(token: string, ip: string, deps: DriverDeps): Promise<Gate> {
  try {
    const r = await deps.reserve(token, ip);
    if (!r.ok) return { ok: false, code: "upload_rate_limited" };
  } catch (e) {
    log("limiter", e);
    return { ok: false, code: "upload_unavailable" };
  }
  if (!isWellFormedToken(token)) return { ok: false, code: "link_inactive" };
  const hash = hashUploadToken(token);
  try {
    const link = await deps.resolve(hash);
    return link ? { ok: true, link, hash } : { ok: false, code: "link_inactive" };
  } catch (e) {
    log("lookup", e);
    return { ok: false, code: "upload_unavailable" };
  }
}

/** What the page shows for a live link: the carrier, the load number, the first pickup's and last delivery's city and state. Nothing else. */
export type DriverPageView = { carrier: string; loadNumber: string; pickup: string | null; delivery: string | null };

const cityState = (city: string | null, state: string | null) => (city ? [city, state].filter(Boolean).join(", ") : null);

/** The page /u/<token>: the view of a live link, or the code to show instead (link_inactive, upload_rate_limited, upload_unavailable). */
export async function driverPage(token: string, ip: string, deps: DriverDeps = REAL): Promise<{ ok: true; view: DriverPageView } | { ok: false; code: DriverCode }> {
  const g = await gate(token, ip, deps);
  if (!g.ok) return g;
  const l = g.link;
  return { ok: true, view: { carrier: l.carrier_name, loadNumber: l.load_number, pickup: cityState(l.pickup_city, l.pickup_state), delivery: cityState(l.delivery_city, l.delivery_state) } };
}

/** POST /api/u/<token>/start with `{ kind, name, size }`: `{ upload: { url, file, contentType } }`, or `{ error }`. */
export async function driverStart(token: string, ip: string, body: unknown, deps: DriverDeps = REAL): Promise<DriverAnswer> {
  const g = await gate(token, ip, deps);
  if (!g.ok) return refusal(g.code);
  const plan = parseDriverStart(body);
  if (!plan.ok) return refusal(plan.code);
  const { organization_id: org, load_id: load } = g.link;
  let begun;
  try {
    begun = await deps.begin(g.hash);
  } catch (e) {
    begun = { message: e instanceof Error ? e.message : String(e) };
  }
  if (begun) {
    const db = documentErrorCode(begun);
    if (db === null) log("start count", begun.message);
    return refusal(driverCodeForDb(db));
  }
  await deps.sweep(org, load);
  const fileId = deps.newFileId();
  const signed = await deps.sign(org, load, documentPath(org, load, fileId, plan.ext));
  if (!signed) return refusal("upload_unavailable");
  return { status: 200, body: { upload: { url: signed.signedUrl, file: driverFileRef(fileId, plan.ext), contentType: plan.mime } } };
}

/** POST /api/u/<token>/confirm with `{ kind, name, file }`: `{ received: true }`, or `{ error }` (a refused object is removed). */
export async function driverConfirm(token: string, ip: string, body: unknown, deps: DriverDeps = REAL): Promise<DriverAnswer> {
  const g = await gate(token, ip, deps);
  if (!g.ok) return refusal(g.code);
  const c = parseDriverConfirm(body);
  if (!c.ok) return refusal(c.code);
  const { organization_id: org, load_id: load } = g.link;
  const path = documentPath(org, load, c.fileId, c.ext);
  await deps.sweep(org, load);

  const stored = await deps.read(org, load, path);
  if (!stored) return refusal("document_file_missing");
  const refuse = async (code: DriverCode): Promise<DriverAnswer> => {
    await deps.remove(org, load, path);
    return refusal(code);
  };
  const plan = planUpload({ kind: c.kind, name: c.name, size: stored.size });
  if (!plan.ok) return refuse(plan.field === "kind" ? "document_kind_required" : driverFileCode(plan.code));
  const judged = judgeStoredObject({ name: plan.name, path, size: stored.size, contentType: stored.contentType, head: stored.head });
  if (!judged.ok) return refuse(driverFileCode(judged.code));

  const filed = await deps.file(g.hash, { kind: c.kind, path, name: plan.name, size: stored.size, mime: judged.mime });
  if ("error" in filed) {
    const db = documentErrorCode(filed.error);
    if (db === null) log("file", filed.error.message);
    // A path a document already names keeps its object (conflict); anything else leaves an unfiled one.
    return db === "conflict" ? refusal(driverCodeForDb(db)) : refuse(driverCodeForDb(db));
  }
  await deps.notify?.(org, load);
  return { status: 200, body: { received: true } };
}
