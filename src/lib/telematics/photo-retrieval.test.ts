// readRetrievedStills: the sync's read of open photo requests by their own ids.
import { deadlineIn, type Deadline } from "./budget";
import { readRetrievedStills, RETRIEVAL_MAX_AGE_MS, RETRIEVALS_PER_RUN, type OpenRetrieval } from "./photo-retrieval";
import type { CameraRetrieval, TelematicsCameraStill } from "./types";

const NOW = new Date("2026-12-11T15:05:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
const still = (vehicleId: string): TelematicsCameraStill => ({ externalId: vehicleId, kind: "requested", takenAt: ago(8), url: "https://example.invalid/still/asked.jpg", urlExpiresAt: "2026-12-11T23:00:00.000Z" });
const req = (n: number, min: number): OpenRetrieval => ({ vehicleId: `v${n}`, retrievalId: `r-${n}`, requestedAt: ago(min) });

function driverOf(answer: (retrievalId: string) => CameraRetrieval | Error) {
  const asked: { retrievalId: string; vehicleId: string; deadline?: Deadline }[] = [];
  return {
    asked,
    getCameraRetrieval: async (o: { retrievalId: string; vehicleId: string; deadline?: Deadline }): Promise<CameraRetrieval> => {
      asked.push(o);
      const a = answer(o.retrievalId);
      if (a instanceof Error) throw a;
      return a;
    },
  };
}
const opts = (deadline: Deadline = deadlineIn(60_000)) => ({ now: NOW, deadline, minRemainingMs: 3_000 });

describe("readRetrievedStills", () => {
  it("a driver that cannot read a request by id gives nothing", async () => {
    expect(await readRetrievedStills({}, [req(1, 2)], opts())).toEqual([]);
  });

  it("returns the images that are in; pending and refused requests give none", async () => {
    const d = driverOf((id) => (id === "r-1" ? { state: "available", still: still("v1") } : id === "r-2" ? { state: "pending" } : { state: "refused", reason: "no_footage" }));
    const deadline = deadlineIn(60_000);
    expect(await readRetrievedStills(d, [req(1, 2), req(2, 3), req(3, 4)], opts(deadline))).toEqual([still("v1")]);
    expect(d.asked).toEqual([
      { retrievalId: "r-1", vehicleId: "v1", deadline },
      { retrievalId: "r-2", vehicleId: "v2", deadline },
      { retrievalId: "r-3", vehicleId: "v3", deadline },
    ]);
  });

  it(`asks about at most ${RETRIEVALS_PER_RUN} requests, the newest first`, async () => {
    const d = driverOf(() => ({ state: "pending" }));
    const open = [9, 1, 7, 3, 5, 2, 8].map((min) => req(min, min));
    await readRetrievedStills(d, open, opts());
    expect(d.asked.map((a) => a.retrievalId)).toEqual(["r-1", "r-2", "r-3", "r-5", "r-7"]);
  });

  it("skips a request older than a day, one without an id and one with an unreadable time", async () => {
    const d = driverOf(() => ({ state: "pending" }));
    const old: OpenRetrieval = { vehicleId: "v1", retrievalId: "r-old", requestedAt: new Date(NOW.getTime() - RETRIEVAL_MAX_AGE_MS - 1000).toISOString() };
    await readRetrievedStills(d, [old, { vehicleId: "v2", retrievalId: "", requestedAt: ago(1) }, { vehicleId: "v3", retrievalId: "r-3", requestedAt: "soon" }, req(4, 1)], opts());
    expect(d.asked.map((a) => a.retrievalId)).toEqual(["r-4"]);
  });

  it("the first failed read ends the pass and keeps what was read; it never throws", async () => {
    const d = driverOf((id) => (id === "r-1" ? { state: "available", still: still("v1") } : new Error("boom")));
    expect(await readRetrievedStills(d, [req(1, 1), req(2, 2), req(3, 3)], opts())).toEqual([still("v1")]);
    expect(d.asked.map((a) => a.retrievalId)).toEqual(["r-1", "r-2"]);
  });

  it("stops when the run's budget is nearly spent", async () => {
    const d = driverOf(() => ({ state: "available", still: still("v1") }));
    let left = 10_000;
    const deadline = { remainingMs: () => left } as Deadline;
    const first = driverOf((id) => {
      left = 2_000;
      return { state: "available", still: still(id) };
    });
    expect(await readRetrievedStills(first, [req(1, 1), req(2, 2)], { now: NOW, deadline, minRemainingMs: 3_000 })).toHaveLength(1);
    expect(await readRetrievedStills(d, [req(1, 1)], { now: NOW, deadline, minRemainingMs: 3_000 })).toEqual([]);
    expect(d.asked).toEqual([]);
  });
});
