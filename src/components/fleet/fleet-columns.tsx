import Link from "next/link";
import { BoardEditControls } from "@/components/fleet/board-edit-controls";
import { TagChips } from "@/components/fleet/tag-chips";
import { TagPicker } from "@/components/fleet/tag-picker";
import { buttonClass } from "@/components/ui/button";
import { StatusLabel, statusText } from "@/components/masterdata/status-label";
import { driverTypeText } from "@/lib/drivers/model";
import { formatCsvDateTime, formatDateTime } from "@/lib/format/datetime";
import { formatUsPhone } from "@/lib/format/us";
import { tagsText, type TagColor } from "@/lib/fleet/tags";
import { tasksText, type FleetRights } from "@/lib/fleet/board";
import { assetTypeLabel } from "@/lib/equipment/assignments";
import type { ColumnDef } from "@/lib/grid/types";
import { UNIT_COLUMN_WIDTH } from "@/lib/grid/unit-column";
import { equipmentTypeText, TRAILER_STATUSES } from "@/lib/trailers/model";
import { ownershipText, TRUCK_STATUSES } from "@/lib/trucks/model";
import type { FleetAssignmentHistoryRow, FleetBoardRow, FleetUnattachedTrailerRow } from "@/types/database";

const plateText = (plate: string | null, state: string | null) => [plate, state].filter(Boolean).join(" ");
const driverType = (r: FleetBoardRow) => (r.driver_type ? driverTypeText(r.driver_type) : "");
const phoneText = (r: FleetBoardRow) => (r.driver_phone ? formatUsPhone(r.driver_phone) : "");
const trailerTypeText = (r: FleetBoardRow) => (r.trailer_equipment_type ? equipmentTypeText(r.trailer_equipment_type, r.trailer_type_label) : "");
const trailerOwnText = (r: FleetBoardRow) => (r.trailer_ownership ? ownershipText(r.trailer_ownership, r.trailer_ownership_label) : "");
const link = "text-text underline-offset-2 hover:underline";

/**
 * Columns of /fleet and its export. A column of a module the session may not open is not
 * offered at all (the view returns no such data anyway): driver columns need drivers view,
 * trailer columns trailers view. Sortable keys match FLEET_BOARD_LIST.sort. In edit mode a first
 * column holds the eye and the order buttons (`boardOrder`: no column sort is on, so the arrows are offered).
 * The Tags column shows the truck's tags; in edit mode (`tags`: the room's live tags) its cell also holds the picker.
 * In edit mode with `hookHref` the Trailer cell adds a "Change trailer" (or "Hook trailer") link to the hook dialog.
 */
