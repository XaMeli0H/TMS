// What every seed step gets: the service client of the LOCAL stack and a log
// of what the step created or restored. A step is idempotent: it creates what
// is missing, puts back what was changed, and leaves the rest alone; anything
// it does goes through `created` or `restored`, so a run that touched nothing
// can say so.
import type { SupabaseClient } from "@supabase/supabase-js";
import { openTarget, waitForApi } from "../lib/target";

export type SeedContext = {
  svc: SupabaseClient;
  /** A row or account that did not exist and now does. */
  created(what: string): void;
  /** Something that existed but differed from the seed and was put back. */
  restored(what: string): void;
};

export type SeedRun = SeedContext & { summary(): string };

/** Refuses anything but the local stack, waits for its API, never prints a key. */
export async function openLocalSeed(): Promise<SeedRun> {
  const target = openTarget("seed");
  if (!target.local) {
    console.error(`seed refuses to run against ${target.host}: only the local stack (localhost or 127.0.0.1). The demo accounts share one known password.`);
    process.exit(1);
  }
  console.log(`Seeding the local stack at ${target.url}`);
  await waitForApi(target.svc);
  const created: string[] = [];
  const restored: string[] = [];
  return {
    svc: target.svc,
    created: (what) => {
      created.push(what);
      console.log(`  created ${what}`);
    },
    restored: (what) => {
      restored.push(what);
      console.log(`  restored ${what}`);
    },
    summary: () =>
      created.length + restored.length === 0
        ? "Nothing created or changed: the demo data was already in place."
        : `Done: ${created.length} created, ${restored.length} restored.`,
  };
}

/** A failed call stops the seed with what failed (never the key or a password). */
export function must<T>(r: { data: T; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
}
