import { Pill } from "@/components/ui/pill";
import { errorMessage } from "@/lib/errors/messages";
import { formatDayTime } from "@/lib/format/datetime";
import type { MatchData } from "@/lib/telematics/queries";
import { ambiguityLabel } from "@/lib/telematics/settings";
import type { MatchVia } from "@/lib/telematics/match";
import { VehicleIdForm } from "./vehicle-id-form";

const VIA: Record<MatchVia, string> = { external_id: "Samsara id", unit_number: "Unit number", vin: "VIN" };

const TH = "border-b border-line px-2 py-1.5 text-left text-label font-normal uppercase tracking-[.07em] text-muted";
const TD = "border-b border-line2 px-2 py-1.5 align-top";
// Phone (docs/mobile.md): one card per row: the unit and how it matched, then the vehicle and its last
// position, then the "Set vehicle id" form across the card. Desktop keeps the table.
const ROW = "max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-2 max-md:gap-y-1 max-md:border-b max-md:border-line2 max-md:py-2.5";
const CELL = "max-md:block max-md:min-w-0 max-md:border-0 max-md:p-0 max-md:empty:hidden";
const UNIT = `${TD} ${CELL} max-md:font-semibold`;
const SUB = `${TD} ${CELL} max-md:text-secondary max-md:text-text2`;
const FORM = `${TD} ${CELL} max-md:basis-full max-md:pt-1`;

/**
 * The Trucks section's text when the live vehicle list could not be read.
 * `enabled`: the saved connection is turned on; `canEdit`: the person may
 * turn it on. No sentence here speaks of the next sync (fix wave C-5; stream
 * P, fix round 1, ruling 5), and none asks for a reload (P-3).
 */
export function matchErrorText(code: string, enabled: boolean, canEdit: boolean): string {
  if (code === "not_configured") return "Save a connection to see how your trucks match the provider's vehicles.";
  if (code === "unavailable") {
    if (enabled) return errorMessage("telematics_trucks_unavailable");
    return errorMessage(canEdit ? "telematics_trucks_disabled" : "telematics_trucks_disabled_view");
  }
  if (code === "rate_limited") return errorMessage("telematics_trucks_rate_limited");
  if (code === "internal") return errorMessage("telematics_trucks_provider_error");
  return errorMessage(`telematics_${code}`);
}

/** The Trucks section's empty state: the room has no trucks yet. */
export const NO_TRUCKS = "No trucks yet. Add trucks, or add them from the provider above.";

/**
 * How the provider's vehicles match the room's trucks: one row per truck
 * (matched or not, with the vehicle's ambiguity when one points at it), then
 * the ambiguous vehicles and the vehicles that are not in the fleet.
 */
export function MatchTable({ data, tz, canEdit }: { data: MatchData; tz: string; canEdit: boolean }) {
  const byTruck = new Map(data.matched.map((m) => [m.truckId, m]));
  const ambiguousFor = new Map<string, string>();
  for (const a of data.ambiguous) for (const t of a.truckIds) if (!ambiguousFor.has(t)) ambiguousFor.set(t, ambiguityLabel(a));
  const trucks = [...data.trucks].sort((a, b) => a.unit_number.localeCompare(b.unit_number, "en", { numeric: true }) || a.id.localeCompare(b.id));
  const simulator = data.provider === "simulator";
  const setForm = canEdit && !simulator;
  const vehicleName = (id: string) => data.vehicleNames[id] || id;

  // No trucks yet (ACC-10): a sentence instead of a bare header; the provider's vehicles still list if there are any.
  if (data.trucks.length === 0 && data.ambiguous.length + data.unknownVehicles.length === 0) return <p className="m-0 text-text2">{NO_TRUCKS}</p>;

  return (
    <div className="flex flex-col gap-2">
      {data.trucks.length === 0 ? (
        <p className="m-0 text-text2">{NO_TRUCKS}</p>
      ) : (
        <p className="m-0 text-text">
          {data.matched.length} of {data.trucks.length} trucks matched
        </p>
      )}
      {simulator && data.trucks.length > 0 ? <p className="m-0 text-secondary text-muted">The simulator links each truck to its own vehicle.</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-text max-md:block">
          <thead className="max-md:hidden">
            <tr>
              <th className={TH}>Unit</th>
              <th className={TH}>Matched by</th>
              <th className={TH}>Vehicle</th>
              <th className={TH}>Last position</th>
              {setForm ? <th className={TH}>Vehicle id</th> : null}
            </tr>
          </thead>
          <tbody className="max-md:block">
            {trucks.map((t) => {
              const m = byTruck.get(t.id);
              const at = data.positionsAt[t.id];
              const note = ambiguousFor.get(t.id);
              return (
                <tr key={t.id} className={ROW}>
                  <td className={UNIT}>
                    <span className="md:hidden">Truck </span>
                    {t.unit_number}
                  </td>
                  <td className={`${TD} ${CELL}`}>{m ? (simulator ? "Simulator" : VIA[m.via]) : <Pill tone={note ? "warn" : "neutral"}>{note ?? "No vehicle"}</Pill>}</td>
                  <td className={`${SUB} max-md:basis-full`}>
                    {m ? (
                      <>
                        <span className="text-muted md:hidden">Vehicle </span>
                        {vehicleName(m.externalId)}
                        {at ? <span className="num md:hidden"> · {formatDayTime(at, tz)}</span> : null}
                      </>
                    ) : (
                      <span className="text-muted">None</span>
                    )}
                  </td>
                  <td className={`${TD} num ${CELL} max-md:hidden`}>{at ? formatDayTime(at, tz) : <span className="text-muted">—</span>}</td>
                  {setForm ? (
                    <td className={FORM}>
                      <VehicleIdForm truckId={t.id} unit={t.unit_number} externalId={t.external_vehicle_id} updatedAt={t.updated_at} />
                    </td>
                  ) : null}
                </tr>
              );
            })}
            {data.ambiguous.map((a) => (
              <tr key={`a-${a.externalId}`} className={ROW}>
                <td className={`${TD} ${CELL} max-md:hidden`}>
                  <span className="text-muted">None</span>
                </td>
                <td className={`${TD} ${CELL} max-md:order-2`}>
                  <Pill tone="warn">{ambiguityLabel(a)}</Pill>
                </td>
                <td className={`${TD} ${CELL} max-md:order-1 max-md:font-semibold`}>
                  {a.name || a.externalId} <span className="text-secondary text-muted max-md:font-normal">({a.externalId})</span>
                </td>
                <td className={`${TD} ${CELL}`} />
                {setForm ? <td className={`${TD} ${CELL}`} /> : null}
              </tr>
            ))}
            {data.unknownVehicles.map((v) => (
              <tr key={`u-${v.externalId}`} className={ROW}>
                <td className={`${TD} ${CELL} max-md:hidden`}>
                  <span className="text-muted">None</span>
                </td>
                <td className={`${TD} ${CELL} max-md:order-2`}>
                  <Pill tone="neutral">Not in your fleet</Pill>
                </td>
                <td className={`${TD} ${CELL} max-md:order-1 max-md:font-semibold`}>
                  {v.name || v.externalId} <span className="text-secondary text-muted max-md:font-normal">({v.externalId})</span>
                </td>
                <td className={`${TD} ${CELL}`} />
                {setForm ? <td className={`${TD} ${CELL}`} /> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
