"use server";

import { assertModule } from "@/lib/auth/guards";
import { ROOM_CHANGED, roomChanged } from "@/lib/auth/room";
import { checkFile, SNIFF_BYTES } from "@/lib/documents/file-check";
import { RATE_CON_MAX_BYTES, readRateCon } from "@/lib/documents/rate-con";
import type { LoadDraft } from "@/lib/loads/draft";
import { rateConDraft } from "@/lib/loads/rate-con-draft";
import { rateConContext } from "@/lib/loads/rate-con-context";
import type { FormState } from "@/lib/masterdata/form";
import { createClient } from "@/lib/supabase/server";

// "Fill from rate confirmation" on the new-load form (group 3, point 3). It
// changes no record: it returns a draft for the open form. Every read leaves a
// row in rate_con_reads (src/lib/documents/rate-con.ts) instead of an audit row.

export type RateConState = FormState & { draft?: LoadDraft };

const READABLE = new Set(["pdf", "jpeg", "png"]);

/** Field `file`: a PDF, JPEG or PNG of at most 4 MB, judged by its bytes and name. */
export async function readRateConfirmation(form: FormData): Promise<RateConState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: ROOM_CHANGED };
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { fieldErrors: { file: "rate_con_type" } };
  if (file.size > RATE_CON_MAX_BYTES) return { fieldErrors: { file: "rate_con_too_large" } };
  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  const check = checkFile({ name: file.name, size: file.size, head });
  if (!check.ok || !READABLE.has(check.type)) return { fieldErrors: { file: "rate_con_type" } };
  const organizationId = s.organization.id;
  const read = await readRateCon({
    organizationId,
    memberId: s.member?.id ?? null,
    file: { bytes: new Uint8Array(await file.arrayBuffer()), type: check.type as "pdf" | "jpeg" | "png" },
  });
  if (!read.ok) return { error: read.code };
  const ctx = await rateConContext(await createClient(), organizationId);
  return { draft: rateConDraft(read.output, file.name, ctx).draft };
}
