"use client";

import { unstable_rethrow } from "next/navigation";
import { createContext, useContext, type ReactNode } from "react";
import { RoomIdField } from "@/components/shell/room-scope";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { errorCode } from "@/lib/actions/action-error";
import { addTrucksFromProvider, type AddTrucksState } from "@/lib/actions/telematics";
import { errorMessage } from "@/lib/errors/messages";
import { skipReasonText, type FleetImportPlan } from "@/lib/telematics/fleet-import";

const TH = "border-b border-line px-2 py-1.5 text-left text-label font-normal uppercase tracking-[.07em] text-muted";
const TD = "border-b border-line2 px-2 py-1.5 align-top";
// Phone (docs/mobile.md): the tables' rows as cards.
const CARD_ROW = "max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-2 max-md:gap-y-1 max-md:border-b max-md:border-line2 max-md:py-2.5";
const CARD_CELL = "max-md:block max-md:min-w-0 max-md:border-0 max-md:p-0";

const trucks = (n: number) => `${n} ${n === 1 ? "truck" : "trucks"}`;

/** "Added 3 trucks", with what was left out and any later failure. */
export function addedText(s: AddTrucksState): string {
  const parts = [`Added ${trucks(s.added ?? 0)}.`];
  if (s.skipped) parts.push(`${s.skipped} skipped.`);
  if (s.error) parts.push(errorMessage(s.error));
  return parts.join(" ");
}

async function submit(prev: AddTrucksState | undefined, form: FormData): Promise<AddTrucksState | undefined> {
  try {
    return await addTrucksFromProvider(prev ?? {}, form);
  } catch (e) {
    unstable_rethrow(e);
    return { error: errorCode(e) };
  }
}

type Scope = { state: AddTrucksState | undefined; action: (form: FormData) => void };

const ImportScope = createContext<Scope | null>(null);

/**
 * Owns the "Add trucks" action and its result, above the Trucks section's
 * error boundary, and shows "Added N trucks" until the page is left.
 *
 * The state must live here, not in the form: the add revalidates the page and
 * restarts the positions feed (which writes the connection row), so the
 * action's result arrives in the same render as a server tree whose boundary
 * has a new key (the row's updated_at) and whose plan is empty. A form that
 * held its own action state was unmounted in that very commit and its result
 * went with it. This component sits outside the keyed boundary and is never
 * unmounted by a re-render of the section, so the result always lands here.
 */
export function AddedTrucksNotice({ children }: { children: ReactNode }) {
  const [state, action] = useFormAction(submit, undefined, { refused: (code) => ({ error: code }) });
  return (
    <ImportScope.Provider value={{ state, action }}>
      {state?.added ? (
        <p role="status" className={`m-0 mb-2 ${state.error ? "text-warn" : "text-text"}`}>
          {addedText(state)}
        </p>
      ) : null}
      {children}
    </ImportScope.Provider>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "53 vehicles at the provider: 50 matched, 1 can be added, 2 cannot." */
export function vehicleCountText(plan: FleetImportPlan): string {
  return `${plural(plan.vehicles, "vehicle", "vehicles")} at the provider: ${plan.matched} matched, ${plan.create.length} can be added, ${plan.skipped.length} cannot.`;
}

/**
 * "Add trucks from the provider": the unmatched vehicles that would become
 * trucks (name, VIN, the unit number they get) and one button; the vehicles
 * that cannot be added, with the reason. Shown only to who may add trucks.
 */
export function FleetImport({ plan }: { plan: FleetImportPlan }) {
  const scope = useContext(ImportScope);
  if (!scope) throw new Error("FleetImport needs AddedTrucksNotice above it");
  const { state, action } = scope;
  const n = plan.create.length;
  const failed = state?.error && !state.added ? errorMessage(state.error) : null;

  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-3">
      <p className="m-0 font-semibold text-text">Add trucks from the provider</p>
      <p className="m-0 text-text2">{vehicleCountText(plan)}</p>
      {n > 0 ? (
        <>
          <p className="m-0 text-text2">
            {trucks(n)} can be added from the provider&apos;s list, linked to their vehicles.
          </p>
          <div className="overflow-x-auto">
            {/* Phone (docs/mobile.md): a card per vehicle: its name and the unit number it gets, then the VIN. */}
            <table className="w-full border-collapse text-text max-md:block">
              <thead className="max-md:hidden">
                <tr>
                  <th className={TH}>Provider name</th>
                  <th className={TH}>VIN</th>
                  <th className={TH}>Unit number</th>
                </tr>
              </thead>
              <tbody className="max-md:block">
                {plan.create.map((p) => (
                  <tr key={p.externalId} className={CARD_ROW}>
                    <td className={`${TD} ${CARD_CELL} max-md:font-semibold`}>{p.name}</td>
                    {/* The words before the values are drawn by CSS on a phone only (the cells' text stays the value). */}
                    <td className={`${TD} ${CARD_CELL} max-md:order-last max-md:basis-full max-md:text-secondary max-md:text-text2 max-md:before:text-muted max-md:before:content-['VIN_']`}>
                      {p.vin ?? <span className="text-muted">None</span>}
                      {p.sharedVinWith ? (
                        <span className="block text-secondary text-muted">VIN shared with {p.sharedVinWith}, added without VIN</span>
                      ) : null}
                    </td>
                    <td className={`${TD} ${CARD_CELL} max-md:before:text-muted max-md:before:content-['as_unit_']`}>{p.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form action={action} className="flex flex-col gap-1">
            <RoomIdField />
            <div>
              <SubmitButton variant="secondary">Add {trucks(n)}</SubmitButton>
            </div>
            {failed ? (
              <p role="alert" className="m-0 text-secondary font-semibold text-bad">
                {failed}
              </p>
            ) : null}
          </form>
        </>
      ) : (
        <p className="m-0 text-text2">No vehicles can be added.</p>
      )}
      {plan.skipped.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="m-0 text-text2">{plan.skipped.length} cannot be added:</p>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-text max-md:block">
              <thead className="max-md:hidden">
                <tr>
                  <th className={TH}>Provider name</th>
                  <th className={TH}>Reason</th>
                </tr>
              </thead>
              <tbody className="max-md:block">
                {plan.skipped.map((v) => (
                  <tr key={v.externalId} className={CARD_ROW}>
                    <td className={`${TD} ${CARD_CELL} max-md:font-semibold`}>{v.name || v.externalId}</td>
                    <td className={`${TD} ${CARD_CELL} max-md:basis-full max-md:text-secondary max-md:text-text2`}>{skipReasonText(v)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
