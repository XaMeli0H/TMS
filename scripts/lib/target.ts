// Which Supabase project a script talks to, and waiting for it. Shared by the
// seed and the platform-admin bootstrap. Never prints a key.
import { existsSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type Target = { url: string; host: string; local: boolean; svc: SupabaseClient };

/** localhost or 127.0.0.1: the local stack. */
export function isLocalHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

/**
 * The project in NEXT_PUBLIC_SUPABASE_URL with the service key in
 * SUPABASE_SERVICE_ROLE_KEY. Values already in the environment win; missing
 * ones are read from .env.local when it exists (npm run env:local writes it).
 */
export function openTarget(script: string): Target {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error(`${script} needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (locally: npm run env:local).`);
    process.exit(1);
  }
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    console.error(`${script}: NEXT_PUBLIC_SUPABASE_URL is not a URL.`);
    process.exit(1);
  }
  const svc = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return { url: new URL(url).origin, host, local: isLocalHost(host), svc };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Right after `npm run db:reset` PostgREST may still be loading its schema cache (PGRST002): wait up to 60 s. */
export async function waitForApi(svc: SupabaseClient): Promise<void> {
  for (let i = 0; i < 120; i++) {
    const { error } = await svc.from("organizations").select("id").limit(1);
    if (!error) return;
    if (error.code !== "PGRST002" && !/schema cache/i.test(error.message)) throw new Error(`API not usable: ${error.message}`);
    await sleep(500);
  }
  throw new Error("API did not become ready within 60 s");
}

/** The Auth user with this email (case-insensitive, migration 0001c's lookup), or null. */
export async function findUserByEmail(svc: SupabaseClient, email: string): Promise<{ id: string; email_confirmed_at?: string | null; banned_until?: string | null } | null> {
  const { data, error } = await svc.rpc("auth_user_by_email", { p_email: email });
  if (error) throw new Error(`look up ${email}: ${error.message}`);
  if (!data) return null;
  const got = await svc.auth.admin.getUserById(data as string);
  if (got.error || !got.data.user) throw new Error(`read ${email}: ${got.error?.message ?? "no user"}`);
  return got.data.user as { id: string; email_confirmed_at?: string | null; banned_until?: string | null };
}
