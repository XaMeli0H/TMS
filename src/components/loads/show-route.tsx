"use client";

// "Show route" under the form's stops (spec 2026-12-01): on request, the
// planned route of the stops with a place (estimateLoadRoute, the same legs
// the miles come from). A route drawn for other stops or another truck is
// stale: it is hidden as soon as the route changes, and the button returns.
import { useState, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { estimateLoadRoute } from "@/lib/actions/load-route";
import { errorMessage } from "@/lib/errors/messages";
import { routeKey, type LoadFormModel } from "@/lib/loads/form-model";
import type { PlannedLeg, RouteStop } from "@/lib/loads/route";
import { RouteMap } from "./route-map";

type Shown = { key: string; stops: RouteStop[]; legs: PlannedLeg[] };

export function ShowRoute({ model, loadId, appleMaps }: { model: LoadFormModel; loadId: string | null; appleMaps: boolean }): ReactNode {
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const key = routeKey(model);
  const current = shown && shown.key === key ? shown : null;

  const show = () => {
    const stops: RouteStop[] = model.stops.map((s, i) => ({ lat: s.place?.lat ?? null, lng: s.place?.lng ?? null, stop_type: s.stop_type, sequence: i + 1, name: s.place?.name ?? "" }));
    const asked = model.stops.flatMap((s) => (s.place ? [{ place_id: s.place.id, stop_type: s.stop_type }] : []));
    setBusy(true);
    setFailed(false);
    estimateLoadRoute({ stops: asked, truck_id: model.truck_id === "" ? null : model.truck_id, load_id: loadId }).then(
      (r) => {
        setShown({ key, stops, legs: r.legs });
        setBusy(false);
      },
      () => {
        setFailed(true);
        setBusy(false);
      },
    );
  };

  return (
    <div className="col-span-2">
      {current ? (
        <RouteMap stops={current.stops} legs={current.legs} appleMaps={appleMaps} />
      ) : (
        <div className="flex items-center gap-3">
          <button type="button" className={buttonClass("secondary")} onClick={show} disabled={busy}>
            {busy ? "Loading route…" : "Show route"}
          </button>
          {failed ? <span className="text-secondary text-bad">{errorMessage("estimate_failed")}</span> : null}
        </div>
      )}
    </div>
  );
}
