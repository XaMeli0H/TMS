// Seed step 5: load documents (Phase 4). A few Demo Carrier loads get real
// small files (scripts/seed-data/documents.ts builds the bytes) in the
// load-documents bucket, filed through the same database functions the product
// uses: document_add (office), upload_link_issue and upload_link_add_document
// (driver link), document_review. The two that need a signed-in person
// (upload_link_issue, document_review) run as the demo dispatcher and the demo
// billing clerk, signed in with the demo password. The driver link's token is
// made here, hashed, and dropped: nothing prints it, and no one holds it.
// A load the loads step already wrote billed or paid (the reissue load, whose
// papers an invoice needs: company rules) has its review written with the
// service key, as the billing clerk, as it was before billing:
// document_review refuses a billed load (billing_started).
//
// The history (scripts/seed-data/history.ts): every history load in Ready to
// bill, billed or paid gets the three papers an invoice needs (company rules,
// migration 0010: rate confirmation, BOL and POD), filed by the room's
// dispatcher and accepted by its billing clerk (Other Carrier: its owner for
// both), as they were before billing: the rate confirmation at booking, the
// BOL when the truck left the shipper, the POD after delivery, the review
// the morning after, before the load went to Ready to bill. Written with
// the service key in that state (the files are real objects in the bucket;
// the rows are the ones document_add and document_review would have left,
// dated when it happened), a few files at a time.
//
// Idempotent: a load that already has a live document or a live link of the
// seed's is left as it is. Never overwrites, never removes.
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { documentPath } from "@/lib/documents/paths";
import { roomFilePath } from "@/lib/documents/room-file-paths";
import { generateUploadToken, hashUploadToken } from "@/lib/documents/token";
import { DEMO_PASSWORD, DEMO_ROOMS, type RoomKey } from "../seed-data/foundation";
import { buildPdf, buildPng, DEMO_DOCUMENTS, DEMO_ROOM_FILES, type SeedDocument } from "../seed-data/documents";
import { HISTORY_LOADS } from "../seed-data/history";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";
import type { Loads } from "./loads";

const BILLING = "billing@demo.tms.local";
const DISPATCH = "dispatch@demo.tms.local";

/** A client signed in as a demo account (never the service key). */
async function signedIn(email: string): Promise<SupabaseClient> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("documents seed: NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY are needed (locally: npm run env:local)");
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { error } = await client.auth.signInWithPassword({ email, password: DEMO_PASSWORD });
  if (error) throw new Error(`documents seed: sign in as ${email}: ${error.message}`);
  return client;
}

const FILES = {
  pdf: { ext: "pdf" as const, mime: "application/pdf", bytes: (name: string) => buildPdf(`Demo file: ${name}`) },
  png: { ext: "png" as const, mime: "image/png", bytes: () => buildPng() },
};

