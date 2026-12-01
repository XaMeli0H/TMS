"use client";

import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { saveRepairOrder } from "@/lib/actions/maintenance";
import { centsToDecimal } from "@/lib/accounting/csv";
import { unitKey } from "@/lib/maintenance/form";
import { MAX_PROBLEM, MAX_REPAIR_NOTES, MAX_REPORTED_BY, MAX_VENDOR, MAX_VENDOR_INVOICE, REPAIR_KINDS, REPAIR_URGENCIES, unitLabel } from "@/lib/maintenance/model";
import type { RepairOrderListRow, RepairUnitOption } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

const money = (c: number | null | undefined) => (c === null || c === undefined ? "" : centsToDecimal(c));

/**
 * Report a problem (`row` null: the unit is chosen here, `unit` preselects
 * one) or edit a repair order (its unit is fixed). The server validates
 * (parseRepairFields) and gives the number. Costs are typed in dollars.
 */
export function RepairForm({
  row,
  units,
  unit,
  closeHref,
  returnTo,
  today,
}: {
  row: RepairOrderListRow | null;
  units: RepairUnitOption[];
  unit: string;
  closeHref: string;
  returnTo: string;
  today: string;
}) {
  const defaults = row
    ? { ...row, parts: money(row.parts_cents), labor: money(row.labor_cents) }
    : { unit, kind: "repair", urgency: "normal", reported_on: today };
  const trucks = units.filter((u) => u.unit_type === "truck");
  const trailers = units.filter((u) => u.unit_type === "trailer");
  return (
    <EntityForm
      action={saveRepairOrder}
      title={row ? `Edit ${row.ro_number}` : "Report a problem"}
      closeHref={closeHref}
      returnTo={returnTo}
      id={row?.id}
      updatedAt={row?.updated_at}
      confirmDiscard={row ? "Discard your changes?" : "Discard this report?"}
      focusFirstField
    >
      {(s) => {
        const f = formHelpers(s, defaults);
        // A completed repair order changes only its costs, vendor, invoice and notes: the rest is shown, not offered.
        const completed = row?.status === "completed";
        const locked = <T extends { value: string }>(list: readonly T[], current: string) => (completed ? list.filter((o) => o.value === current) : list);
        return (
          <>
            {row ? (
              <div className="col-span-2 text-text2">{unitLabel(row.unit_type, row.unit_number)}</div>
            ) : (
              <Field label="Unit" name="unit" error={f.error("unit")}>
                <Select name="unit" defaultValue={f.value("unit")} required>
                  <option value="">Choose a truck or trailer</option>
                  <optgroup label="Trucks">
                    {trucks.map((u) => (
                      <option key={u.id} value={unitKey("truck", u.id)}>
                        {unitLabel("truck", u.unit_number)}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Trailers">
                    {trailers.map((u) => (
                      <option key={u.id} value={unitKey("trailer", u.id)}>
                        {unitLabel("trailer", u.unit_number)}
                      </option>
                    ))}
                  </optgroup>
                </Select>
              </Field>
            )}
            <Field label="Urgency" name="urgency" error={f.error("urgency")}>
              <Select name="urgency" defaultValue={f.value("urgency")}>
                {locked(REPAIR_URGENCIES, f.value("urgency")).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="col-span-2">
              <Field label="Problem" name="problem" error={f.error("problem")} hint="What happened, in a sentence or two.">
                <Textarea name="problem" rows={2} required maxLength={MAX_PROBLEM} defaultValue={f.value("problem")} readOnly={completed} />
              </Field>
            </div>
            <Field label="Kind" name="kind" error={f.error("kind")}>
              <Select name="kind" defaultValue={f.value("kind")}>
                {locked(REPAIR_KINDS, f.value("kind")).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Reported by" name="reported_by" error={f.error("reported_by")}>
              <Input name="reported_by" maxLength={MAX_REPORTED_BY} defaultValue={f.value("reported_by")} readOnly={completed} />
            </Field>
            <Field label="Reported on" name="reported_on" error={f.error("reported_on")}>
              <DateField name="reported_on" required max={today} defaultValue={f.value("reported_on")} readOnly={completed} />
            </Field>
            <Field label="Planned date" name="scheduled_on" error={f.error("scheduled_on")}>
              <DateField name="scheduled_on" defaultValue={f.value("scheduled_on")} readOnly={completed} />
            </Field>
            <Field label="Vendor or shop" name="vendor" error={f.error("vendor")}>
              <Input name="vendor" maxLength={MAX_VENDOR} defaultValue={f.value("vendor")} />
            </Field>
            {!row || row.unit_type === "truck" ? (
              <Field label="Odometer (mi)" name="odometer_mi" error={f.error("odometer_mi")} hint={row ? undefined : "Trucks only."}>
                <Input name="odometer_mi" inputMode="decimal" defaultValue={f.value("odometer_mi")} readOnly={completed} />
              </Field>
            ) : (
              <div />
            )}
            <Field label="Parts ($)" name="parts" error={f.error("parts")}>
              <Input name="parts" inputMode="decimal" defaultValue={f.value("parts")} />
            </Field>
            <Field label="Labor ($)" name="labor" error={f.error("labor")}>
              <Input name="labor" inputMode="decimal" defaultValue={f.value("labor")} />
            </Field>
            <Field label="Vendor invoice" name="vendor_invoice_number" error={f.error("vendor_invoice_number")}>
              <Input name="vendor_invoice_number" maxLength={MAX_VENDOR_INVOICE} defaultValue={f.value("vendor_invoice_number")} />
            </Field>
            <div className="col-span-2">
              <Field label="Notes" name="notes" error={f.error("notes")}>
                <Textarea name="notes" rows={3} maxLength={MAX_REPAIR_NOTES} defaultValue={f.value("notes")} />
              </Field>
            </div>
          </>
        );
      }}
    </EntityForm>
  );
}
