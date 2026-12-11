// The regular sync's share of "Request new photo" (0052): the open requests are read by their
// own ids, because the provider uploads the closest frame it has and that frame may be older
// than the request (the media list alone then never shows it as the asked one). Only images
// come out of here. A refusal is left to the card's check (photo-request.ts), which closes
// the request and tells the dispatcher why; a request nobody looks at simply goes stale
// and, past RETRIEVAL_MAX_AGE_MS, is no longer asked about.

import type { Deadline } from "./budget";
import type { TelematicsCameraStill, TelematicsDriver } from "./types";

/** One read per request: a few per run, the newest first (they are the ones being waited for). */
export const RETRIEVALS_PER_RUN = 5;
/**
 * An older request is no longer asked about by id (the card lets it be asked again after 30
 * minutes, and a refused one would cost a read every run). The media list still covers it.
 */
export const RETRIEVAL_MAX_AGE_MS = 2 * 3_600_000;

export interface OpenRetrieval {
  /** The provider's vehicle id the request was made for. */
  vehicleId: string;
  retrievalId: string;
  /** ISO time of the request. */
  requestedAt: string;
}

/**
 * The images of the open requests that are in, as stills of kind "requested". Best effort:
 * the first failed read ends the pass (what was read so far is kept), and so does a budget
 * below `minRemainingMs`. Never throws.
 */
export async function readRetrievedStills(
  driver: Pick<TelematicsDriver, "getCameraRetrieval">,
  open: readonly OpenRetrieval[],
  opts: { now: Date; deadline: Deadline; minRemainingMs: number },
): Promise<TelematicsCameraStill[]> {
  if (!driver.getCameraRetrieval) return [];
  const nowMs = opts.now.getTime();
  const fresh = open
    .map((r) => ({ r, at: Date.parse(r.requestedAt) }))
    .filter((x) => x.r.retrievalId !== "" && Number.isFinite(x.at) && nowMs - x.at <= RETRIEVAL_MAX_AGE_MS)
    .sort((a, b) => b.at - a.at)
    .slice(0, RETRIEVALS_PER_RUN);
  const out: TelematicsCameraStill[] = [];
  for (const { r } of fresh) {
    if (opts.deadline.remainingMs() < opts.minRemainingMs) break;
    try {
      const answer = await driver.getCameraRetrieval({ retrievalId: r.retrievalId, vehicleId: r.vehicleId, deadline: opts.deadline });
      if (answer.state === "available") out.push(answer.still);
    } catch {
      break;
    }
  }
  return out;
}
