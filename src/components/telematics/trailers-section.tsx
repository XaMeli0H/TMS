import { errorMessage } from "@/lib/errors/messages";
import { getTrailerMatchSummary, type MatchError, type TrailerMatchData } from "@/lib/telematics/queries";
import { waitText } from "@/lib/telematics/settings";
import type { UnlinkedTrailer } from "@/lib/telematics/trailer-match";
import { PROVIDERS } from "@/lib/telematics/types";

/** Why a Samsara trailer is not linked, with the units in question. */
export function unlinkedReason(u: UnlinkedTrailer, units: Record<string, string>): string {
  const unitsOf = u.trailerIds.map((id) => units[id] ?? "?").join(", ");
  if (u.reason === "several_trailers") return `Fits several TMS trailers: ${unitsOf}`;
  if (u.reason === "shared_trailer") return `Another Samsara trailer fits ${unitsOf} too`;
  return "No TMS trailer with this number";
}

/**
 * The section's sentence for an unanswered trailer list: the Trucks section's
 * set (matchErrorText), said of the trailer list. `enabled` and `canEdit` as
 * there: a connection that is off asks who can edit to turn it on, and tells
 * anyone else it is off.
 */
export function trailerErrorText(code: string, enabled: boolean, canEdit: boolean): string {
  if (code === "not_configured") return "Save a connection to see how your trailers match the provider's trailers.";
  if (code === "unavailable") {
    if (enabled) return errorMessage("telematics_trailers_unavailable");
    return errorMessage(canEdit ? "telematics_trailers_disabled" : "telematics_trailers_disabled_view");
  }
  if (code === "rate_limited") return errorMessage("telematics_trailers_rate_limited");
  if (code === "internal") return errorMessage("telematics_trailers_provider_error");
  return errorMessage(`telematics_${code}`);
}

/**
 * The Trailers section (a server component under the Trucks one): how many
 * trailers the provider has, how many are linked to a TMS trailer, and each
 * unlinked one with its reason. It never replaces the page: any failure is the
 * section's own sentence (trailerErrorText).
 */
export async function TrailersSection({ organizationId, tz, canEdit, enabled }: { organizationId: string; tz: string; canEdit: boolean; enabled: boolean }) {
  let data: TrailerMatchData | MatchError;
  try {
    data = await getTrailerMatchSummary(organizationId);
  } catch {
    data = { error: "internal" };
  }
  if ("error" in data) {
    const text = data.error === "wait" ? waitText(data.waitUntil, tz) : trailerErrorText(data.error, enabled, canEdit);
    return <p className="m-0 text-text2">{text}</p>;
  }
  const provider = PROVIDERS.find((p) => p.value === data.provider)?.label ?? "Samsara";
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0">{`${provider} trailers: ${data.total} · linked to TMS trailers: ${data.linked}`}</p>
      {data.unlinked.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {data.unlinked.map((u) => (
            <li key={u.externalId} className="flex flex-wrap gap-x-2">
              <span className="font-medium">{u.name || u.externalId}</span>
              <span className="text-text2">{unlinkedReason(u, data.units)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
