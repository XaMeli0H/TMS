"use client";

import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { saveTruck } from "@/lib/actions/trucks";
import { US_STATES } from "@/lib/format/us";
import { truckFormSchema, VIN_INPUT_MAX } from "@/lib/trucks/form";
import { OWNERSHIP_OPTIONS, TRUCK_FIELDS, TRUCK_STATUSES } from "@/lib/trucks/model";
import type { Truck } from "@/types/database";

/** Create (`row` null) or edit a truck. Fields in spec order; the server validates (parseTruckForm). */
export function TruckForm({ row, closeHref, maxYear }: { row: Truck | null; closeHref: string; maxYear: number }) {
  return (
    <EntityForm
      action={saveTruck}
      title={row ? `Edit truck ${row.unit_number}` : "New truck"}
      closeHref={closeHref}
      returnTo={closeHref}
      id={row?.id}
      updatedAt={row?.updated_at}
    >
      {(s) => {
        // The server's rules (latest model year = maxYear): number fields say what they expect.
        const f = formHelpers(s, row ?? { status: "active", ownership: "owned" }, truckFormSchema(`${maxYear - 1}-01-01`));
        const field = (name: keyof typeof TRUCK_FIELDS, control: React.ReactElement, hint?: string) => (
          <Field label={TRUCK_FIELDS[name].label} name={name} error={f.error(name)} hint={hint}>
            {control}
          </Field>
        );
        return (
          <>
            {field("unit_number", <Input name="unit_number" defaultValue={f.value("unit_number")} required maxLength={20} autoComplete="off" />, "Letters, digits and dashes.")}
            {field(
              "status",
              <Select name="status" defaultValue={f.value("status")}>
                {TRUCK_STATUSES.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>,
            )}
            {field("vin", <Input name="vin" defaultValue={f.value("vin")} maxLength={VIN_INPUT_MAX} autoComplete="off" />)}
            {field("make", <Input name="make" defaultValue={f.value("make")} maxLength={60} />)}
            {field("model", <Input name="model" defaultValue={f.value("model")} maxLength={60} />)}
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
                {OWNERSHIP_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>,
            )}
            {field("vendor", <Input name="vendor" defaultValue={f.value("vendor")} maxLength={100} />)}
            {field("odometer_mi", <Input name="odometer_mi" defaultValue={f.value("odometer_mi")} inputMode="decimal" />, "Miles.")}
            {field("annual_inspection_expires_on", <Input type="date" name="annual_inspection_expires_on" defaultValue={f.value("annual_inspection_expires_on")} />)}
            {field("registration_expires_on", <Input type="date" name="registration_expires_on" defaultValue={f.value("registration_expires_on")} />)}
            {field("external_vehicle_id", <Input name="external_vehicle_id" defaultValue={f.value("external_vehicle_id")} maxLength={64} autoComplete="off" />)}
            <div className="col-span-2">{field("notes", <Textarea name="notes" defaultValue={f.value("notes")} maxLength={2000} />)}</div>
          </>
        );
      }}
    </EntityForm>
  );
}
