"use client";

import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { saveTrailer } from "@/lib/actions/trailers";
import { US_STATES } from "@/lib/format/us";
import { trailerFormSchema } from "@/lib/trailers/form";
import { EQUIPMENT_TYPES, TRAILER_FIELDS, TRAILER_STATUSES } from "@/lib/trailers/model";
import { VIN_INPUT_MAX } from "@/lib/trucks/form";
import { OWNERSHIP_OPTIONS } from "@/lib/trucks/model";
import type { Trailer } from "@/types/database";

/** Create (`row` null) or edit a trailer. Fields in spec order; the server validates (parseTrailerForm). */
export function TrailerForm({ row, closeHref, maxYear }: { row: Trailer | null; closeHref: string; maxYear: number }) {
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
        const f = formHelpers(s, row ?? { status: "active", equipment_type: "dry_van", ownership: "owned" }, trailerFormSchema(`${maxYear - 1}-01-01`));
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
                {options(EQUIPMENT_TYPES)}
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
                {options(OWNERSHIP_OPTIONS)}
              </Select>,
            )}
            {field("vendor", <Input name="vendor" defaultValue={f.value("vendor")} maxLength={100} />)}
            {field("annual_inspection_expires_on", <Input type="date" name="annual_inspection_expires_on" defaultValue={f.value("annual_inspection_expires_on")} />)}
            {field("registration_expires_on", <Input type="date" name="registration_expires_on" defaultValue={f.value("registration_expires_on")} />)}
            <div className="col-span-2">{field("notes", <Textarea name="notes" defaultValue={f.value("notes")} maxLength={2000} />)}</div>
          </>
        );
      }}
    </EntityForm>
  );
}
