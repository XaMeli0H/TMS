// The first bytes of a stored object, read through a short-lived signed URL
// (Phase 4, fix 1). No I/O of its own beyond the fetch it is given.
//
// Why it is built this way: under the Next server, a GET fetch without a
// signal goes through Next's request-scoped dedupe
// (next/dist/server/lib/dedupe-fetch.js), which tees the body, hands back one
// branch and keeps the other in the request's cache, unread. A cancel of one
// tee branch settles only once both are cancelled, so `await reader.cancel()`
// never returned and the upload confirm hung (task 7's e2e). So:
//   - the request carries a signal (which also keeps it out of the dedupe) and
//     asks for a bounded range;
//   - every wait (the answer, each read) is raced against one deadline, so a
//     fetch layer that ignores the signal cannot hold the caller either;
//   - the body is released with a cancel and an abort that are never awaited.

export const READ_HEAD_DEADLINE_MS = 10_000;

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Up to `maxBytes` leading bytes of `url` (a ranged GET; the body is cut there
 * even if the range is ignored), or null for a refused answer, a failed fetch,
 * or one that has not finished by the deadline.
 */
export async function readHead(url: string, maxBytes: number, opts: { fetchImpl?: FetchLike; deadlineMs?: number } = {}): Promise<Uint8Array | null> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"deadline">((resolve) => {
    timer = setTimeout(() => {
      controller.abort(new Error("read deadline"));
      resolve("deadline");
    }, opts.deadlineMs ?? READ_HEAD_DEADLINE_MS);
  });
  const within = <T>(p: Promise<T>): Promise<T | "deadline"> => Promise.race([p, deadline]);
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    const res = await within(fetchImpl(url, { headers: { range: `bytes=0-${maxBytes - 1}` }, cache: "no-store", signal: controller.signal }));
    if (res === "deadline" || !res.ok || !res.body) {
      if (res !== "deadline") void res.body?.cancel().catch(() => undefined);
      return null;
    }
    reader = res.body.getReader();
    const head = new Uint8Array(maxBytes);
    let got = 0;
    while (got < maxBytes) {
      const step = await within(reader.read());
      if (step === "deadline") return null;
      if (step.done) break;
      const take = Math.min(step.value.length, maxBytes - got);
      head.set(step.value.subarray(0, take), got);
      got += take;
    }
    return head.slice(0, got);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    // Release without waiting: under Next the cancel may never settle (see above).
    if (reader) void reader.cancel().catch(() => undefined);
    controller.abort();
  }
}
