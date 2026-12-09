import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { withReadRetry } from "./read-retry";

/**
 * Supabase client acting as the signed-in user (RLS applies). For Server
 * Components, Server Functions and Route Handlers.
 */
export async function createClient() {
  const cookieStore = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    global: { fetch: withReadRetry() },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      // `headers` (Cache-Control: no-store and friends, sent with auth cookies)
      // cannot be applied here: Next has no API to set response headers from a
      // Server Function or Server Component. They are not lost in practice:
      // src/proxy.ts applies them whenever it refreshes the session, and Next
      // marks every response that reads cookies() as dynamic, which it sends
      // with `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate`.
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // A Server Component cannot set cookies; src/proxy.ts refreshes the session on every request.
        }
      },
    },
  });
}
