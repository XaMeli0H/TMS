// The place form's server-side schema. Pure.
import { US_TIMEZONES } from "@/lib/format/datetime";
import { parseForm, type FieldSpec, type ParseResult } from "@/lib/masterdata/form";
import { ZONE_KINDS } from "@/lib/zones/model";
import { GEOFENCE_RADIUS, LAT_RANGE, LNG_RANGE, OVERNIGHT_PARKING } from "./model";
import { timezoneForState } from "./timezone";

/** Fields in spec order. An empty time zone is filled from the state; empty radius and parking take their defaults. */
export const PLACE_FORM_SCHEMA = {
  name: { kind: "text", required: true, max: 200 },
  address_line1: { kind: "text", required: true, max: 200 },
  city: { kind: "text", required: true, max: 100 },
  state: { kind: "state", required: true },
  zip: { kind: "zip" },
  lat: { kind: "decimal", min: LAT_RANGE.min, max: LAT_RANGE.max, scale: 6 },
  lng: { kind: "decimal", min: LNG_RANGE.min, max: LNG_RANGE.max, scale: 6 },
  timezone: { kind: "enum", values: US_TIMEZONES.map((t) => t.value) },
  geofence_radius_m: { kind: "int", min: GEOFENCE_RADIUS.min, max: GEOFENCE_RADIUS.max },
  is_banned: { kind: "bool" },
  overnight_parking: { kind: "enum", values: OVERNIGHT_PARKING.map((o) => o.value) },
  zone_kind: { kind: "enum", values: ZONE_KINDS.map((k) => k.value) },
  tags: { kind: "tags", maxItems: 10, maxLength: 30 },
  notes: { kind: "text", max: 2000 },
} satisfies Record<string, FieldSpec>;

/** The address part, for the geocoder: the only fields findPlaceCoordinates reads. */
export const PLACE_ADDRESS_SCHEMA = {
  address_line1: PLACE_FORM_SCHEMA.address_line1,
  city: PLACE_FORM_SCHEMA.city,
  state: PLACE_FORM_SCHEMA.state,
  zip: PLACE_FORM_SCHEMA.zip,
} satisfies Record<string, FieldSpec>;

/** Parses a posted place: both coordinates or neither; an empty time zone is the state's main zone. */
export function parsePlaceForm(input: FormData | Record<string, string>): ParseResult {
  const r = parseForm(input, PLACE_FORM_SCHEMA);
  const fieldErrors: Record<string, string> = r.ok ? {} : { ...r.fieldErrors };
  const value = r.ok ? { ...r.value } : null;

  // Judged on the posted text, so the errors of other fields do not hide each other.
  const has = (k: string) => {
    const v = input instanceof FormData ? input.get(k) : Object.hasOwn(input, k) ? input[k] : undefined;
    return typeof v === "string" && v.trim() !== "";
  };

  // One coordinate without the other: the error goes under the empty one (a bad value keeps its own error).
  if (!fieldErrors.lat && !fieldErrors.lng) {
    if (has("lat") && !has("lng")) fieldErrors.lng = "coordinates_incomplete";
    else if (has("lng") && !has("lat")) fieldErrors.lat = "coordinates_incomplete";
  }

  // A zone is a circle on the map: it needs a centre.
  if (!fieldErrors.lat && !fieldErrors.lng && !fieldErrors.zone_kind && has("zone_kind") && !has("lat")) fieldErrors.zone_kind = "zone_needs_coordinates";

  if (Object.keys(fieldErrors).length > 0 || !value) return { ok: false, fieldErrors };
  if (value.timezone === null) value.timezone = timezoneForState(value.state as string);
  if (value.geofence_radius_m === null) value.geofence_radius_m = GEOFENCE_RADIUS.default;
  if (value.overnight_parking === null) value.overnight_parking = "unknown";
  return { ok: true, value };
}