export function fleetColumns(
  rights: FleetRights,
  opts: { edit?: boolean; boardOrder?: boolean; tags?: { id: string; name: string; color: TagColor }[]; hookHref?: (truckId: string) => string } = {},
): ColumnDef<FleetBoardRow>[] {
  const cols: ColumnDef<FleetBoardRow>[] = [];
  // In edit mode the Trailer cell also holds a "Change trailer" button that opens the hook dialog.
  const hookHref = opts.edit ? opts.hookHref : undefined;
  if (opts.edit) {
    cols.push({
      key: "board_edit",
      link: false,
      header: "Board",
      width: opts.boardOrder ? 260 : 150,
      hideable: false,
      pinned: true,
      phone: "primary",
      cell: (r) => <BoardEditControls id={r.id} label={r.unit_number} hidden={r.board_hidden} byHand={r.board_hidden_by_hand} boardOrder={opts.boardOrder === true} />,
      csv: () => "",
    });
  }
  cols.push(
    {
      key: "truck",
      header: "Truck",
      width: UNIT_COLUMN_WIDTH + 90,
      sortable: true,
      hideable: false,
      pinned: true,
      phone: "primary",
      cell: (r) => (
        <span title={[r.unit_number, plateText(r.plate_number, r.plate_state)].filter(Boolean).join(" · ")}>
          <span className="font-semibold">{r.unit_number}</span>
          {r.plate_number ? <span className="ml-1.5 text-muted">{plateText(r.plate_number, r.plate_state)}</span> : null}
        </span>
      ),
      csvColumns: [
        { header: "Truck", csv: (r) => r.unit_number },
        { header: "Plate", csv: (r) => plateText(r.plate_number, r.plate_state) },
      ],
    },
    {
      key: "tags",
      header: "Tags",
      width: 200,
      phone: "secondary",
      ...(opts.edit ? { link: false as const } : {}),
      cell: (r) => (
        <span className="inline-flex flex-wrap items-center gap-1">
          <TagChips tags={r.tags} />
          {opts.edit ? <TagPicker truckId={r.id} unit={r.unit_number} tags={opts.tags ?? []} selected={r.tag_ids} /> : null}
        </span>
      ),
      csv: (r) => tagsText(r.tags),
    },
    { key: "status", header: "Status", width: 150, sortable: true, phone: "primary", cell: (r) => <StatusLabel value={r.status} options={TRUCK_STATUSES} />, csv: (r) => statusText(r.status, TRUCK_STATUSES) },
    { key: "ownership", header: "Ownership", width: 130, sortable: true, phone: "hidden", cell: (r) => ownershipText(r.ownership, r.ownership_label), csv: (r) => ownershipText(r.ownership, r.ownership_label) },
    { key: "owner", header: "Owner company", width: 150, sortable: true, phone: "hidden", cell: (r) => r.vendor ?? "", csv: (r) => r.vendor ?? "" },
  );
  if (rights.drivers) {
    cols.push(
      {
        key: "driver",
        header: "Driver",
        width: 160,
        sortable: true,
        phone: "secondary",
        cell: (r) =>
          r.driver_id && r.driver_name ? (
            <Link href={`/drivers?id=${r.driver_id}`} className={link} title={r.driver_name}>
              {r.driver_name}
            </Link>
          ) : (
            ""
          ),
        csv: (r) => r.driver_name ?? "",
      },
      {
        key: "phone",
        header: "Phone",
        width: 130,
        phone: "secondary",
        cell: (r) =>
          r.driver_phone ? (
            <a href={`tel:${r.driver_phone}`} className={link}>
              {phoneText(r)}
            </a>
          ) : (
            ""
          ),
        csv: phoneText,
      },
      { key: "driver_type", header: "Driver type", width: 120, phone: "hidden", cell: driverType, csv: driverType },
    );
  }
  if (rights.trailers) {
    cols.push(
      {
        key: "trailer",
        header: "Trailer",
        width: 150,
        sortable: true,
        phone: "secondary",
        ...(hookHref ? { link: false as const } : {}),
        cell: (r) => {
          const current =
            r.trailer_id && r.trailer_unit ? (
              <span title={[r.trailer_unit, trailerTypeText(r)].filter(Boolean).join(" · ")}>
                <Link href={`/trailers?id=${r.trailer_id}`} className={link}>
                  {r.trailer_unit}
                </Link>
                {trailerTypeText(r) ? <span className="ml-1.5 text-muted">{trailerTypeText(r)}</span> : null}
              </span>
            ) : (
              ""
            );
          if (!hookHref) return current;
          const text = r.trailer_id ? "Change trailer" : "Hook trailer";
          return (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              {current}
              <Link href={hookHref(r.id)} scroll={false} className={buttonClass("secondary", "sm")} aria-label={`${text} on truck ${r.unit_number}`}>
                {text}
              </Link>
            </span>
          );
        },
        csvColumns: [
          { header: "Trailer", csv: (r) => r.trailer_unit ?? "" },
          { header: "Trailer type", csv: trailerTypeText },
        ],
      },
      { key: "trailer_ownership", header: "Trailer ownership", width: 130, phone: "hidden", cell: trailerOwnText, csv: trailerOwnText },
      { key: "trailer_plate", header: "Trailer plate", width: 110, defaultHidden: true, phone: "hidden", cell: (r) => r.trailer_plate ?? "", csv: (r) => r.trailer_plate ?? "" },
    );
  }
  cols.push(
    {
      key: "tasks",
      header: "Tasks",
      width: 220,
      phone: "tertiary",
      cell: (r) => {
        const text = tasksText(r);
        return text ? (
          <span className="text-warn" title={text}>
            {text}
          </span>
        ) : (
          ""
        );
      },
      csv: tasksText,
    },
    { key: "notes", header: "Fleet notes", width: 220, phone: "hidden", cell: (r) => r.notes ?? "", csv: (r) => r.notes ?? "" },
    { key: "safety_notes", header: "Safety notes", width: 220, phone: "hidden", cell: (r) => r.safety_notes ?? "", csv: (r) => r.safety_notes ?? "" },
  );
  return cols;
}