/** Seeds the documents and the driver link of the Demo Carrier room. */
export async function seedDocumentsStep(ctx: SeedContext, foundation: Foundation, loads: Loads): Promise<void> {
  const admin = ctx.svc;
  const org = foundation.rooms.demo.id;
  const actorId = (email: string) => {
    const u = foundation.users[email];
    if (!u) throw new Error(`documents seed: no account ${email}`);
    return u.id;
  };
  let office: SupabaseClient | null = null;
  let clerk: SupabaseClient | null = null;
  let filed = 0;
  let links = 0;

  for (const entry of DEMO_DOCUMENTS) {
    const load = loads.demo.loads[entry.ref];
    if (!load) {
      console.log(`  documents: skipped ${entry.ref}: the load is not in Demo Carrier`);
      continue;
    }
    const have = must(await admin.from("load_documents").select("id").eq("organization_id", org).eq("load_id", load.id).limit(1), `documents of ${entry.ref}`) as { id: string }[];
    const linked = must(await admin.from("load_upload_links").select("id").eq("organization_id", org).eq("load_id", load.id).limit(1), `links of ${entry.ref}`) as { id: string }[];
    if (have.length > 0 || linked.length > 0) continue;

    const billing = (must(await admin.from("loads").select("billing_status").eq("organization_id", org).eq("id", load.id).single(), `billing of ${entry.ref}`) as { billing_status: string }).billing_status;
    const billed = billing === "billed" || billing === "paid";
    const needsLink = entry.activeLink || entry.documents.some((d) => d.by === "driver_link");
    let tokenHash: string | null = null;
    if (needsLink) {
      office ??= await signedIn(DISPATCH);
      tokenHash = hashUploadToken(generateUploadToken());
      must(await office.rpc("upload_link_issue", { p_org: org, p_load_id: load.id, p_token_hash: tokenHash }), `driver link of ${entry.ref}`);
      links++;
    }

    for (const d of entry.documents as readonly SeedDocument[]) {
      const f = FILES[d.file];
      const bytes = f.bytes(d.name);
      const path = documentPath(org, load.id, randomUUID(), f.ext);
      const up = await admin.storage.from("load-documents").upload(path, bytes, { contentType: f.mime, upsert: false });
      if (up.error) throw new Error(`documents seed: upload ${d.name}: ${up.error.message}`);
      const doc = { p_kind: d.kind, p_file_path: path, p_original_name: d.name, p_size_bytes: bytes.length, p_mime: f.mime };
      const id =
        d.by === "driver_link"
          ? must(await admin.rpc("upload_link_add_document", { p_token_hash: tokenHash, ...doc }), `driver document ${d.name}`)
          : must(await admin.rpc("document_add", { p_org: org, p_actor: actorId(d.by), p_load_id: load.id, ...doc }), `document ${d.name}`);
      filed++;
      if (d.review === "pending") continue;
      if (billed) {
        must(
          await admin
            .from("load_documents")
            .update({
              review_status: d.review === "accepted" ? "accepted" : "rejected",
              review_note: d.review === "accepted" ? null : d.review.rejected,
              reviewed_by: actorId(BILLING),
              reviewed_at: new Date().toISOString(),
            })
            .eq("organization_id", org)
            .eq("id", id as string)
            .select("id")
            .single(),
          `review ${d.name}`,
        );
        continue;
      }
      clerk ??= await signedIn(BILLING);
      const row = must(await admin.from("load_documents").select("updated_at").eq("organization_id", org).eq("id", id as string).single(), `read ${d.name}`) as { updated_at: string };
      must(
        await clerk.rpc("document_review", {
          p_org: org,
          p_document_id: id,
          p_expected_updated_at: row.updated_at,
          p_decision: d.review === "accepted" ? "accepted" : "rejected",
          p_note: d.review === "accepted" ? null : d.review.rejected,
        }),
        `review ${d.name}`,
      );
    }
  }
  if (filed > 0) ctx.created(`${filed} document${filed === 1 ? "" : "s"} in Demo Carrier`);
  if (links > 0) ctx.created(`${links} driver upload link${links === 1 ? "" : "s"} in Demo Carrier`);
  console.log(`  Demo Carrier documents: filed ${filed}, links ${links}`);
}

// ── The history's papers ────────────────────────────────────────────────────

/** Who files and who accepts the history's papers in each room. */
const HISTORY_PEOPLE: Record<RoomKey, { filedBy: string; reviewedBy: string }> = {
  demo: { filedBy: DISPATCH, reviewedBy: BILLING },
  other: { filedBy: "owner@other.tms.local", reviewedBy: "owner@other.tms.local" },
};

const HISTORY_KINDS = [
  { kind: "rate_confirmation", label: "rate confirmation" },
  { kind: "bol", label: "signed BOL" },
  { kind: "pod", label: "signed POD" },
] as const;

/** What `read` returns for `ids`, a hundred ids a request. */
async function inChunks<T>(admin: SupabaseClient, ids: readonly string[], read: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, what: string): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 100) out.push(...(must(await read(ids.slice(i, i + 100)), what) as T[]));
  return out;
}

/** `fn` over `items`, `width` at a time. */
async function inParallel<T>(items: readonly T[], width: number, fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += width) await Promise.all(items.slice(i, i + width).map(fn));
}

