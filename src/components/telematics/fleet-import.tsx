"use client";

import { unstable_rethrow } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { RoomIdField } from "@/components/shell/room-scope";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { errorCode } from "@/lib/actions/action-error";
import { addTrucksFromProvider, type AddTrucksState } from "@/lib/actions/telematics";
import { errorMessage } from "@/lib/errors/messages";
import { SKIP_REASON_TEXT, type FleetImportPlan } from "@/lib/telematics/fleet-import";

const TH = "border-b border-line px-2 py-1.5 text-left text-label font-normal uppercase tracking-[.07em] text-muted";
const TD = "border-b border-line2 px-2 py-1.5 align-top";

const trucks = (n: number) => `${n} ${n === 1 ? "truck" : "trucks"}`;

/** "Added 3 trucks", with what was left out and any later failure. */
export function addedText(s: AddTrucksState): string {
  const parts = [`Added ${trucks(s.added ?? 0)}.`];
  if (s.skipped) parts.push(`${s.skipped} skipped.`);
  if (s.error) parts.push(errorMessage(s.error));
  return parts.join(" ");
}

const Notice = createContext<(s: AddTrucksState) => void>(() => undefined);

/**
 * Holds the last "Add trucks" result above the Trucks section's error
 * boundary: the add restarts the positions feed, which writes the connection
 * row, and the page then remounts the boundary (keyed by the row's
 * updated_at), so the form's own state would be lost with it.
 */
export function AddedTrucksNotice({ children }: { children: ReactNode }) {
  const [done, setDone] = useState<AddTrucksState | null>(null);
  return (
    <Notice.Provider value={setDone}>
      {done ? (
        <p role="status" className={`m-0 mb-2 ${done.error ? "text-warn" : "text-text"}`}>
          {addedText(done)}
        </p>
      ) : null}
      {children}
    </Notice.Provider>
  );
}

async function submit(prev: AddTrucksState | undefined, form: FormData): Promise<AddTrucksState | undefined> {
  try {
    return await addTrucksFromProvider(prev ?? {}, form);
  } catch (e) {
    unstable_rethrow(e);
    return { error: errorCode(e) };
  }
}

/**
 * "Add trucks from the provider": the unmatched vehicles that would become
 * trucks (name, VIN, the unit number they get) and one button; the vehicles
 * that cannot be added, with the reason. Shown only to who may add trucks.
 */
export function FleetImport({ plan }: { plan: FleetImportPlan }) {
  const [state, action] = useFormAction(submit, undefined, { refused: (code) => ({ error: code }) });
  const report = useContext(Notice);
  useEffect(() => {
    if (state?.added) report(state);
  }, [state, report]);
  const n = plan.create.length;
  const failed = state?.error && !state.added ? errorMessage(state.error) : null;

  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-3">
      <p className="m-0 font-semibold text-text">Add trucks from the provider</p>
      {n > 0 ? (
        <>
          <p className="m-0 text-text2">
            {trucks(n)} can be added from the provider&apos;s list, linked to their vehicles.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-text">
              <thead>
                <tr>
                  <th className={TH}>Provider name</th>
                  <th className={TH}>VIN</th>
                  <th className={TH}>Unit number</th>
                </tr>
              </thead>
              <tbody>
                {plan.create.map((p) => (
                  <tr key={p.externalId}>
                    <td className={TD}>{p.name}</td>
                    <td className={TD}>{p.vin ?? <span className="text-muted">None</span>}</td>
                    <td className={TD}>{p.unit}</td>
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
            <table className="w-full border-collapse text-text">
              <thead>
                <tr>
                  <th className={TH}>Provider name</th>
                  <th className={TH}>Reason</th>
                </tr>
              </thead>
              <tbody>
                {plan.skipped.map((v) => (
                  <tr key={v.externalId}>
                    <td className={TD}>{v.name || v.externalId}</td>
                    <td className={TD}>{SKIP_REASON_TEXT[v.reason]}</td>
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
