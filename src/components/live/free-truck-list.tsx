"use client";

import Link from "next/link";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { FIELD_CLASS } from "@/components/ui/input";
import { StatusDot, type StatusTone } from "@/components/ui/status-dot";
import type { TruckListItem, TruckState } from "@/lib/dispatch/live-model";
import { truckNameParts } from "@/lib/dispatch/truck-label";
import { googleMapsHref } from "@/lib/maps/google-link";
import { zoneLine, type MapZone } from "@/lib/zones/model";

/** The list's groups, in order; "No signal" (offline) starts collapsed. Dots in the markers' tones. */
export const TRUCK_GROUPS: { state: TruckState; label: string; dot: StatusTone }[] = [
  { state: "moving", label: "Moving", dot: "ok" },
  { state: "stopped", label: "Stopped", dot: "idle" },
  { state: "offline", label: "No signal", dot: "idle" },
];

/** The zone a truck stands in, by truck id. */
type ZoneOf = Readonly<Record<string, Pick<MapZone, "name" | "kind">>>;

/** The zone a truck's row shows: only with a fix (without one the row says "No position yet"). */
const shownZone = (t: TruckListItem, zoneOf: ZoneOf | undefined) => (t.locatedAt ? zoneOf?.[t.truckId] : undefined);

/**
 * Trucks whose plate, unit number, driver's name or, with `zoneOf`, the name of the zone its row
 * shows contains `query` (case-insensitive, trimmed); all for an empty query.
 */
export function filterTrucks(trucks: readonly TruckListItem[], query: string, zoneOf?: ZoneOf): TruckListItem[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [...trucks];
  const has = (s: string | null | undefined) => (s ?? "").toLowerCase().includes(q);
  return trucks.filter((t) => has(t.plate) || has(t.unit) || has(t.driverName) || has(shownZone(t, zoneOf)?.name));
}

/** The groups that have trucks, in TRUCK_GROUPS order; each keeps the input's order (the model's, by unit number). */
export function groupTrucks(trucks: readonly TruckListItem[]): { state: TruckState; label: string; dot: StatusTone; trucks: TruckListItem[] }[] {
  return TRUCK_GROUPS.map((g) => ({ ...g, trucks: trucks.filter((t) => t.state === g.state) })).filter((g) => g.trucks.length > 0);
}

/**
 * The side panel on the Free trucks layer (fix wave C-4) and, titled "All
 * trucks", on the All trucks layer: a search over plate, unit, driver and zone, then the
 * trucks grouped Moving, Stopped and No signal (collapsed, unless it is the only group), each a link
 * (`?truck=`) that centres the map on it and marks it. ↑/↓ (and Home/End)
 * move between the visible rows, across groups. The rows scroll inside the panel.
 */
export function TruckList({
  title = "Free trucks",
  empty = "No free trucks right now.",
  trucks,
  hrefFor,
  selectedId,
  zoneOf,
}: {
  title?: string;
  /** Said when the list is empty. */
  empty?: string;
  trucks: TruckListItem[];
  hrefFor: Record<string, string>;
  selectedId: string | null;
  /** The zone a truck stands in, by truck id: its line replaces the place, and the search finds it by name. */
  zoneOf?: ZoneOf;
}): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const searchId = useId();
  const groups = groupTrucks(filterTrucks(trucks, query, zoneOf));
  const searching = query.trim() !== "";

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    // Rows inside a collapsed group are not on screen: skipped.
    const links = Array.from(root.current?.querySelectorAll<HTMLAnchorElement>("a[data-free-truck]") ?? []).filter((a) => !a.closest("details:not([open])"));
    const at = links.indexOf(e.target as HTMLAnchorElement);
    if (at < 0 || links.length === 0) return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? links.length - 1 : Math.min(links.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)));
    links[next].focus();
  };

  return (
    <div ref={root} onKeyDown={onKeyDown} className="flex min-h-0 flex-col overflow-hidden border-r border-line max-md:flex-1 max-md:border-r-0">
      {/* On a phone the heading sits under the sheet's handle (live-sheet.tsx); the search starts below it. */}
      <div className="grid gap-2 px-3.5 pt-3 pb-2 max-md:gap-3 max-md:px-4 max-md:pt-[22px]">
        <h2 className="m-0 text-[13.5px] font-[650] text-text max-md:text-[15px]">{`${title} (${trucks.length})`}</h2>
        {trucks.length > 0 ? (
          <>
            <label htmlFor={searchId} className="sr-only">
              Search trucks
            </label>
            <input
              id={searchId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search plate, unit or driver"
              autoComplete="off"
              className={`${FIELD_CLASS} py-1 max-md:py-2`}
            />
          </>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2 max-md:overscroll-contain">
        {trucks.length === 0 ? <p className="m-0 px-3.5 py-6 text-text2">{empty}</p> : groups.length === 0 ? <p className="m-0 px-3.5 py-6 text-text2">No trucks match</p> : null}
        {groups.map((g) => {
          // No signal starts collapsed, unless a search is on, the chosen truck is in it or it is the only group with trucks (QA ops: the list looked empty).
          const open = g.state !== "offline" || searching || groups.length === 1 || g.trucks.some((t) => t.truckId === selectedId);
          return (
            <details key={g.state} open={open || undefined} data-group={g.state} className="group">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3.5 pt-2 pb-1 text-label font-normal tracking-[.07em] text-muted uppercase select-none hover:text-text2 max-md:min-h-11 max-md:px-4 max-md:py-0 [&::-webkit-details-marker]:hidden">
                <StatusDot tone={g.dot} />
                <span>{`${g.label} · ${g.trucks.length}`}</span>
                <span aria-hidden="true" className="ml-auto inline-block transition-transform group-open:rotate-90">
                  ›
                </span>
              </summary>
              <ul className="m-0 list-none p-0">
                {g.trucks.map((t) => {
                  const on = t.truckId === selectedId;
                  const zone = shownZone(t, zoneOf);
                  const where = t.locatedAt ? [t.place, t.ago].filter(Boolean).join(" · ") : "No position yet";
                  const name = truckNameParts(t);
                  return (
                    <li key={t.truckId}>
                      <Link
                        data-free-truck
                        href={hrefFor[t.truckId] ?? "#"}
                        scroll={false}
                        aria-current={on ? "true" : undefined}
                        title={t.location ?? undefined}
                        className={cx("grid border-l-2 px-3.5 py-1 text-text no-underline hover:bg-hover max-md:px-4 max-md:py-2 max-md:active:bg-hover", on ? "border-selbar bg-sel" : "border-transparent")}
                      >
                        <span className="truncate">
                          <span className="num font-semibold">{name.primary}</span>
                          {name.secondary ? <span className="num text-muted">{` ${name.secondary}`}</span> : null}
                          {t.driverName ? <span className="text-text2">{` · ${t.driverName}`}</span> : null}
                        </span>
                        <span className="num truncate text-secondary text-muted">
                          {zone ? (
                            <>
                              <span className={zone.kind === "restricted" ? "text-bad" : undefined}>{zoneLine(zone)}</span>
                              {t.ago ? ` · ${t.ago}` : null}
                            </>
                          ) : (
                            where
                          )}
                        </span>
                      </Link>
                      {on && t.lat !== null && t.lng !== null ? (
                        <a
                          href={googleMapsHref(t.lat, t.lng)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block border-l-2 border-selbar bg-sel px-3.5 pb-1 text-secondary text-muted hover:text-text max-md:px-4 max-md:py-2"
                        >
                          Open in Google Maps
                        </a>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </details>
          );
        })}
      </div>
    </div>
  );
}
