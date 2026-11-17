import "server-only";
import { after } from "next/server";

/**
 * Runs `work` after the response has gone out (Next's after()), so its time
 * and its outcome never reach the answer. Outside a request (unit tests,
 * scripts) after() is unavailable and the work runs at once instead. `work`
 * must not throw: it records its own failures.
 */
export async function afterResponse(work: () => Promise<void>): Promise<void> {
  try {
    after(work);
  } catch {
    await work();
  }
}
