// getCameraRetrieval: one "Request new photo" read by its own id.
// Field names and status values ← https://developers.samsara.com/reference/getmediaretrieval (read 2026-12-11).
// No test makes a network request: every call goes to the injected fake fetch.
import { createDriver } from "./driver";
import { TelematicsError } from "./errors";

const TOKEN = "samsara-secret-TEST-123";
const PATH = "/cameras/media/retrieval";
const NOW = new Date("2026-12-11T15:05:00Z");

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(reply: () => Response) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: new URL(String(input)), init: init ?? {} });
    return reply();
  });
  const d = createDriver({ provider: "samsara", config: {} }, { token: TOKEN, fetch: fetchFn as unknown as typeof fetch, now: () => NOW, retryRateLimit: false });
  return { d, calls };
}

const item = (o: Record<string, unknown> = {}) => ({
  vehicleId: "v1",
  input: "dashcamRoadFacing",
  mediaType: "image",
  status: "available",
  startTime: "2026-12-11T14:57:10Z",
  endTime: "2026-12-11T14:57:10Z",
  availableAtTime: "2026-12-11T15:01:00Z",
  urlInfo: { url: "https://example.invalid/still/asked.jpg", urlExpiryTime: "2026-12-11T23:01:00Z" },
  ...o,
});
const answer = (items: unknown[]) => () => json({ data: { media: items } });
const ask = (h: ReturnType<typeof harness>) => h.d.getCameraRetrieval!({ retrievalId: "r-123", vehicleId: "v1" });

describe("samsara getCameraRetrieval", () => {
  it("asks for the retrieval by its id with a GET and the token", async () => {
    const h = harness(answer([item()]));
    await ask(h);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].url.pathname).toBe(PATH);
    expect(h.calls[0].url.searchParams.get("retrievalId")).toBe("r-123");
    expect(h.calls[0].init.method ?? "GET").toBe("GET");
    expect(h.calls[0].init.body ?? null).toBeNull();
    expect((h.calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("an available image is the requested still, even when its frame is older than the request", async () => {
    // Asked at 15:00; the closest frame the camera had is from 14:57:10.
    expect(await ask(harness(answer([item()])))).toEqual({
      state: "available",
      still: { externalId: "v1", kind: "requested", takenAt: "2026-12-11T14:57:10.000Z", url: "https://example.invalid/still/asked.jpg", urlExpiresAt: "2026-12-11T23:01:00.000Z" },
    });
  });

  it("pending, an empty answer, an unknown status and an unreadable body are all pending", async () => {
    for (const reply of [
      answer([item({ status: "pending", urlInfo: undefined })]),
      answer([]),
      answer([item({ status: "somethingNew" })]),
      () => json({ data: {} }),
      () => json({ data: [{ id: "not-a-retrieval" }] }),
      () => json({}),
    ]) {
      expect(await ask(harness(reply))).toEqual({ state: "pending" });
    }
  });

  it("an available image without a readable time, link or expiry is not usable yet: pending", async () => {
    for (const bad of [{ startTime: "soon" }, { urlInfo: { urlExpiryTime: "2026-12-11T23:01:00Z" } }, { urlInfo: { url: "https://example.invalid/still/asked.jpg" } }, { urlInfo: null }]) {
      expect(await ask(harness(answer([item(bad)])))).toEqual({ state: "pending" });
    }
  });

  it("invalid and unavailable are refused as no_footage, failed as upload_failed", async () => {
    expect(await ask(harness(answer([item({ status: "invalid", urlInfo: undefined })])))).toEqual({ state: "refused", reason: "no_footage" });
    expect(await ask(harness(answer([item({ status: "unavailable", urlInfo: undefined })])))).toEqual({ state: "refused", reason: "no_footage" });
    expect(await ask(harness(answer([item({ status: "failed", urlInfo: undefined })])))).toEqual({ state: "refused", reason: "upload_failed" });
  });

  it("an image beats a refusal, and a pending item keeps a refusal from being final", async () => {
    expect((await ask(harness(answer([item({ status: "failed" }), item()])))).state).toBe("available");
    expect(await ask(harness(answer([item({ status: "invalid" }), item({ status: "pending" })])))).toEqual({ state: "pending" });
  });

  it("only this vehicle's road-facing image counts", async () => {
    const others = [item({ vehicleId: "v2" }), item({ input: "dashcamDriverFacing" }), item({ mediaType: "videoHighRes" }), item({ vehicleId: undefined })];
    expect(await ask(harness(answer(others)))).toEqual({ state: "pending" });
    // The same for a refusal: another camera's failure says nothing about the asked image.
    expect(await ask(harness(answer([item({ input: "dashcamDriverFacing", status: "failed" })])))).toEqual({ state: "pending" });
  });

  it("a numeric vehicle id in the answer matches the stored one", async () => {
    const h = harness(answer([item({ vehicleId: 281474976710001 })]));
    expect((await h.d.getCameraRetrieval!({ retrievalId: "r-123", vehicleId: "281474976710001" })).state).toBe("available");
  });

  it("of several available images the latest frame is taken", async () => {
    const r = await ask(harness(answer([item({ startTime: "2026-12-11T14:50:00Z" }), item({ startTime: "2026-12-11T14:59:00Z" }), item({ startTime: "2026-12-11T14:55:00Z" })])));
    expect(r).toMatchObject({ state: "available", still: { takenAt: "2026-12-11T14:59:00.000Z" } });
  });

  it("the provider's errors are thrown as their kinds, never as an answer", async () => {
    const kind = async (status: number) => {
      try {
        await ask(harness(() => json({ message: "no" }, status)));
        return "no error";
      } catch (e) {
        return e instanceof TelematicsError ? e.kind : "not a TelematicsError";
      }
    };
    expect(await kind(403)).toBe("licence");
    expect(await kind(429)).toBe("rate_limited");
    expect(await kind(500)).toBe("unavailable");
    expect(await kind(404)).not.toBe("no error");
  });
});
