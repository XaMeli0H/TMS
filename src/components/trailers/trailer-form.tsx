"use client";

import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { isTicked, RegistrationField } from "@/components/masterdata/registration-field";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { saveTrailer } from "@/lib/actions/trailers";
import { choiceOf, pickerEntries, type FleetListLayout, type FleetPickOption } from "@/lib/fleet/options";
import { US_STATES } from "@/lib/format/us";
import { trailerFormSchema } from "@/lib/trailers/form";
import { EQUIPMENT_TYPES, homeYardText, TRAILER_FIELDS, TRAILER_STATUSES } from "@/lib/trailers/model";
import { VIN_INPUT_MAX } from "@/lib/trucks/form";
import { OWNERSHIP_OPTIONS } from "@/lib/trucks/model";
import type { TrailerListRow } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

type Own = {
  trailerTypes: readonly FleetPickOption[];
  ownership: readonly FleetPickOption[];
  /** The room's order and hidden built-in names (0045). */
  trailerTypeLayout?: FleetListLayout;
  ownershipLayout?: FleetListLayout;
  /** The room's live yards (0041). */
  yards?: readonly FleetPickOption[];
  /** The session may choose a home yard (Places view in the room, roomFleetPickOptions); otherwise the form has no Home yard field. */
  homeYard?: boolean;
};

/** The unit's own option of one picker, offered even when it was archived since. */
const currentOption = (value: string | undefined, id: string | null | undefined, label: string | undefined) => (value === "custom" && id ? { id, label: label ?? "Unnamed" } : null);

/**
 * The Home yard picker (0041): None, the room's live yards (by name, as read), then the trailer's
 * current yard when it is not among them, marked "(archived)" or "(not a yard)", so a save keeps
 * it. Null for a session that may not choose a yard (even one RLS lets read the trailer's yard: a
 * platform admin in a room with Places switched off) or when there is nothing to offer (no live
 * yard and no readable current yard): the form then has no field at all, and the save leaves the
 * stored value alone.
 */
function homeYardEntries(own: Own, row: TrailerListRow | null): { value: string; label: string }[] | null {
  const yards = own.yards ?? [];
  const place = row?.home_place ?? null;
  if (!own.homeYard || (yards.length === 0 && place === null)) return null;
  const out = [{ value: "", label: "None" }, ...yards.filter((y) => !y.archived).map((y) => ({ value: y.id, label: y.label }))];
  const id = row?.home_place_id;
  if (id && !out.some((o) => o.value === id)) out.push({ value: id, label: place === null ? "Unnamed" : homeYardText(place) });
  return out;
}

/**
 * Create (`row` null) or edit a trailer. Fields in spec order; the server validates (parseTrailerForm).
 * `own`: the room's own types and ownership names (0032), offered after the presets, and its live
 * yards (0041) for Home yard, shown only when `own.homeYard` (Places view).
 */
export function TrailerForm({ row, closeHref, maxYear, own }: { row: TrailerListRow | null; closeHref: string; maxYear: number; own: Own }) {
  const typeEntries = pickerEntries(EQUIPMENT_TYPES, own.trailerTypes, currentOption(row?.equipment_type, row?.equipment_type_option_id, row?.equipment_type_option?.label), own.trailerTypeLayout, row?.equipment_type ?? null);
  const ownershipEntries = pickerEntries(OWNERSHIP_OPTIONS, own.ownership, currentOption(row?.ownership, row?.ownership_option_id, row?.ownership_option?.label), own.ownershipLayout, row?.ownership ?? null);
  const yardEntries = homeYardEntries(own, row);
  // The pickers' values name the room's options as "option:<id>".
  const shown = row
    ? { ...row, equipment_type: choiceOf(row.equipment_type, row.equipment_type_option_id), ownership: choiceOf(row.ownership, row.ownership_option_id) }
    : { status: "active", equipment_type: "dry_van", ownership: "owned" };
  return (
    <EntityForm
      action={saveTrailer}
      title={row ? `Edit trailer ${row.unit_number}` : "New trailer"}
      closeHref={closeHref}
      returnTo={closeHref}
      id={row?.id}
      updatedAt={row?.updated_at}
    >
      {(s) => {
        // The server's rules (latest model year = maxYear): number fields say what they expect.
        const f = formHelpers(s, shown, trailerFormSchema(`${maxYear - 1}-01-01`));
        const field = (name: keyof typeof TRAILER_FIELDS, control: React.ReactElement, hint?: string) => (
          <Field label={TRAILER_FIELDS[name].label} name={name} error={f.error(name)} hint={hint}>
            {control}
          </Field>
        );
        const options = (list: readonly { value: string; label: string }[]) =>
          list.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ));
        return (
          <>
            {field("unit_number", <Input name="unit_number" defaultValue={f.value("unit_number")} required maxLength={20} autoComplete="off" />, "Letters, digits and dashes.")}
            {field(
              "status",
              <Select name="status" defaultValue={f.value("status")}>
                {options(TRAILER_STATUSES)}
              </Select>,
            )}
            {field(
              "equipment_type",
              <Select name="equipment_type" defaultValue={f.value("equipment_type")}>
                {options(typeEntries)}
              </Select>,
            )}
            {field("length_ft", <Input name="length_ft" defaultValue={f.value("length_ft")} inputMode="numeric" min={10} max={60} />, "Feet, 10 to 60.")}
            {field("vin", <Input name="vin" defaultValue={f.value("vin")} maxLength={VIN_INPUT_MAX} autoComplete="off" />)}
            {field("make", <Input name="make" defaultValue={f.value("make")} maxLength={60} />)}
            {field("year", <Input name="year" defaultValue={f.value("year")} inputMode="numeric" min={1980} max={maxYear} />)}
            {field("plate_number", <Input name="plate_number" defaultValue={f.value("plate_number")} maxLength={12} autoComplete="off" />)}
            {field(
              "plate_state",
              <Select name="plate_state" defaultValue={f.value("plate_state")}>
                <option value="">—</option>
                {US_STATES.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code} · {st.name}
                  </option>
                ))}
              </Select>,
            )}
            {field(
              "ownership",
              <Select name="ownership" defaultValue={f.value("ownership")}>
                {options(ownershipEntries)}
              </Select>,
            )}
            {field("vendor", <Input name="vendor" defaultValue={f.value("vendor")} maxLength={100} />)}
            {yardEntries
              ? field(
                  "home_place_id",
                  <Select name="home_place_id" defaultValue={f.value("home_place_id")}>
                    {options(yardEntries)}
                  </Select>,
                )
              : null}
            {field("annual_inspection_expires_on", <DateField name="annual_inspection_expires_on" defaultValue={f.value("annual_inspection_expires_on")} />)}
            <RegistrationField
              label={TRAILER_FIELDS.registration_expires_on.label}
              date={f.value("registration_expires_on")}
              noExpiry={isTicked(f.value("registration_no_expiry"))}
              error={f.error("registration_expires_on")}
            />
            <div className="col-span-2">{field("notes", <Textarea name="notes" defaultValue={f.value("notes")} maxLength={2000} />)}</div>
          </>
        );
      }}
    </EntityForm>
  );
}
