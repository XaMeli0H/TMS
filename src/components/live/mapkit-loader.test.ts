// The MapKit loader with a fake `mapkit` namespace: nothing is fetched from
// Apple (the script element is never executed by jsdom), and the token route
// is a stubbed fetch.
import { loadMapKit, MAPKIT_LIBRARIES, MAPKIT_SRC, onMapKitFailure, resetMapKitForTests, TOKEN_URL } from "./mapkit-loader";

type Listener = (e: { status?: string }) => void;
const JWT = "aaa.bbb.ccc";

function fakeMapKit() {
  const listeners: Record<string, Listener[]> = {};
  const mk = {
    init: vi.fn((o: { authorizationCallback: (done: (t: string) => void) => void }) => {
      o.authorizationCallback(mk.done);
    }),
    done: vi.fn(),
    addEventListener: vi.fn((t: string, cb: Listener) => {
      (listeners[t] ??= []).push(cb);
    }),
    fire: (t: string, status?: string) => listeners[t]?.forEach((cb) => cb({ status })),
    Map: function Map() {},
  };
  return mk;
}

const w = window as unknown as Record<string, unknown>;
const script = () => document.head.querySelector<HTMLScriptElement>(`script[src="${MAPKIT_SRC}"]`);

beforeEach(() => {
  resetMapKitForTests();
  document.head.replaceChildren();
  delete w.mapkit;
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JWT, { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

describe("loadMapKit", () => {
  it("adds Apple's script once, with the callback and libraries, and resolves on Initialized", async () => {
    const p = loadMapKit(5_000);
    expect(loadMapKit()).toBe(p);
    const s = script()!;
    expect(s.crossOrigin).toBe("anonymous");
    expect(s.dataset.libraries).toBe(MAPKIT_LIBRARIES);
    expect(document.head.querySelectorAll("script")).toHaveLength(1);
    const mk = fakeMapKit();
    w.mapkit = mk;
    (w[s.dataset.callback!] as () => void)();
    await vi.waitFor(() => expect(mk.done).toHaveBeenCalledWith(JWT));
    expect(fetch).toHaveBeenCalledWith(TOKEN_URL, expect.objectContaining({ cache: "no-store" }));
    mk.fire("configuration-change", "Initialized");
    await expect(p).resolves.toBe(mk);
  });

  it("rejects when the script fails to load", async () => {
    const p = loadMapKit(5_000);
    script()!.dispatchEvent(new Event("error"));
    await expect(p).rejects.toThrow();
  });

  it("rejects when the token route answers 404 or something that is not a token", async () => {
    for (const res of [new Response("Not found", { status: 404 }), new Response("<html>login</html>", { status: 200 })]) {
      resetMapKitForTests();
      document.head.replaceChildren();
      vi.stubGlobal("fetch", vi.fn(async () => res));
      const p = loadMapKit(5_000);
      w.mapkit = fakeMapKit();
      (w[script()!.dataset.callback!] as () => void)();
      await expect(p).rejects.toThrow();
    }
  });

  it("rejects on MapKit's error event (Unauthorized) and on timeout", async () => {
    const p = loadMapKit(5_000);
    const mk = fakeMapKit();
    w.mapkit = mk;
    (w[script()!.dataset.callback!] as () => void)();
    mk.fire("error", "Unauthorized");
    await expect(p).rejects.toThrow();

    resetMapKitForTests();
    document.head.replaceChildren();
    vi.useFakeTimers();
    const q = loadMapKit(1_000);
    vi.advanceTimersByTime(1_000);
    await expect(q).rejects.toThrow();
    vi.useRealTimers();
  });

  it("tells the listeners about a failure after MapKit was ready", async () => {
    const p = loadMapKit(5_000);
    const mk = fakeMapKit();
    w.mapkit = mk;
    (w[script()!.dataset.callback!] as () => void)();
    mk.fire("configuration-change", "Initialized");
    await p;
    const cb = vi.fn();
    onMapKitFailure(cb);
    mk.fire("error", "Too Many Requests");
    expect(cb).toHaveBeenCalledTimes(1);
    const late = vi.fn();
    onMapKitFailure(late);
    expect(late).toHaveBeenCalledTimes(1);
  });
});
