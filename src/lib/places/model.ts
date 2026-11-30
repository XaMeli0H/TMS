// Places (spec 5.6, 10а.1): pickup and delivery facilities, their options and
// the table description. Pure: imported by client forms and the seed script.
import { US_TIMEZONES } from "@/lib/format/datetime";
import type { EntityTable } from "@/lib/masterdata/types";
import { ZONE_KINDS } from "@/lib/zones/model";
import type { Place } from "@/types/database";

export const OVERNIGHT_PARKING = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "unknown", label: "Unknown" },
] as const satisfies readonly { value: string; label: string }[];

export type OvernightParking = (typeof OVERNIGHT_PARKING)[number]["value"];

/** Coordinates a place may have: the contiguous US, Alaska and Hawaii (the SQL checks the same bounds). */
export const LAT_RANGE = { min: 18, max: 72 } as const;
export const LNG_RANGE = { min: -180, max: -65 } as const;

/** Geofence radius in meters (the column's unit, spec 5.6). */
export const GEOFENCE_RADIUS = { min: 50, max: 5000, default: 500 } as const;

export const PLACES_TABLE: EntityTable = {
  table: "places",
  entityType: "place",
  constraints: {},
};

/** "Central" for "America/Chicago"; an unknown zone is shown as stored. */
export function timezoneLabel(tz: string): string {
  return US_TIMEZONES.find((t) => t.value === tz)?.label ?? tz;
}

/** "Yes", "No", "Unknown". */
export function overnightParkingText(v: string): string {
  return OVERNIGHT_PARKING.find((o) => o.value === v)?.label ?? v;
}

/** "41.8781, -87.6298", or null without coordinates. */
export function coordinatesText(p: Pick<Place, "lat" | "lng">): string | null {
  return p.lat === null || p.lng === null ? null : `${Number(p.lat)}, ${Number(p.lng)}`;
}

type FieldLabel = { label: string; options?: readonly { value: string; label: string }[] };

/** Field labels, shared by the form, the detail panel and the change history: one per column, a wrong name fails to compile. */
export const PLACE_FIELDS = {
  name: { label: "Name" },
  address_line1: { label: "Address" },
  city: { label: "City" },
  state: { label: "State" },
  zip: { label: "ZIP" },
  lat: { label: "Latitude" },
  lng: { label: "Longitude" },
  timezone: { label: "Time zone", options: US_TIMEZONES },
  geofence_radius_m: { label: "Geofence radius" },
  is_banned: { label: "Banned" },
  overnight_parking: { label: "Overnight parking", options: OVERNIGHT_PARKING },
  tags: { label: "Tags" },
  notes: { label: "Notes" },
  zone_kind: { label: "Zone", options: ZONE_KINDS },
} satisfies Record<keyof Omit<Place, "id" | "organization_id" | "archived_at" | "created_at" | "updated_at">, FieldLabel>;
