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
// Idempotent: a load that already has a live document or a live link of the
// seed's is left as it is. Never overwrites, never removes.
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { documentPath } from "@/lib/documents/paths";
import { generateUploadToken, hashUploadToken } from "@/lib/documents/token";
import { DEMO_PASSWORD } from "../seed-data/foundation";
import { buildPdf, buildPng, DEMO_DOCUMENTS, type SeedDocument } from "../seed-data/documents";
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
