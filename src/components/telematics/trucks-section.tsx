import { getMatchSummary, type MatchData, type MatchError } from "@/lib/telematics/queries";
import { waitText } from "@/lib/telematics/settings";
import { FleetImport } from "./fleet-import";
import { MatchTable, matchErrorText } from "./match-table";

/**
 * The Trucks section (a server component, streamed in its own Suspense
 * boundary by the page). Whatever happens inside, including a throw before
 * any provider call (a missing environment variable), it renders the
 * section's error text: it never replaces the page. While the provider asks
 * us to wait, it says until when, in the room's zone, above a held list if
 * one is held. `enabled`: the saved connection is turned on (an
 * unanswered list then asks who can edit to turn it on, and tells anyone
 * else it is off). `canAddTrucks`: may create trucks from the provider's
 * unmatched vehicles (admin: edit and trucks: edit); the "Add trucks" part
 * shows only then, while the connection is on and some unmatched,
 * unambiguous vehicle is listed.
 */
export async function TrucksSection({
  organizationId,
  tz,
  canEdit,
  enabled,
  canAddTrucks = false,
}: {
  organizationId: string;
  tz: string;
  canEdit: boolean;
  enabled: boolean;
  canAddTrucks?: boolean;
}) {
  let data: MatchData | MatchError;
  try {
    data = await getMatchSummary(organizationId);
  } catch {
    data = { error: "internal" };
  }
  if ("error" in data) {
    const text = data.error === "wait" ? waitText(data.waitUntil, tz) : matchErrorText(data.error, enabled, canEdit);
    return <p className="m-0 text-text2">{text}</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      {data.waitUntil ? <p className="m-0 text-secondary text-warn">{waitText(data.waitUntil, tz)}</p> : null}
      {canAddTrucks && enabled && data.importPlan.create.length + data.importPlan.skipped.length > 0 ? <FleetImport plan={data.importPlan} /> : null}
      <MatchTable data={data} tz={tz} canEdit={canEdit} />
    </div>
  );
}
