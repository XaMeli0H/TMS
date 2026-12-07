// The bell and "Needs attention" reads: the caller's own rows of the active
// room through notification_inbox (0049), which already hides rows the caller
// may no longer read. Server only.
import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { NotificationKind } from "./kinds";

export const INBOX_PAGE = 50;

export type InboxRow = {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  due_at: string;
  read_at: string | null;
  resolved_at: string | null;
};

/** Unread and still open rows of the room: the bell's number. */
export async function unreadCount(org: string): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("notification_inbox")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org)
    .is("read_at", null)
    .is("resolved_at", null);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** One page of the room's rows, newest due first; "open" leaves out resolved rows. */
export async function readInbox(org: string, tab: "open" | "all", page: number): Promise<{ rows: InboxRow[]; hasMore: boolean }> {
  const supabase = await createClient();
  const from = Math.max(0, page - 1) * INBOX_PAGE;
  let q = supabase.from("notification_inbox").select("id, kind, title, body, due_at, read_at, resolved_at").eq("organization_id", org);
  if (tab === "open") q = q.is("resolved_at", null);
  const { data, error } = await q.order("due_at", { ascending: false }).order("id").range(from, from + INBOX_PAGE);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as InboxRow[];
  return { rows: rows.slice(0, INBOX_PAGE), hasMore: rows.length > INBOX_PAGE };
}