/**
 * Columns of /fleet/history and its export; times are shown in the reader's zone, with the time
 * of day so two handovers on one day differ. No Driver column without drivers view; no On truck
 * column without trailers view (the list then holds no trailer periods).
 */
export function historyColumns(tz: string, rights: Pick<FleetRights, "drivers" | "trailers">): ColumnDef<FleetAssignmentHistoryRow>[] {
  const cols: ColumnDef<FleetAssignmentHistoryRow>[] = [
    {
      key: "unit",
      header: "Unit",
      width: UNIT_COLUMN_WIDTH + 70,
      sortable: true,
      hideable: false,
      pinned: true,
      phone: "primary",
      cell: (r) => (
        <span title={r.unit_number ?? undefined}>
          <span className="font-semibold">{r.unit_number ?? "—"}</span>
          <span className="ml-1.5 text-muted">{assetTypeLabel(r.asset_type)}</span>
        </span>
      ),
      csvColumns: [
        { header: "Unit", csv: (r) => r.unit_number ?? "" },
        { header: "Type", csv: (r) => assetTypeLabel(r.asset_type) },
      ],
    },
  ];
  if (rights.drivers) cols.push({ key: "driver", header: "Driver", width: 180, sortable: true, phone: "secondary", cell: (r) => r.driver_name ?? "", csv: (r) => r.driver_name ?? "" });
  // 0056: a trailer's hook period names its truck here (a hook has no driver).
  if (rights.trailers) cols.push({ key: "hooked_truck", header: "On truck", width: 110, phone: "secondary", cell: (r) => r.hooked_truck_unit ?? "", csv: (r) => r.hooked_truck_unit ?? "" });
  cols.push(
    { key: "started", header: "From", width: 150, sortable: true, phone: "secondary", cell: (r) => formatDateTime(r.started_at, tz), csv: (r) => formatCsvDateTime(r.started_at, tz) },
    {
      key: "ended",
      header: "To",
      width: 150,
      sortable: true,
      phone: "secondary",
      cell: (r) => (r.ended_at === null ? "Now" : formatDateTime(r.ended_at, tz)),
      csv: (r) => (r.ended_at === null ? "" : formatCsvDateTime(r.ended_at, tz)),
    },
    { key: "assigned_by", header: "Assigned by", width: 160, phone: "hidden", cell: (r) => r.assigned_by_name ?? "", csv: (r) => r.assigned_by_name ?? "" },
    { key: "note", header: "Note", phone: "tertiary", cell: (r) => r.note ?? "", csv: (r) => r.note ?? "" },
  );
  return cols;
}

/**
 * Columns of the "Trailers not on a truck" tab: the same facts as the block under the trucks.
 * No Yard column without Places view. No Driver column: a loose trailer has no driver.
 */
export function looseTrailerColumns(rights: { yards: boolean }): ColumnDef<FleetUnattachedTrailerRow>[] {
  const cols: ColumnDef<FleetUnattachedTrailerRow>[] = [
    {
      key: "unit",
      header: "Unit",
      width: UNIT_COLUMN_WIDTH + 30,
      hideable: false,
      pinned: true,
      phone: "primary",
      cell: (r) => (
        <Link href={`/trailers?id=${r.id}`} className="font-semibold hover:underline">
          {r.unit_number}
        </Link>
      ),
      csv: (r) => r.unit_number,
    },
  ];
  if (rights.yards) cols.push({ key: "yard", header: "Yard", width: 160, phone: "secondary", cell: (r) => r.home_yard_name ?? "", csv: (r) => r.home_yard_name ?? "" });
  const type = (r: FleetUnattachedTrailerRow) => equipmentTypeText(r.equipment_type, r.type_label);
  const plate = (r: FleetUnattachedTrailerRow) => plateText(r.plate_number, r.plate_state);
  cols.push(
    { key: "type", header: "Type", width: 140, phone: "secondary", cell: type, csv: type },
    { key: "status", header: "Status", width: 150, phone: "primary", cell: (r) => <StatusLabel value={r.status} options={TRAILER_STATUSES} />, csv: (r) => statusText(r.status, TRAILER_STATUSES) },
    { key: "ownership", header: "Ownership", width: 130, phone: "hidden", cell: (r) => ownershipText(r.ownership, r.ownership_label), csv: (r) => ownershipText(r.ownership, r.ownership_label) },
    { key: "plate", header: "Plate", width: 120, phone: "hidden", cell: plate, csv: plate },
  );
  return cols;
}
