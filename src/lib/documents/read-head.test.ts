import { describe, expect, it, vi } from "vitest";
import { readHead } from "./read-head";

// readHead reads the first bytes of a stored object through a signed URL. Under
// the Next server, fetch (dedupe-fetch) tees the body and keeps one branch, so a
// cancel of the other never settles: the helper must return without waiting on
// it, and must give up at its deadline whatever the body does.

const URL_ = "http://127.0.0.1:57321/storage/v1/object/sign/x";

/** A body that hands out `chunks`, then stalls (or closes), and whose cancel never settles. */
function body(chunks: Uint8Array[], after: "stall" | "close") {
  const cancel = vi.fn(() => new Promise<void>(() => undefined));
  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (i < chunks.length) {
        c.enqueue(chunks[i++]);
        return;
      }
      if (after === "close") {
        c.close();
        return;
      }
      return new Promise<void>(() => undefined);
    },
    cancel,
  });
  return { stream, cancel };
}

const bytes = (n: number, from = 0) => Uint8Array.from({ length: n }, (_, k) => (from + k) % 256);

describe("readHead", () => {
  it("returns the first bytes without waiting for a cancel that never settles", async () => {
    const { stream, cancel } = body([bytes(16), bytes(16, 16)], "stall");
    const fetchImpl = vi.fn(async () => new Response(stream, { status: 206 }));
    const head = await readHead(URL_, 16, { fetchImpl, deadlineMs: 5_000 });
    expect(head).toEqual(bytes(16));
    expect(cancel).toHaveBeenCalled();
  });

  it("asks for a bounded range and passes a signal (which also keeps the response out of Next's fetch dedupe)", async () => {
    const { stream } = body([bytes(4)], "close");
    const fetchImpl = vi.fn(async (...args: [string, RequestInit?]) => (void args, new Response(stream, { status: 206 })));
    await readHead(URL_, 16, { fetchImpl, deadlineMs: 5_000 });
    const init = fetchImpl.mock.calls[0][1]!;
    expect(new Headers(init.headers).get("range")).toBe("bytes=0-15");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.cache).toBe("no-store");
  });

  it("cuts the body at maxBytes when storage ignores the range", async () => {
    const { stream } = body([bytes(10), bytes(10, 10), bytes(10, 20)], "close");
    const head = await readHead(URL_, 16, { fetchImpl: async () => new Response(stream, { status: 200 }), deadlineMs: 5_000 });
    expect(head).toEqual(bytes(16));
  });

  it("returns what there is for an object shorter than maxBytes", async () => {
    const { stream } = body([bytes(5)], "close");
    expect(await readHead(URL_, 16, { fetchImpl: async () => new Response(stream, { status: 206 }), deadlineMs: 5_000 })).toEqual(bytes(5));
  });

  it("gives up at the deadline when the body stalls before maxBytes", async () => {
    const { stream } = body([bytes(4)], "stall");
    const started = Date.now();
    const head = await readHead(URL_, 16, { fetchImpl: async () => new Response(stream, { status: 206 }), deadlineMs: 50 });
    expect(head).toBeNull();
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("gives up at the deadline when fetch itself never answers (even ignoring the signal)", async () => {
    const head = await readHead(URL_, 16, { fetchImpl: () => new Promise<Response>(() => undefined), deadlineMs: 50 });
    expect(head).toBeNull();
  });

  it("aborts the request at the deadline", async () => {
    let seen: AbortSignal | undefined;
    const fetchImpl = (_u: string, init?: RequestInit) => {
      seen = init?.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    };
    await readHead(URL_, 16, { fetchImpl, deadlineMs: 20 });
    expect(seen?.aborted).toBe(true);
  });

  it("returns null for a refused or bodiless answer and for a fetch that throws", async () => {
    expect(await readHead(URL_, 16, { fetchImpl: async () => new Response("no", { status: 404 }), deadlineMs: 5_000 })).toBeNull();
    expect(await readHead(URL_, 16, { fetchImpl: async () => new Response(null, { status: 206 }), deadlineMs: 5_000 })).toBeNull();
    expect(await readHead(URL_, 16, { fetchImpl: async () => Promise.reject(new TypeError("fetch failed")), deadlineMs: 5_000 })).toBeNull();
  });
});