const addMinutes = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60_000).toISOString();

/** Files and accepts the three papers of every invoiced (or ready to bill) history load of one room that has no document yet. */
async function seedHistoryPapers(ctx: SeedContext, foundation: Foundation, loads: Loads, room: RoomKey): Promise<void> {
  const admin = ctx.svc;
  const { id: org, name } = foundation.rooms[room];
  const person = (email: string) => {
    const u = foundation.users[email];
    if (!u) throw new Error(`documents seed: no account ${email}`);
    return u.id;
  };
  const filedBy = person(HISTORY_PEOPLE[room].filedBy);
  const reviewedBy = person(HISTORY_PEOPLE[room].reviewedBy);
  const wanted = HISTORY_LOADS[room].filter((l) => l.billing === "ready_to_bill" || l.billing === "billed" || l.billing === "paid");
  const ids = wanted.map((l) => loads[room].loads[l.ref]?.id).filter((x): x is string => x !== undefined);
  if (ids.length === 0) return;

  const withPapers = new Set(
    (
      await inChunks<{ load_id: string }>(admin, ids, (c) => admin.from("load_documents").select("load_id").eq("organization_id", org).in("load_id", c).is("archived_at", null), `documents in ${name}`)
    ).map((d) => d.load_id),
  );
  const todo = ids.filter((id) => !withPapers.has(id));
  if (todo.length === 0) return;

  type LoadRow = { id: string; load_number: string; customer_ref: string; created_at: string; delivered_at: string | null; billing_status: string };
  const rows = await inChunks<LoadRow>(admin, todo, (c) => admin.from("loads").select("id, load_number, customer_ref, created_at, delivered_at, billing_status").eq("organization_id", org).in("id", c), `history loads of ${name}`);
  const departed = new Map(
    (
      await inChunks<{ load_id: string; departed_at: string | null }>(admin, todo, (c) => admin.from("load_stops").select("load_id, departed_at").eq("organization_id", org).in("load_id", c).eq("sequence", 1), `pickups in ${name}`)
    ).map((r) => [r.load_id, r.departed_at]),
  );
  const ready = new Map<string, string>();
  for (const e of await inChunks<{ load_id: string; occurred_at: string }>(
    admin,
    todo,
    (c) => admin.from("load_status_events").select("load_id, occurred_at").eq("organization_id", org).in("load_id", c).eq("field", "billing_status").eq("to_status", "ready_to_bill"),
    `billing history in ${name}`,
  )) {
    const had = ready.get(e.load_id);
    if (had === undefined || e.occurred_at < had) ready.set(e.load_id, e.occurred_at);
  }

  // Only loads the screens did not move since: delivered, billing past not ready, a departure and a Ready to bill step on record.
  const docs: Record<string, string | number | null>[] = [];
  const uploads: { path: string; bytes: Uint8Array }[] = [];
  for (const l of rows) {
    const left = departed.get(l.id) ?? null;
    const readyAt = ready.get(l.id);
    if (l.delivered_at === null || left === null || readyAt === undefined || !["ready_to_bill", "billed", "paid"].includes(l.billing_status)) {
      console.log(`  documents: skipped the papers of ${l.load_number} in ${name}: the load is not as the seed left it`);
      continue;
    }
    // The review the morning after delivery, a quarter of an hour before the load went to Ready to bill.
    const reviewedAt = addMinutes(readyAt, -15);
    const filed = { rate_confirmation: addMinutes(l.created_at, 25), bol: addMinutes(left, 20), pod: addMinutes(l.delivered_at, 35) };
    for (const k of HISTORY_KINDS) {
      const fileName = `${l.customer_ref} ${k.label}.pdf`;
      const bytes = buildPdf(`Demo file: ${fileName}`);
      const path = documentPath(org, l.id, randomUUID(), "pdf");
      uploads.push({ path, bytes });
      const createdAt = filed[k.kind] < reviewedAt ? filed[k.kind] : addMinutes(reviewedAt, -5);
      docs.push({
        organization_id: org,
        load_id: l.id,
        kind: k.kind,
        file_path: path,
        original_name: fileName,
        size_bytes: bytes.length,
        mime: "application/pdf",
        source: "office",
        upload_link_id: null,
        review_status: "accepted",
        review_note: null,
        reviewed_by: reviewedBy,
        reviewed_at: reviewedAt,
        uploaded_by: filedBy,
        created_at: createdAt,
        updated_at: reviewedAt,
      });
    }
  }
  // The files first (a row never names a missing object), eight at a time.
  await inParallel(uploads, 8, async (u) => {
    const up = await admin.storage.from("load-documents").upload(u.path, u.bytes, { contentType: "application/pdf", upsert: false });
    if (up.error) throw new Error(`documents seed: upload ${u.path}: ${up.error.message}`);
  });
  for (let i = 0; i < docs.length; i += 300) must(await admin.from("load_documents").insert(docs.slice(i, i + 300)).select("id"), `history papers in ${name}`);
  if (docs.length > 0) ctx.created(`${docs.length} history documents in ${name}`);
  console.log(`  ${name} history documents: filed ${docs.length} for ${docs.length / HISTORY_KINDS.length} loads`);
}

