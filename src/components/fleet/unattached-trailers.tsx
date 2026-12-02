import { StatusLabel } from "@/components/masterdata/status-label";
import { TRAILERS_BLOCK_CAP, trailerYardGroups } from "@/lib/fleet/board";
import { equipmentTypeText, TRAILER_STATUSES } from "@/lib/trailers/model";
import { ownershipText } from "@/lib/trucks/model";
import type { FleetUnattachedTrailerRow } from "@/types/database";
import Link from "next/link";
import type { ReactNode } from "react";

const th = "border-b border-line px-2 py-[7px] text-left text-secondary font-medium text-muted first:pl-[18px] last:pr-[18px]";
const groupTh = "border-b border-line bg-raised px-2 py-[7px] text-left text-secondary font-medium text-text2 first:pl-[18px] last:pr-[18px]";
const td = "border-b border-line2 px-2 py-2 align-top first:pl-[18px] last:pr-[18px]";

/**
 * "Trailers not on a truck" under the board: the first rows of fleet_unattached_trailers, and how many more there are. The block shows only with trailers view.
 * With `yards` (Places view) and at least one trailer in a yard whose name the reader sees, a Yard column and one row group (tbody) per home yard,
 * headed by a row header across the table; otherwise the plain table (a room without home yards gets no empty column and no lone group).
 */
export function UnattachedTrailers({ rows, total, canOpenDrivers, yards, toggle }: { rows: FleetUnattachedTrailerRow[]; total: number; canOpenDrivers: boolean; yards: boolean; toggle?: ReactNode }) {
  const grouped = yards && rows.some((r) => r.home_yard_name);
  const columns = 5 + (canOpenDrivers ? 1 : 0) + (grouped ? 1 : 0);
  const groups = grouped ? trailerYardGroups(rows) : [{ key: "all", label: "", rows }];
  return (
    <section aria-labelledby="fleet-unattached" className="flex-none border-t border-line pb-4">
      <div className="flex items-center justify-between gap-2 px-[18px] pb-1.5 pt-3">
        <h2 id="fleet-unattached" className="m-0 text-label font-normal uppercase tracking-[.07em] text-muted">
          Trailers not on a truck{total > 0 ? ` (${total})` : ""}
        </h2>
        {toggle}
      </div>
      {rows.length === 0 ? (
        <p className="m-0 px-[18px] text-muted">Every trailer is on a truck.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="num w-full min-w-[640px] border-collapse">
            <thead>
              <tr>
                <th scope="col" className={th}>Unit</th>
                {grouped ? <th scope="col" className={th}>Yard</th> : null}
                <th scope="col" className={th}>Type</th>
                <th scope="col" className={th}>Status</th>
                <th scope="col" className={th}>Ownership</th>
                <th scope="col" className={th}>Plate</th>
                {canOpenDrivers ? <th scope="col" className={th}>Driver</th> : null}
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g.key}>
                {grouped ? (
                  <tr>
                    <th scope="rowgroup" colSpan={columns} className={groupTh}>
                      {`${g.label} · ${g.rows.length}`}
                    </th>
                  </tr>
                ) : null}
                {g.rows.map((t) => (
                  <tr key={t.id}>
                    <td className={td}>
                      <Link href={`/trailers?id=${t.id}`} className="font-semibold hover:underline">
                        {t.unit_number}
                      </Link>
                    </td>
                    {grouped ? <td className={td}>{t.home_yard_name ?? ""}</td> : null}
                    <td className={td}>{equipmentTypeText(t.equipment_type, t.type_label)}</td>
                    <td className={td}>
                      <StatusLabel value={t.status} options={TRAILER_STATUSES} />
                    </td>
                    <td className={td}>{ownershipText(t.ownership, t.ownership_label)}</td>
                    <td className={td}>{[t.plate_number, t.plate_state].filter(Boolean).join(" ")}</td>
                    {canOpenDrivers ? (
                      <td className={td}>
                        {t.driver_id && t.driver_name ? (
                          <Link href={`/drivers?id=${t.driver_id}`} className="hover:underline">
                            {t.driver_name}
                          </Link>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
      {total > TRAILERS_BLOCK_CAP ? <p className="m-0 px-[18px] pt-1.5 text-secondary text-muted">{`Showing the first ${TRAILERS_BLOCK_CAP} of ${total} trailers.`}</p> : null}
    </section>
  );
}
