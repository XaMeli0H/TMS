"use client";

import { useEffect, useRef, useState } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { estimateLoadRoute } from "@/lib/actions/load-route";
import { estimateFailed, reestimate, routeKey, withEmptyMi, withLoadedMi, type LoadFormModel } from "@/lib/loads/form-model";
import type { LoadFormOptions } from "@/lib/loads/types";

/** The miles keep one decimal (numeric(10,1)); the server refuses more (OPS-7). */
export const MILES_HINT = "One decimal place.";

type Update = (fn: (m: LoadFormModel) => LoadFormModel) => void;
type Name = "loaded_mi" | "empty_mi";

/** A pause after the last route change before the server is asked (typing a place, dragging stops). */
export const ESTIMATE_DEBOUNCE_MS = 600;

/**
 * Loaded and empty miles. Untouched they show the server's road estimate
 * (estimateLoadRoute, asked ESTIMATE_DEBOUNCE_MS after the route last changed;
 * only the latest answer counts; saveLoad recomputes the same on save); a
 * typed value is kept. What is posted always follows the model, through a
 * hidden input: clearing a field returns the model to the estimate at once
 * (or to empty when there is none), while the visible field may stay empty as
 * a draft until focus leaves it. Enter, a click on Save and blur therefore
 * all post the same value. The touched flags are posted too, so a server-side
 * rebuild of the form after a failed save knows them.
 *
 * A load in a trip (0046, `tripNumber`) shows its share of the trip's miles
 * read-only, "From trip T-…", and asks for no estimate: the trip owns them
 * (typed on the trip panel), and saveLoad keeps the stored values anyway.
 */
export function MilesFields({ model, update, options, error, loadId, tripNumber = null }: { model: LoadFormModel; update: Update; options: LoadFormOptions; error: (name: string) => string | undefined; loadId: string | null; tripNumber?: string | null }) {
  const key = routeKey(model);
  const pending = model.estState === "pending" && tripNumber === null;
  const asked = useRef(0);
  const latest = useRef(model);
  useEffect(() => {
    latest.current = model;
  });
  useEffect(() => {
    if (!pending) return;
    const ask = ++asked.current;
    const timer = setTimeout(() => {
      const m = latest.current;
      const stops = m.stops.flatMap((s) => (s.place ? [{ place_id: s.place.id, stop_type: s.stop_type }] : []));
      estimateLoadRoute({ stops, truck_id: m.truck_id === "" ? null : m.truck_id, load_id: loadId }).then(
        (r) => {
          // A stop still without a place: the loaded route is not known yet (a partial sum would mislead).
          const whole = stops.length === m.stops.length;
          if (ask === asked.current) update((cur) => reestimate(cur, { loaded_mi: whole ? r.loaded_mi : null, empty_mi: r.empty_mi }, options));
        },
        () => {
          if (ask === asked.current) update((cur) => estimateFailed(cur, options));
        },
      );
    }, ESTIMATE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [key, pending, loadId, options, update]);

  // The text shown while a cleared field still has focus; null shows the model's value.
  const [draft, setDraft] = useState<Record<Name, string | null>>({ loaded_mi: null, empty_mi: null });
  const field = (name: Name, label: string, value: string, hint: string | null) => {
    const set = name === "loaded_mi" ? withLoadedMi : withEmptyMi;
    if (tripNumber !== null)
      return (
        <Field label={label} name={name} error={error(name)} hint={`From trip ${tripNumber}`}>
          <Input id={name} value={value} readOnly className="num" />
        </Field>
      );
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
