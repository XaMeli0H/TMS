"use client";

import { unstable_rethrow } from "next/navigation";
import { useState } from "react";
import { RoomIdField } from "@/components/shell/room-scope";
import { useFormAction } from "@/components/ui/use-form-action";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { errorCode } from "@/lib/actions/action-error";
import { setTruckExternalId } from "@/lib/actions/telematics";
import { errorMessage } from "@/lib/errors/messages";
import type { FormState } from "@/lib/masterdata/form";

async function submit(prev: FormState | undefined, form: FormData): Promise<FormState | undefined> {
  try {
    return await setTruckExternalId(prev ?? {}, form);
  } catch (e) {
    unstable_rethrow(e);
    return { error: errorCode(e) };
  }
}

/** The inline "Set vehicle id" form of one truck row; posts the truck's updated_at. */
export function VehicleIdForm({ truckId, unit, externalId, updatedAt }: { truckId: string; unit: string; externalId: string | null; updatedAt: string }) {
  const [state, action] = useFormAction(submit, undefined, { refused: (code) => ({ error: code }) });
  const [value, setValue] = useState(externalId ?? "");
  const fieldError = state?.fieldErrors?.external_vehicle_id;
  const message = fieldError ? errorMessage(fieldError) : state?.error ? errorMessage(state.error) : undefined;
  const inputId = `vehicle-id-${truckId}`;
  return (
    <form action={action} className="flex flex-col gap-1">
      <RoomIdField />
      <input type="hidden" name="id" value={truckId} />
      <input type="hidden" name="updated_at" value={updatedAt} />
      <div className="flex items-center gap-1.5 max-md:w-full">
        <label htmlFor={inputId} className="sr-only">
          Vehicle id of truck {unit}
        </label>
        <Input
          id={inputId}
          name="external_vehicle_id"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={64}
          placeholder="Samsara vehicle id"
          className="w-[180px] py-1 max-md:w-auto max-md:min-w-0 max-md:flex-1"
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? `${inputId}-error` : undefined}
        />
        <SubmitButton variant="secondary" size="sm">
          Set vehicle id
        </SubmitButton>
      </div>
      {message ? (
        <p id={`${inputId}-error`} role="alert" className="m-0 text-secondary font-semibold text-bad">
          {message}
        </p>
      ) : null}
    </form>
  );
}
