"use client";

import { useRef } from "react";
import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { buttonClass } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { findPlaceCoordinates, savePlace } from "@/lib/actions/places";
import { US_TIMEZONES } from "@/lib/format/datetime";
import { US_STATES } from "@/lib/format/us";
import type { FormState } from "@/lib/masterdata/form";
import { PLACE_FORM_SCHEMA } from "@/lib/places/form";
import { GEOFENCE_RADIUS, OVERNIGHT_PARKING, PLACE_FIELDS } from "@/lib/places/model";
import { ZONE_KINDS } from "@/lib/zones/model";
import { timezoneForState } from "@/lib/places/timezone";
import type { Place } from "@/types/database";

const FIND = "find_coordinates";

/** Save, or (the "Find coordinates" button) look the address up; both answer with the form state. */
async function saveOrFind(prev: FormState, form: FormData): Promise<FormState> {
  return form.get("intent") === FIND ? findPlaceCoordinates(prev, form) : savePlace(prev, form);
}

/**
 * State and Time zone. Picking a state fills the time zone with the state's main
 * zone, unless the user has chosen a zone that differs from it (El Paso, TX on
 * Mountain time stays Mountain). Remounted with the posted values after a failed save.
 */
function StateAndTimezone({ state: initialState, timezone: initialTz, errors }: { state: string; timezone: string; errors: { state?: string; timezone?: string } }) {
  // Uncontrolled (defaultValue): React resets a form after its action, and a controlled
  // select would then show the reset option while its state kept the old value.
  const custom = useRef(initialTz !== "" && initialTz !== timezoneForState(initialState));
  return (
    <>
      <Field label={PLACE_FIELDS.state.label} name="state" error={errors.state}>
        <Select
          name="state"
          defaultValue={initialState}
          required
          onChange={(e) => {
            const tz = e.currentTarget.form?.elements.namedItem("timezone");
            if (custom.current || !(tz instanceof HTMLSelectElement)) return;
            tz.value = timezoneForState(e.target.value) ?? "";
          }}
        >
          <option value="">—</option>
          {US_STATES.map((st) => (
            <option key={st.code} value={st.code}>
              {st.code} · {st.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={PLACE_FIELDS.timezone.label} name="timezone" error={errors.timezone} hint="Filled from the state. Change it for a place in the state's other zone.">
        <Select
          name="timezone"
          defaultValue={initialTz}
          onChange={(e) => {
            custom.current = e.target.value !== "";
          }}
        >
          <option value="">From state</option>
          {US_TIMEZONES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </Select>
      </Field>
    </>
  );
}

/**
 * Create (`row` null) or edit a place. Fields in spec order; the server validates (parsePlaceForm).
 * `prefill`: a new place's starting values from the URL (placePrefill: the live map's Create place here).
 */
export function PlaceForm({ row, closeHref, geocoder, prefill }: { row: Place | null; closeHref: string; geocoder: boolean; prefill?: Record<string, string> }) {
  const initial = row ? { ...row, tags: row.tags.join(", ") } : { geofence_radius_m: GEOFENCE_RADIUS.default, overnight_parking: "unknown", ...prefill };
  return (
    <EntityForm
      action={geocoder ? saveOrFind : savePlace}
      title={row ? `Edit ${row.name}` : "New place"}
      closeHref={closeHref}
      returnTo={closeHref}
      id={row?.id}
      updatedAt={row?.updated_at}
      secondaryAction={
        geocoder ? (
          // In the footer after Save (tree order), never the default button: Enter saves, and an
          // address goes to the geocoder only on a click here.
          <button type="submit" name="intent" value={FIND} formNoValidate className={buttonClass("secondary")}>
            Find coordinates
          </button>
        ) : undefined
      }
    >
      {(s) => {
        const f = formHelpers(s, initial, PLACE_FORM_SCHEMA);
        const field = (name: keyof typeof PLACE_FIELDS, control: React.ReactElement, hint?: string) => (
          <Field label={PLACE_FIELDS[name].label} name={name} error={f.error(name)} hint={hint}>
            {control}
          </Field>
        );
        const banned = f.value("is_banned");
        return (
          <>
            <div className="col-span-2">{field("name", <Input name="name" defaultValue={f.value("name")} required maxLength={200} />)}</div>
            <div className="col-span-2">{field("address_line1", <Input name="address_line1" defaultValue={f.value("address_line1")} required maxLength={200} />)}</div>
            {field("city", <Input name="city" defaultValue={f.value("city")} required maxLength={100} />)}
            {field("zip", <Input name="zip" defaultValue={f.value("zip")} inputMode="numeric" maxLength={10} />)}
            <StateAndTimezone state={f.value("state")} timezone={f.value("timezone")} errors={{ state: f.error("state"), timezone: f.error("timezone") }} />
            {field("lat", <Input name="lat" defaultValue={f.value("lat")} inputMode="text" autoComplete="off" />, "18 to 72, for example 41.8781.")}
            {field("lng", <Input name="lng" defaultValue={f.value("lng")} inputMode="text" autoComplete="off" />, "Negative in the US, for example -87.6298.")}
            {field(
              "geofence_radius_m",
              <Input name="geofence_radius_m" defaultValue={f.value("geofence_radius_m")} inputMode="numeric" />,
              `Meters, ${GEOFENCE_RADIUS.min} to ${GEOFENCE_RADIUS.max}. Empty is ${GEOFENCE_RADIUS.default}.`,
            )}
            {field(
              "zone_kind",
              <Select name="zone_kind" defaultValue={f.value("zone_kind")}>
                <option value="">None</option>
                {ZONE_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </Select>,
              "A zone is drawn on the Live map as a circle of the geofence radius.",
            )}
            {field(
              "overnight_parking",
              <Select name="overnight_parking" defaultValue={f.value("overnight_parking")}>
                {OVERNIGHT_PARKING.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>,
            )}
            <div className="col-span-2">{field("tags", <Input name="tags" defaultValue={f.value("tags")} maxLength={340} autoComplete="off" />, "Separate with commas. Up to 10, 30 characters each.")}</div>
            <div className="col-span-2">
              <Checkbox name="is_banned" label="Banned: do not book loads here" defaultChecked={banned === "true" || banned === "on"} />
              {f.error("is_banned") ? <p className="m-0 text-secondary font-semibold text-bad">{f.error("is_banned")}</p> : null}
            </div>
            <div className="col-span-2">{field("notes", <Textarea name="notes" defaultValue={f.value("notes")} maxLength={2000} />)}</div>
          </>
        );
      }}
    </EntityForm>
  );
}
