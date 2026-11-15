import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { BillingStatus, LoadDocumentView, LoadStatus } from "@/types/database";

// The Unconfirmed uploads queue (Phase 4, task 6): the room's pending
// documents of live loads (an archived load's are left out: nobody can act on
// them there), newest first, one page at a time, each with its load's number and
// state. Read as the signed-in user (load_document_list and load_list gate on
// loads view), every read bound to the session's room. A failed read throws
// (the page's error boundary shows it).

export const QUEUE_PAGE_SIZE = 50;

export type QueueRow = LoadDocumentView & {
  /** Null only when the load was archived between the two reads (the queue reads documents of live loads only, review ruling 3). */
  load: { id: string; load_number: string; status: LoadStatus; billing_status: BillingStatus } | null;
};

export type QueuePage = { rows: QueueRow[]; total: number; page: number; pageCount: number };

const fail = (what: string, error: { code?: string; message: string }): never => {
  console.error(`[documents] ${what} failed:`, error.code, error.message);
  throw new Error(`${what} failed`);
};

/** The page number in `?page=`: a whole number from 1; anything else is 1. */
export function queuePageParam(v: string | string[] | undefined): number {
  const s = Array.isArray(v) ? v[0] : v;
  if (!s || !/^\d{1,6}$/.test(s)) return 1;
  return Math.max(1, Number(s));
}

async function readPage(organizationId: string, page: number) {
  const supabase = await createClient();
  const from = (page - 1) * QUEUE_PAGE_SIZE;
  const { data, error, count } = await supabase
    .from("load_document_list")
    .select("*", { count: "exact" })
    .eq("organization_id", organizationId)
    .eq("review_status", "pending")
    .is("archived_at", null)
    .is("load_archived_at", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, from + QUEUE_PAGE_SIZE - 1);
  if (error) fail("queue read", error);
  return { docs: (data ?? []) as LoadDocumentView[], total: count ?? 0 };
}

/** Page `page` of the room's pending documents (a page past the end reads the last one). */
export async function getPendingDocuments(organizationId: string, page: number): Promise<QueuePage> {
  let at = Math.max(1, Math.floor(page));
  let { docs, total } = await readPage(organizationId, at);
  const pageCount = Math.max(1, Math.ceil(total / QUEUE_PAGE_SIZE));
  if (docs.length === 0 && at > pageCount) {
    at = pageCount;
    ({ docs, total } = await readPage(organizationId, at));
  }

  const ids = [...new Set(docs.map((d) => d.load_id))];
  const loads = new Map<string, NonNullable<QueueRow["load"]>>();
  if (ids.length > 0) {
    const supabase = await createClient();
    const { data, error } = await supabase.from("load_list").select("id, load_number, status, billing_status").eq("organization_id", organizationId).in("id", ids).limit(ids.length);
    if (error) fail("queue loads read", error);
    for (const l of (data ?? []) as NonNullable<QueueRow["load"]>[]) loads.set(l.id, l);
  }
  return { rows: docs.map((d) => ({ ...d, load: loads.get(d.load_id) ?? null })), total, page: at, pageCount: Math.max(1, Math.ceil(total / QUEUE_PAGE_SIZE)) };
}
