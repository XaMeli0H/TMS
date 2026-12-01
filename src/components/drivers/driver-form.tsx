"use client";

import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { saveDriver } from "@/lib/actions/drivers";
import { DRIVER_FIELDS, DRIVER_STATUSES, DRIVER_TYPES, driverName } from "@/lib/drivers/model";
import { formatUsPhone, US_STATES } from "@/lib/format/us";
import type { DriverListRow } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

type Option = { value: string; label: string };

/** The offered options, plus the record's current value when it is no longer offered (an archived team, a deactivated manager). */
function withCurrent(options: Option[], current: string | null | undefined, label: string): Option[] {
  return current && !options.some((o) => o.value === current) ? [...options, { value: current, label }] : options;
}

/** Create (`row` null) or edit a driver. Fields in spec order; the server validates (parseDriverForm and the offered options). */
export function DriverForm({ row, closeHref, teams, members }: { row: DriverListRow | null; closeHref: string; teams: Option[]; members: Option[] }) {
  const teamOptions = withCurrent(teams, row?.team_id, `${row?.team_name ?? "Team"} (archived)`);
  const managerOptions = withCurrent(members, row?.fleet_manager_member_id, row?.fleet_manager_name ?? "Inactive member");
  return (
    <EntityForm action={saveDriver} title={row ? `Edit driver ${driverName(row)}` : "New driver"} closeHref={closeHref} returnTo={closeHref} id={row?.id} updatedAt={row?.updated_at}>
      {(s) => {
        const f = formHelpers(s, row ?? { status: "pre_hire", driver_type: "company" });
        const field = (name: keyof typeof DRIVER_FIELDS, control: React.ReactElement, hint?: string) => (
          <Field label={DRIVER_FIELDS[name].label} name={name} error={f.error(name)} hint={hint}>
            {control}
          </Field>
        );
        const options = (list: readonly Option[]) =>
          list.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ));
        const states = (name: "cdl_state" | "home_state") => (
          <Select name={name} defaultValue={f.value(name)}>
            <option value="">—</option>
            {US_STATES.map((st) => (
              <option key={st.code} value={st.code}>
                {st.code} · {st.name}
              </option>
            ))}
          </Select>
        );
        return (
          <>
            {field("first_name", <Input name="first_name" defaultValue={f.value("first_name")} required maxLength={60} autoComplete="off" />)}
            {field("last_name", <Input name="last_name" defaultValue={f.value("last_name")} required maxLength={60} autoComplete="off" />)}
            {field("driver_number", <Input name="driver_number" defaultValue={f.value("driver_number")} required maxLength={20} autoComplete="off" />, "Letters, digits and dashes.")}
            {field(
              "status",
              <Select name="status" defaultValue={f.value("status")}>
                {options(DRIVER_STATUSES)}
              </Select>,
            )}
            {field(
              "driver_type",
              <Select name="driver_type" defaultValue={f.value("driver_type")}>
                {options(DRIVER_TYPES)}
              </Select>,
            )}
            {field("phone", <Input type="tel" name="phone" defaultValue={s.values ? f.value("phone") : formatUsPhone(f.value("phone"))} maxLength={20} autoComplete="off" />, "US number, like 312-555-0100")}
            {field("email", <Input type="email" name="email" defaultValue={f.value("email")} maxLength={200} autoComplete="off" />)}
            {field(
              "team_id",
              <Select name="team_id" defaultValue={f.value("team_id")}>
                <option value="">—</option>
                {options(teamOptions)}
              </Select>,
            )}
            {field(
              "fleet_manager_member_id",
              <Select name="fleet_manager_member_id" defaultValue={f.value("fleet_manager_member_id")}>
                <option value="">—</option>
                {options(managerOptions)}
              </Select>,
            )}
            {field("cdl_number", <Input name="cdl_number" defaultValue={f.value("cdl_number")} maxLength={30} autoComplete="off" />)}
            {field("cdl_state", states("cdl_state"))}
            {field("cdl_expires_on", <DateField name="cdl_expires_on" defaultValue={f.value("cdl_expires_on")} />)}
            {field("medical_card_expires_on", <DateField name="medical_card_expires_on" defaultValue={f.value("medical_card_expires_on")} />)}
            {field("hired_on", <DateField name="hired_on" defaultValue={f.value("hired_on")} />)}
            {field("terminated_on", <DateField name="terminated_on" defaultValue={f.value("terminated_on")} />, "Required when terminated.")}
            {field("home_city", <Input name="home_city" defaultValue={f.value("home_city")} maxLength={100} />)}
            {field("home_state", states("home_state"))}
            {field("external_driver_id", <Input name="external_driver_id" defaultValue={f.value("external_driver_id")} maxLength={64} autoComplete="off" />)}
            <div className="col-span-2">{field("notes", <Textarea name="notes" defaultValue={f.value("notes")} maxLength={2000} />)}</div>
          </>
        );
      }}
    </EntityForm>
  );
}
