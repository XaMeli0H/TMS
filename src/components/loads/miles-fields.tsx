"use client";

import { useState } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { withEmptyMi, withLoadedMi, type LoadFormModel } from "@/lib/loads/form-model";
import type { LoadFormOptions } from "@/lib/loads/types";

/** The miles keep one decimal (numeric(10,1)); the server refuses more (OPS-7). */
export const MILES_HINT = "One decimal place.";

type Update = (fn: (m: LoadFormModel) => LoadFormModel) => void;
type Name = "loaded_mi" | "empty_mi";

/**
 * Loaded and empty miles. Untouched they show the estimate (the same
 * functions and inputs as saveLoad, so the server records it as estimated);
 * a typed value is kept. What is posted always follows the model, through a
 * hidden input: clearing a field returns the model to the estimate at once
 * (or to empty when there is none), while the visible field may stay empty as
 * a draft until focus leaves it. Enter, a click on Save and blur therefore
 * all post the same value. The touched flags are posted too, so a server-side
 * rebuild of the form after a failed save knows them.
 */
export function MilesFields({ model, update, options, error }: { model: LoadFormModel; update: Update; options: LoadFormOptions; error: (name: string) => string | undefined }) {
  // The text shown while a cleared field still has focus; null shows the model's value.
  const [draft, setDraft] = useState<Record<Name, string | null>>({ loaded_mi: null, empty_mi: null });
  const field = (name: Name, label: string, value: string, hint: string | null) => {
    const set = name === "loaded_mi" ? withLoadedMi : withEmptyMi;
    return (
      <Field label={label} name={name} error={error(name)} hint={[hint, MILES_HINT].filter(Boolean).join(" · ")}>
        <Input
          id={name}
          value={draft[name] ?? value}
          inputMode="decimal"
          autoComplete="off"
          className="num"
          onChange={(e) => {
            const text = e.target.value;
            setDraft((d) => ({ ...d, [name]: text.trim() === "" ? text : null }));
            update((m) => set(m, text, options));
          }}
          onBlur={() => setDraft((d) => ({ ...d, [name]: null }))}
        />
      </Field>
    );
  };
  return (
    <>
      {field("loaded_mi", "Loaded miles", model.loaded_mi, model.loadedHint)}
      {field("empty_mi", "Empty miles", model.empty_mi, model.emptyHint)}
      <input type="hidden" name="loaded_mi" value={model.loaded_mi} />
      <input type="hidden" name="empty_mi" value={model.empty_mi} />
      <input type="hidden" name="loaded_mi_touched" value={model.loadedTouched ? "1" : ""} />
      <input type="hidden" name="empty_mi_touched" value={model.emptyTouched ? "1" : ""} />
    </>
  );
}
