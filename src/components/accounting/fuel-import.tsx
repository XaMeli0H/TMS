"use client";

import { RoomIdField } from "@/components/shell/room-scope";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { assignFuelUnit, dismissFuelUnit, importFuelCard, type FuelImportState, type FuelUnitState } from "@/lib/actions/fuel-card";
import { errorMessage } from "@/lib/errors/messages";
import { groupOpenLines } from "@/lib/expenses/fuel-card";
import { formatDate } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";
import type { ExpenseOption, FuelCardOpenLine } from "@/types/database";

const TH = "border-b border-line px-2 py-1.5 text-left text-label font-normal uppercase tracking-[.07em] text-muted";
const TD = "border-b border-line2 px-2 py-1.5 align-top";
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const gallonsText = (g: number) => `${g.toLocaleString("en-US", { maximumFractionDigits: 3 })} gal`;
const days = (a: string, b: string) => (a === b ? formatDate(a) : `${formatDate(a)} – ${formatDate(b)}`);

/** "Imported 52 expenses. 13 lines wait for a truck. 0 already imported." */
export function importResultText(r: NonNullable<FuelImportState["result"]>): string {
  const parts = [`Imported ${plural(r.created, "expense", "expenses")}.`];
  if (r.unmatched) parts.push(`${plural(r.unmatched, "line waits", "lines wait")} for a truck.`);
  if (r.duplicates) parts.push(`${plural(r.duplicates, "line was", "lines were")} already imported.`);
  if (r.skippedTotal) parts.push(`${plural(r.skippedTotal, "line", "lines")} skipped.`);
  return parts.join(" ");
}

/** Upload of a Fleet One transaction report (CSV): the result and the lines left out. */
export function FuelUploadForm() {
  const [state, action] = useFormAction<FuelImportState>(importFuelCard, {}, { refused: (code) => ({ error: code }) });
  const r = state.result;
  return (
    <section aria-labelledby="fuel-upload-title" className="flex flex-col gap-3 rounded-md border border-line p-4">
      <h2 id="fuel-upload-title" className="m-0 text-base font-semibold text-text">
        Upload a report
      </h2>
      <p className="m-0 text-text2">
        Fleet One › Transaction report, exported as CSV. Diesel (ULSD) and DEF lines become truck expenses; a line already imported is skipped, so the same
        period can be uploaded again.
      </p>
      <form action={action} className="flex flex-wrap items-center gap-3">
        <RoomIdField />
        <input type="file" name="file" accept=".csv,text/csv" required aria-label="Report file" className="text-text" />
        <SubmitButton size="sm" pendingLabel="Importing">
          Import
        </SubmitButton>
      </form>
      {state.error ? (
        <p role="alert" className="m-0 text-danger">
          {errorMessage(state.error)}
        </p>
      ) : null}
      {r ? (
        <div role="status" className="flex flex-col gap-1">
          <p className="m-0 text-text">
            {r.fileName}: {importResultText(r)}
          </p>
          {r.skipped.length > 0 ? (
            <ul className="m-0 pl-5 text-text2">
              {r.skipped.map((x) => (
                <li key={x.row}>
                  Row {x.row}: {x.reason}
                </li>
              ))}
              {r.skippedTotal > r.skipped.length ? <li>And {r.skippedTotal - r.skipped.length} more.</li> : null}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function UnitActions({ unitLabel, trucks }: { unitLabel: string; trucks: ExpenseOption[] }) {
  const refused = { refused: (code: string) => ({ error: code }) };
  const [assigned, assign] = useFormAction<FuelUnitState>(assignFuelUnit, {}, refused);
  const [dismissed, dismiss] = useFormAction<FuelUnitState>(dismissFuelUnit, {}, refused);
  const error = assigned.error ?? dismissed.error;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <form action={assign} className="flex items-center gap-2">
          <RoomIdField />
          <input type="hidden" name="unit_label" value={unitLabel} />
          <Select name="truck_id" required aria-label={`Truck for unit ${unitLabel || "without number"}`} defaultValue="">
            <option value="">Choose a truck</option>
            {trucks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </Select>
          <SubmitButton size="sm" pendingLabel="Assigning">
            Assign
          </SubmitButton>
        </form>
        <form action={dismiss}>
          <RoomIdField />
          <input type="hidden" name="unit_label" value={unitLabel} />
          <SubmitButton size="sm" variant="ghost" pendingLabel="Dismissing">
            Dismiss
          </SubmitButton>
        </form>
      </div>
      {error ? (
        <p role="alert" className="m-0 text-danger">
          {errorMessage(error)}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The open lines: units of the report that matched no live truck, grouped by
 * the unit as printed. Assign makes every line of the unit an expense of the
 * chosen truck; Dismiss drops them (never an expense). Edit only.
 */
export function OpenFuelUnits({ lines, trucks, canEdit }: { lines: FuelCardOpenLine[]; trucks: ExpenseOption[]; canEdit: boolean }) {
  const units = groupOpenLines(lines);
  return (
    <section aria-labelledby="fuel-open-title" className="flex flex-col gap-3">
      <h2 id="fuel-open-title" className="m-0 text-base font-semibold text-text">
        Lines without a truck
      </h2>
      {units.length === 0 ? (
        <p className="m-0 text-text2">Every imported line has a truck.</p>
      ) : (
        <>
          <p className="m-0 text-text2">
            {plural(lines.length, "line", "lines")} of {plural(units.length, "unit", "units")} matched no truck by unit number. Assign a truck to make them
            expenses, or dismiss them.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-text">
              <thead>
                <tr>
                  <th className={TH}>Unit</th>
                  <th className={TH}>Lines</th>
                  <th className={TH}>Dates</th>
                  <th className={TH}>Drivers</th>
                  <th className={`${TH} text-right`}>Gallons</th>
                  <th className={`${TH} text-right`}>Amount</th>
                  {canEdit ? <th className={TH}>Truck</th> : null}
                </tr>
              </thead>
              <tbody>
                {units.map((u) => (
                  <tr key={u.unit_label}>
                    <td className={`${TD} font-semibold`}>{u.unit_label || <span className="text-muted">No unit</span>}</td>
                    <td className={`${TD} num`}>{u.lines.length}</td>
                    <td className={TD}>{days(u.first, u.last)}</td>
                    <td className={`${TD} text-text2`}>{[...new Set(u.lines.map((l) => l.driver_name).filter(Boolean))].join(", ") || "—"}</td>
                    <td className={`${TD} num text-right`}>{gallonsText(u.gallons)}</td>
                    <td className={`${TD} num text-right`}>{formatCents(u.amount_cents)}</td>
                    {canEdit ? (
                      <td className={TD}>
                        <UnitActions unitLabel={u.unit_label} trucks={trucks} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
