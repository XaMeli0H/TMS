import "server-only";
import { createClient } from "@supabase/supabase-js";

/**
 * A publishable-key client with no cookies and no storage: a session it signs
 * in lives only in this object, never in the request's cookies, so the
 * signed-in user's own session is not touched. For a one-off credential check
 * (changePassword); the caller signs that session out when done.
 */
export function createDetachedClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
