"use client";

import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { DateField } from "@/components/ui/date-field";

/**
 * A unit's registration date with "No expiration date" under it (0032): while
 * the box is ticked the date is cleared and disabled, so it is not posted and
 * the server stores a permanent registration without a date.
 */
export function RegistrationField({ label, date, noExpiry, error }: { label: string; date: string; noExpiry: boolean; error?: string }) {
  const [permanent, setPermanent] = useState(noExpiry);
  const [value, setValue] = useState(noExpiry ? "" : date);
  return (
    <div className="flex flex-col gap-1.5">
      <Field label={label} name="registration_expires_on" error={error}>
        <DateField name="registration_expires_on" value={value} onChange={(e) => setValue(e.target.value)} disabled={permanent} />
      </Field>
      <Checkbox
        name="registration_no_expiry"
        label="No expiration date"
        checked={permanent}
        onChange={(e) => {
          setPermanent(e.target.checked);
          if (e.target.checked) setValue("");
        }}
      />
    </div>
  );
}

/** A posted or stored flag as the checkbox reads it ("on" after a failed save, true or "true" from the row). */
export const isTicked = (v: string) => v === "on" || v === "true";