/** The history's papers in both rooms (after the loads, before the invoices). */
export async function seedHistoryPapersStep(ctx: SeedContext, foundation: Foundation, loads: Loads): Promise<void> {
  for (const room of DEMO_ROOMS) await seedHistoryPapers(ctx, foundation, loads, room.key);
}

// ── Room files (migration 0035) ─────────────────────────────────────────────

/** Files a truck's registration and the company's insurance certificate in Demo Carrier, through room_file_add; an owner that has a live file already is left alone. */
export async function seedRoomFilesStep(ctx: SeedContext, foundation: Foundation): Promise<void> {
  const admin = ctx.svc;
  const org = foundation.rooms.demo.id;
  let filed = 0;
  for (const f of DEMO_ROOM_FILES) {
    const actor = foundation.users[f.by];
    if (!actor) throw new Error(`documents seed: no account ${f.by}`);
    let ownerId = org;
    let have: { id: string }[];
    if (f.owner.type === "truck") {
      const truck = must(await admin.from("trucks").select("id").eq("organization_id", org).eq("unit_number", f.owner.unit).is("archived_at", null).order("created_at").order("id").limit(1), `truck ${f.owner.unit}`) as { id: string }[];
      if (truck.length === 0) {
        console.log(`  room files: skipped ${f.name}: no truck ${f.owner.unit} in Demo Carrier`);
        continue;
      }
      ownerId = truck[0].id;
      have = must(await admin.from("room_files").select("id").eq("organization_id", org).eq("truck_id", ownerId).is("archived_at", null).limit(1), `files of truck ${f.owner.unit}`) as { id: string }[];
    } else {
      have = must(await admin.from("room_files").select("id").eq("organization_id", org).eq("owner_type", "company").is("archived_at", null).limit(1), "company files") as { id: string }[];
    }
    if (have.length > 0) continue;
    const bytes = buildPdf(`Demo file: ${f.name}`);
    const path = roomFilePath(org, { type: f.owner.type, id: ownerId }, randomUUID(), "pdf");
    const up = await admin.storage.from("room-files").upload(path, bytes, { contentType: "application/pdf", upsert: false });
    if (up.error) throw new Error(`documents seed: upload ${f.name}: ${up.error.message}`);
    must(
      await admin.rpc("room_file_add", {
        p_org: org,
        p_actor: actor.id,
        p_owner_type: f.owner.type,
        p_owner_id: ownerId,
        p_kind: f.kind,
        p_file_path: path,
        p_original_name: f.name,
        p_size_bytes: bytes.length,
        p_mime: "application/pdf",
      }),
      `room file ${f.name}`,
    );
    filed++;
  }
  if (filed > 0) ctx.created(`${filed} room file${filed === 1 ? "" : "s"} in Demo Carrier`);
  console.log(`  Demo Carrier room files: filed ${filed}`);
}
