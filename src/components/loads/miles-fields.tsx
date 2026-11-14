"use client";

import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { withEmptyMi, withLoadedMi, type LoadFormModel } from "@/lib/loads/form-model";
import type { LoadFormOptions } from "@/lib/loads/types";

type Update = (fn: (m: LoadFormModel) => LoadFormModel) => void;

/**
 * Loaded and empty miles. Untouched they show the estimate (the same
 * functions and inputs as saveLoad, so the server records it as estimated);
 * a typed value is kept until the field is left empty, which returns it to
 * the estimate when focus leaves. The touched flags are posted too, so a
 * server-side rebuild of the form after a failed save knows them.
 */
export function MilesFields({ model, update, options, error }: { model: LoadFormModel; update: Update; options: LoadFormOptions; error: (name: string) => string | undefined }) {
  const field = (name: "loaded_mi" | "empty_mi", label: string, value: string, hint: string | null, touched: boolean) => {
    const set = name === "loaded_mi" ? withLoadedMi : withEmptyMi;
    const touchedKey = name === "loaded_mi" ? "loadedTouched" : "emptyTouched";
    return (
      <Field label={label} name={name} error={error(name)} hint={hint ?? undefined}>
        <Input
          name={name}
          value={value}
          inputMode="decimal"
          autoComplete="off"
          className="num"
          // While typing an empty field stays empty; leaving it empty returns it to the estimate.
          onChange={(e) => {
            const text = e.target.value;
            update((m) => (text.trim() === "" ? { ...m, [name]: text, [touchedKey]: true } : set(m, text, options)));
          }}
          onBlur={(e) => {
            const text = e.target.value;
            if (text.trim() === "" && touched) update((m) => set(m, "", options));
          }}
        />
      </Field>
    );
  };
  return (
    <>
      {field("loaded_mi", "Loaded miles", model.loaded_mi, model.loadedHint, model.loadedTouched)}
      {field("empty_mi", "Empty miles", model.empty_mi, model.emptyHint, model.emptyTouched)}
      <input type="hidden" name="loaded_mi_touched" value={model.loadedTouched ? "1" : ""} />
      <input type="hidden" name="empty_mi_touched" value={model.emptyTouched ? "1" : ""} />
    </>
  );
}
