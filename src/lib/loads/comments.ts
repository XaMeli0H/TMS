// Who may change a load comment. The database decides (load_comment_edit and
// load_comment_remove, migration 0048); this only hides buttons. Pure.

export const COMMENT_MAX_LENGTH = 2000;
export const COMMENT_WINDOW_MINUTES = 15;

type Comment = { author_id: string | null; created_at: string; archived_at: string | null };

const inWindow = (c: Comment, now: Date) => now.getTime() <= Date.parse(c.created_at) + COMMENT_WINDOW_MINUTES * 60_000;

/** The author, within 15 minutes. */
export function canEditComment(c: Comment, userId: string, now: Date): boolean {
  return c.archived_at === null && c.author_id === userId && inWindow(c, now);
}

/** An owner or admin at any time; the author within 15 minutes. */
export function canRemoveComment(c: Comment, userId: string, isAdmin: boolean, now: Date): boolean {
  return c.archived_at === null && (isAdmin || canEditComment(c, userId, now));
}
