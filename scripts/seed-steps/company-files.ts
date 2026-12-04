// Company files and load comments of Demo Carrier (0048). Files are written
// the way the app does: the bytes to the bucket, then company_file_add with the
// service key; categories and comments as the signed-in person. A rerun adds
// nothing: a file is known by its name, a category by folder and name, a thread
// by having any comment.
import { randomUUID } from "node:crypto";
import { companyFilePath } from "@/lib/company-files/paths";
import { todayIn } from "@/lib/format/datetime";
import { addDays } from "@/lib/safety/expirations";
import { DEMO_ROOMS } from "../seed-data/foundation";
import { DEMO_COMMENTS, DEMO_COMPANY_FILES } from "../seed-data/company-files";
import { buildPdf } from "../seed-data/documents";
import { must, type SeedContext } from "./context";
import { signedIn } from "./documents";
import type { Foundation } from "./foundation";

const OWNER = "owner@demo.tms.local";

export async function seedCompanyFilesStep(ctx: SeedContext, foundation: Foundation): Promise<void> {
  const admin = ctx.svc;
  const org = foundation.rooms.demo.id;
  const today = todayIn(DEMO_ROOMS.find((r) => r.key === "demo")!.timezone);
  const owner = await signedIn(OWNER);
  let filed = 0;
  for (const f of DEMO_COMPANY_FILES) {
    const have = must(await admin.from("company_files").select("id").eq("organization_id", org).eq("name", f.name).is("archived_at", null).limit(1), `company file ${f.name}`) as { id: string }[];
    if (have.length > 0) continue;
    let category: string | null = null;
    if (f.category !== null) {
      const known = must(
        await admin.from("company_file_categories").select("id").eq("organization_id", org).eq("folder_key", f.folder).eq("name", f.category).is("archived_at", null).limit(1),
        `category ${f.category}`,
      ) as { id: string }[];
      category =
        known[0]?.id ??
        (must(await owner.rpc("company_category_save", { p_org: org, p_folder: f.folder, p_category: null, p_expected_updated_at: null, p_name: f.category }), `add category ${f.category}`) as unknown as string);
    }
    let linkId: string | null = null;
    if (f.link) {
      const truck = must(await admin.from("trucks").select("id").eq("organization_id", org).eq("unit_number", f.link.unit).is("archived_at", null).order("id").limit(1), `truck ${f.link.unit}`) as { id: string }[];
      linkId = truck[0]?.id ?? null;
    }
    const bytes = buildPdf(`Demo file: ${f.name}`);
    const path = companyFilePath(org, randomUUID(), "pdf");
    const up = await admin.storage.from("company-files").upload(path, bytes, { contentType: "application/pdf", upsert: false });
    if (up.error) throw new Error(`company files seed: upload ${f.name}: ${up.error.message}`);
    must(
      await admin.rpc("company_file_add", {
        p_org: org,
        p_actor: foundation.users[OWNER].id,
        p_folder: f.folder,
        p_category: category,
        p_name: f.name,
        p_note: f.note,
        p_document_date: null,
        p_expires_on: f.expiresInDays === null ? null : addDays(today, f.expiresInDays),
        p_link_type: linkId ? f.link!.type : null,
        p_link_id: linkId,
        p_file_path: path,
        p_size_bytes: bytes.length,
        p_mime: "application/pdf",
      }),
      `company file ${f.name}`,
    );
    filed++;
  }

  const load = must(await admin.from("loads").select("id").eq("organization_id", org).eq("customer_ref", DEMO_COMMENTS.ref).is("archived_at", null).order("id").limit(1), "commented load") as { id: string }[];
  let said = 0;
  if (load.length > 0) {
    const any = must(await admin.from("load_comments").select("id").eq("load_id", load[0].id).limit(1), "load comments") as { id: string }[];
    if (any.length === 0) {
      for (const c of DEMO_COMMENTS.comments) {
        const person = await signedIn(c.by);
        must(await person.rpc("load_comment_add", { p_org: org, p_load: load[0].id, p_body: c.body }), "load comment");
        said++;
      }
    }
  }
  if (filed > 0) ctx.created(`${filed} company file${filed === 1 ? "" : "s"} in Demo Carrier`);
  console.log(`  Demo Carrier company files: filed ${filed}, comments ${said}`);
}
