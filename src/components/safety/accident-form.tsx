"use client";

import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { DateTimeField } from "@/components/ui/date-time-field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { saveAccident } from "@/lib/actions/safety";
import { US_STATES } from "@/lib/format/us";
import { ACCIDENT_FORM_SCHEMA } from "@/lib/safety/form";
import { ACCIDENT_FIELDS, ACCIDENT_PREVENTABLE, ACCIDENT_SEVERITIES } from "@/lib/safety/model";
import type { AccidentListRow } from "@/types/database";

type Option = { value: string; label: string };

/** The offered options, plus the record's current value when it is no longer offered (an archived or terminated driver, an archived unit). */
function withCurrent(options: Option[], current: string | null | undefined, label: string | null | undefined): Option[] {
  return current && !options.some((o) => o.value === current) ? [...options, { value: current, label: label ?? "No longer active" }] : options;
}

/**
 * Create (`row` null) or edit an accident. The time is typed in the room's
 * zone (`occurredLocal`: the stored time as "YYYY-MM-DDTHH:mm" there; `zone`
 * names it); the load by its number. The server validates (parseAccidentForm
 * and the offered crew).
 */
export function AccidentForm({
  row,
  occurredLocal,
  zone,
  maxLocal,
  closeHref,
  crew,
}: {
  row: AccidentListRow | null;
  occurredLocal: string;
  zone: string;
  maxLocal: string;
  closeHref: string;
  crew: { drivers: Option[]; trucks: Option[]; trailers: Option[] };
}) {
  const drivers = withCurrent(crew.drivers, row?.driver_id, row?.driver_name);
  const trucks = withCurrent(crew.trucks, row?.truck_id, row?.truck_unit);
  const trailers = withCurrent(crew.trailers, row?.trailer_id, row?.trailer_unit);
  const defaults = row
    ? { ...row, occurred_at: occurredLocal, damage_estimate: row.damage_estimate_cents === null ? "" : (row.damage_estimate_cents / 100).toFixed(2) }
    : { severity: "minor", preventable: "undetermined", injuries: "0", fatalities: "0" };
  return (
    <EntityForm action={saveAccident} title={row ? "Edit accident" : "New accident"} closeHref={closeHref} returnTo={closeHref} id={row?.id} updatedAt={row?.updated_at}>
      {(s) => {
        const f = formHelpers(s, defaults, ACCIDENT_FORM_SCHEMA);
        const checked = (name: string) => (s.values ? s.values[name] === "on" : row ? Boolean((row as Record<string, unknown>)[name]) : false);
        const select = (name: "driver_id" | "truck_id" | "trailer_id", list: Option[]) => (
          <Field label={ACCIDENT_FIELDS[name].label} name={name} error={f.error(name)}>
            <Select name={name} defaultValue={f.value(name)}>
              <option value="">—</option>
              {list.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        );
        return (
          <>
            <Field label={`${ACCIDENT_FIELDS.occurred_at.label} (${zone})`} name="occurred_at" error={f.error("occurred_at")}>
              <DateTimeField name="occurred_at" defaultValue={f.value("occurred_at")} max={maxLocal} required />
            </Field>
            {select("driver_id", drivers)}
            {select("truck_id", trucks)}
            {select("trailer_id", trailers)}
            <Field label={ACCIDENT_FIELDS.load_id.label} name="load_number" error={f.error("load_number")} hint="Load number, if it happened on a load.">
              <Input name="load_number" defaultValue={f.value("load_number")} maxLength={30} autoComplete="off" />
            </Field>
            <Field label={ACCIDENT_FIELDS.city.label} name="city" error={f.error("city")}>
              <Input name="city" defaultValue={f.value("city")} maxLength={100} />
            </Field>
            <Field label={ACCIDENT_FIELDS.state.label} name="state" error={f.error("state")}>
              <Select name="state" defaultValue={f.value("state")}>
                <option value="">—</option>
                {US_STATES.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code} · {st.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="col-span-2">
              <Field label={ACCIDENT_FIELDS.description.label} name="description" error={f.error("description")}>
                <Textarea name="description" defaultValue={f.value("description")} maxLength={2000} required />
              </Field>
            </div>
            <Field label={ACCIDENT_FIELDS.severity.label} name="severity" error={f.error("severity")}>
              <Select name="severity" defaultValue={f.value("severity")}>
                {ACCIDENT_SEVERITIES.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={ACCIDENT_FIELDS.preventable.label} name="preventable" error={f.error("preventable")}>
              <Select name="preventable" defaultValue={f.value("preventable")}>
                {ACCIDENT_PREVENTABLE.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={ACCIDENT_FIELDS.injuries.label} name="injuries" error={f.error("injuries")}>
              <Input name="injuries" inputMode="numeric" defaultValue={f.value("injuries")} maxLength={2} />
            </Field>
            <Field label={ACCIDENT_FIELDS.fatalities.label} name="fatalities" error={f.error("fatalities")}>
              <Input name="fatalities" inputMode="numeric" defaultValue={f.value("fatalities")} maxLength={2} />
            </Field>
            <Field label="Damage estimate ($)" name="damage_estimate" error={f.error("damage_estimate")}>
              <Input name="damage_estimate" inputMode="decimal" defaultValue={f.value("damage_estimate")} maxLength={20} autoComplete="off" />
            </Field>
            <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
              <legend className="mb-1 p-0 font-medium text-text2">Recorded</legend>
              <Checkbox name="dot_recordable" label={ACCIDENT_FIELDS.dot_recordable.label} defaultChecked={checked("dot_recordable")} />
              <Checkbox name="tow_away" label={ACCIDENT_FIELDS.tow_away.label} defaultChecked={checked("tow_away")} />
              <Checkbox name="citation_issued" label={ACCIDENT_FIELDS.citation_issued.label} defaultChecked={checked("citation_issued")} />
            </fieldset>
            <div className="col-span-2">
              <Field label={ACCIDENT_FIELDS.notes.label} name="notes" error={f.error("notes")}>
                <Textarea name="notes" defaultValue={f.value("notes")} maxLength={2000} />
              </Field>
            </div>
          </>
        );
      }}
    </EntityForm>
  );
}
