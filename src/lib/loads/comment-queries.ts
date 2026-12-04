import "server-only";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { LoadCommentListRow } from "@/types/database";

/** A load's comments, oldest first, as the user (load_comment_list leaves the text of a removed one out). */
export async function listLoadComments(organizationId: string, loadId: string): Promise<LoadCommentListRow[]> {
  const supabase = await createClient();
  return readAll<LoadCommentListRow>((from, to) =>
    supabase.from("load_comment_list").select("*").eq("organization_id", organizationId).eq("load_id", loadId).order("created_at").order("id").range(from, to),
  );
}
