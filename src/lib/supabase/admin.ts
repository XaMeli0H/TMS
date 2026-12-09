import "server-only";
import { createClient } from "@supabase/supabase-js";
import { withReadRetry } from "./read-retry";

/**
 * Service client: bypasses RLS. Server only, and only after the caller's own
 * guard (requirePlatform, or the team rules). `src/lib/qa/admin-client-scope.test.ts`
 * keeps imports of this file to the paths allowed in Global Constraints.
 */
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: withReadRetry() },
  });
}
