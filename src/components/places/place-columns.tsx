import { ZonePill } from "./zone-pill";
import { Pill } from "@/components/ui/pill";
import type { ColumnDef } from "@/lib/grid/types";
import { coordinatesText, overnightParkingText, timezoneLabel } from "@/lib/places/model";
import { zoneKindText } from "@/lib/zones/model";
import type { Place } from "@/types/database";

/** Columns of /places and its export; column keys that are sortable match PLACE_LIST.sort. No cell depends on the room's date. */
export function placeColumns(): ColumnDef<Place>[] {
  return [
    // Phone card (docs/mobile.md): "Northwoods Paper Mill [Banned]" / "Green Bay, WI 54301" / tags.
    { key: "name", header: "Name", width: 220, sortable: true, hideable: false, phone: "primary", cell: (p) => <span className="font-semibold">{p.name}</span>, csv: (p) => p.name },
    { key: "city", header: "City", width: 140, sortable: true, phone: "secondary", phoneCell: (p) => `${[p.city, p.state].filter(Boolean).join(", ")}${p.zip ? ` ${p.zip}` : ""}`, cell: (p) => p.city, csv: (p) => p.city },
    { key: "state", header: "State", width: 64, sortable: true, cell: (p) => p.state, csv: (p) => p.state },
    { key: "zip", header: "ZIP", width: 90, cell: (p) => p.zip ?? "", csv: (p) => p.zip ?? "" },
    { key: "timezone", header: "Time zone", width: 100, cell: (p) => timezoneLabel(p.timezone), csv: (p) => timezoneLabel(p.timezone) },
    {
      key: "coordinates",
      header: "Coordinates",
      width: 170,
      cell: (p) => coordinatesText(p) ?? <Pill tone="warn">Missing</Pill>,
      // An empty cell rather than a word, so the column can be split or parsed as numbers.
      csv: (p) => coordinatesText(p) ?? "",
    },
    {
      key: "zone",
      header: "Zone",
      width: 110,
      cell: (p) => (p.zone_kind ? <ZonePill kind={p.zone_kind} /> : ""),
      csv: (p) => (p.zone_kind ? zoneKindText(p.zone_kind) : ""),
    },
    { key: "parking", header: "Overnight parking", width: 130, cell: (p) => overnightParkingText(p.overnight_parking), csv: (p) => overnightParkingText(p.overnight_parking) },
    { key: "banned", header: "Banned", width: 90, phone: "primary", phoneCell: (p) => (p.is_banned ? <Pill tone="bad">Banned</Pill> : null), cell: (p) => (p.is_banned ? <Pill tone="bad">Banned</Pill> : ""), csv: (p) => (p.is_banned ? "Banned" : "") },
    { key: "tags", header: "Tags", width: 180, phone: "tertiary", phoneCell: (p) => p.tags.join(", ") || null, cell: (p) => p.tags.join(", "), csv: (p) => p.tags.join(", ") },
  ];
}
