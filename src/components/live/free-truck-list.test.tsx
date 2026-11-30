// Fix wave C-4: the Free trucks layer lists the free trucks in the side panel;
// the minimal view: search, groups by state, short place and age.
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { MapMarker } from "@/lib/dispatch/live-model";
import { filterTrucks, groupTrucks, TruckList } from "./free-truck-list";
import { clusterElement, isClusterable, isMarkerSelected, markerAttributes, markerClass, markerHref, markerText } from "./marker";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-16T15:00:00Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

type Item = Parameters<typeof TruckList>[0]["trucks"][number];
const item = (o: Partial<Item> & Pick<Item, "truckId" | "unit">): Item => ({ plate: null, driverName: null, location: null, locatedAt: null, state: "offline", place: null, ago: null, lat: null, lng: null, ...o });

const TRUCKS: Item[] = [
  item({ truckId: "T1", unit: "1041", driverName: "Marcus Hill", location: "1200 W Jefferson St, Joliet, IL, 60431", place: "Joliet, IL", locatedAt: "2026-11-16T14:58:00Z", ago: "2 min ago", state: "moving" }),
  item({ truckId: "T2", unit: "1052" }),
];

/** Moving 1041 and 1103, stopped 1060, no signal 1052 (no fix) and 1077 (stale). */
const MIXED: Item[] = [
  TRUCKS[0],
  TRUCKS[1],
  item({ truckId: "T3", unit: "1060", location: "Gary, IN", place: "Gary, IN", locatedAt: "2026-11-16T14:58:00Z", ago: "2 min ago", state: "stopped" }),
  item({ truckId: "T4", unit: "1077", driverName: "Ana Ortiz", location: "I-80 W", place: "I-80 W", locatedAt: "2026-11-16T12:00:00Z", ago: "3 h ago", state: "offline" }),
  item({ truckId: "T5", unit: "1103", driverName: "Dale Moss", location: "Toledo, OH", place: "Toledo, OH", locatedAt: "2026-11-16T15:00:00Z", ago: "now", state: "moving" }),
];
const HREFS = Object.fromEntries(MIXED.map((t) => [t.truckId, `/live?layer=all&truck=${t.truckId}`]));
const groupOf = (state: string) => document.querySelector<HTMLDetailsElement>(`details[data-group="${state}"]`);
const units = () => screen.getAllByRole("link").map((a) => a.querySelector(".num")?.textContent);

describe("TruckList on the Free trucks layer", () => {
  it("heads 'Free trucks (N)' and names each truck: unit, driver, short place and the fix's age; each links to its truck", () => {
    render(<TruckList trucks={TRUCKS} hrefFor={{ T1: "/live?layer=free&truck=T1", T2: "/live?layer=free&truck=T2" }} selectedId="T1" />);
    expect(screen.getByRole("heading", { name: "Free trucks (2)" })).toBeInTheDocument();
    const links = screen.getAllByRole("link", { hidden: true });
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/live?layer=free&truck=T1", "/live?layer=free&truck=T2"]);
    expect(links[0]).toHaveTextContent("1041 · Marcus Hill");
    expect(links[0]).toHaveTextContent("Joliet, IL · 2 min ago");
    expect(links[0]).toHaveAttribute("aria-current", "true");
    expect(links[1]).toHaveTextContent("1052No position yet");
    expect(links[1]).not.toHaveAttribute("aria-current");
  });

  it("says so when there are none", () => {
    render(<TruckList trucks={[]} hrefFor={{}} selectedId={null} />);
    expect(screen.getByRole("heading", { name: "Free trucks (0)" })).toBeInTheDocument();
    expect(screen.getByText("No free trucks right now.")).toBeInTheDocument();
  });
});

describe("TruckList on the All trucks layer", () => {
  it("heads 'All trucks (N)', says nothing for a truck without a driver and 'No position yet' without a fix", () => {
    render(<TruckList title="All trucks" empty="No trucks yet." trucks={MIXED} hrefFor={HREFS} selectedId="T3" />);
    expect(screen.getByRole("heading", { name: "All trucks (5)" })).toBeInTheDocument();
    const byUnit = (u: string) => screen.getAllByRole("link", { hidden: true }).find((a) => a.querySelector(".num")?.textContent === u)!;
    expect(byUnit("1052")).toHaveTextContent(/^1052No position yet$/);
    expect(byUnit("1060")).toHaveTextContent(/^1060Gary, IN · 2 min ago$/);
    expect(screen.queryByText(/No driver/)).toBeNull();
    expect(byUnit("1060")).toHaveAttribute("href", "/live?layer=all&truck=T3");
    expect(byUnit("1060")).toHaveAttribute("aria-current", "true");
    // The full location label on hover.
    expect(byUnit("1041")).toHaveAttribute("title", "1200 W Jefferson St, Joliet, IL, 60431");
  });

  it("groups Moving, Stopped, No signal in that order with counts, by unit within a group; No signal starts collapsed", () => {
    render(<TruckList title="All trucks" trucks={MIXED} hrefFor={HREFS} selectedId={null} />);
    const groups = Array.from(document.querySelectorAll("details"));
    expect(groups.map((d) => d.querySelector("summary span:not([aria-hidden])")?.textContent)).toEqual(["Moving · 2", "Stopped · 1", "No signal · 2"]);
    expect(groups.map((d) => d.open)).toEqual([true, true, false]);
    expect(Array.from(groupOf("moving")!.querySelectorAll("a .num:first-child")).map((n) => n.textContent)).toEqual(["1041", "1103"]);
    expect(Array.from(groupOf("offline")!.querySelectorAll("a .num:first-child")).map((n) => n.textContent)).toEqual(["1052", "1077"]);
  });

  it("does not draw an empty group, and opens No signal when the chosen truck is in it", () => {
    render(<TruckList title="All trucks" trucks={MIXED.filter((t) => t.state !== "stopped")} hrefFor={HREFS} selectedId="T4" />);
    expect(groupOf("stopped")).toBeNull();
    expect(groupOf("offline")!.open).toBe(true);
  });

  it("No signal is open when it is the only group: every truck without a signal does not look like an empty list (QA ops)", () => {
    render(<TruckList title="All trucks" trucks={MIXED.filter((t) => t.state === "offline")} hrefFor={HREFS} selectedId={null} />);
    expect(groupOf("offline")!.open).toBe(true);
  });

  it("filters by unit or driver as you type, keeps the heading's total, and says when nothing matches", () => {
    render(<TruckList title="All trucks" trucks={MIXED} hrefFor={HREFS} selectedId={null} />);
    const search = screen.getByRole("searchbox", { name: "Search trucks" });
    expect(search).toHaveAttribute("placeholder", "Search plate, unit or driver");
    fireEvent.change(search, { target: { value: "110" } });
    expect(units()).toEqual(["1103"]);
    fireEvent.change(search, { target: { value: "  ANA " } });
    // A match in No signal opens it while searching.
    expect(units()).toEqual(["1077"]);
    expect(groupOf("offline")!.open).toBe(true);
    expect(screen.getByRole("heading", { name: "All trucks (5)" })).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.queryAllByRole("link")).toEqual([]);
    expect(screen.getByText("No trucks match")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "" } });
    expect(groupOf("offline")!.open).toBe(false);
  });

  it("moves with the arrow keys across groups over the visible rows only", () => {
    render(<TruckList title="All trucks" trucks={MIXED} hrefFor={HREFS} selectedId={null} />);
    const link = (u: string) => Array.from(document.querySelectorAll<HTMLAnchorElement>("a[data-free-truck]")).find((a) => a.querySelector(".num")?.textContent === u)!;
    link("1103").focus();
    fireEvent.keyDown(link("1103"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(link("1060"));
    // No signal is collapsed: End stops at the last open row.
    fireEvent.keyDown(link("1060"), { key: "End" });
    expect(document.activeElement).toBe(link("1060"));
    fireEvent.keyDown(link("1060"), { key: "Home" });
    expect(document.activeElement).toBe(link("1041"));
  });
});

describe("the list helpers", () => {
  it("filterTrucks: unit or driver, case-insensitive; empty query keeps all; no match is empty", () => {
    expect(filterTrucks(MIXED, "").map((t) => t.unit)).toEqual(["1041", "1052", "1060", "1077", "1103"]);
    expect(filterTrucks(MIXED, "104").map((t) => t.unit)).toEqual(["1041"]);
    expect(filterTrucks(MIXED, "moss").map((t) => t.unit)).toEqual(["1103"]);
    expect(filterTrucks(MIXED, "nobody")).toEqual([]);
  });

  it("filterTrucks: the name of the zone a truck stands in (the one its row shows), case-insensitive", () => {
    // 1052 has no fix: its row says "No position yet", so a zone given for it is not matched.
    const zoneOf = { T3: { name: "Yard #1", kind: "yard" as const }, T5: { name: "Low bridge", kind: "restricted" as const }, T2: { name: "Yard #1", kind: "yard" as const } };
    expect(filterTrucks(MIXED, "yard #1", zoneOf).map((t) => t.unit)).toEqual(["1060"]);
    expect(filterTrucks(MIXED, "  LOW BRIDGE ", zoneOf).map((t) => t.unit)).toEqual(["1103"]);
    expect(filterTrucks(MIXED, "yard", zoneOf).map((t) => t.unit)).toEqual(["1060"]);
    // The plate, unit and driver still match beside the zone.
    expect(filterTrucks(MIXED, "104", zoneOf).map((t) => t.unit)).toEqual(["1041"]);
    // Without zones (no Places view) the zone names are not searched.
    expect(filterTrucks(MIXED, "yard #1")).toEqual([]);
  });

  it("groupTrucks: Moving, Stopped, No signal; empty groups left out; input order kept", () => {
    expect(groupTrucks(MIXED).map((g) => [g.label, g.trucks.map((t) => t.unit)])).toEqual([
      ["Moving", ["1041", "1103"]],
      ["Stopped", ["1060"]],
      ["No signal", ["1052", "1077"]],
    ]);
    expect(groupTrucks([TRUCKS[0]]).map((g) => g.state)).toEqual(["moving"]);
  });
});

const free: MapMarker = { truckId: "T1", unit: "1041", plate: null, lat: 41, lng: -88, headingDeg: 0, speedMph: 0, tone: "idle", layer: "free", loadId: null, label: "1041 · 0 mph", stale: false, state: "stopped", hover: "1041 · Marcus Hill · Joliet, IL · 2 min ago" };
const onLoad: MapMarker = { ...free, truckId: "T2", unit: "1052", tone: "ok", layer: "loads", loadId: "L2" };

describe("a free truck's marker", () => {
  it("is a truck marker in the neutral tone carrying its unit number, not a faint dot; it can be chosen", () => {
    expect(markerText(free)).toBe("1041");
    expect(markerText(onLoad)).toBe("");
    const cls = markerClass(free, false).split(" ");
    expect(cls).toEqual(expect.arrayContaining(["bg-raised", "text-text", "border-d-idle"]));
    expect(cls).not.toContain("bg-d-idle");
    expect(markerAttributes(free, false)["aria-disabled"]).toBeUndefined();
    expect(markerHref(free, {}, { T1: "/live?truck=T1" })).toBe("/live?truck=T1");
    expect(markerHref(onLoad, { L2: "/live?id=L2" }, { T2: "/x" })).toBe("/live?id=L2");
  });

  it("is selected by its truck; a load's marker by its load", () => {
    expect(isMarkerSelected(free, null, "T1")).toBe(true);
    expect(isMarkerSelected(free, null, "T9")).toBe(false);
    expect(isMarkerSelected(onLoad, "L2", "T2")).toBe(true);
    expect(isMarkerSelected(onLoad, null, "T2")).toBe(false);
    expect(markerClass(free, true)).toContain("ring-4");
  });

  it("the chosen marker is ringed in the selection colour, raised and never dimmed (QA ops)", () => {
    for (const m of [free, { ...free, state: "offline" as const, stale: true }, onLoad]) {
      const cls = markerClass(m, true).split(" ");
      expect(cls).toEqual(expect.arrayContaining(["ring-4", "ring-selbar", "z-20"]));
      expect(cls).not.toContain("opacity-60");
      expect(cls).not.toContain("z-[1]");
      // Every other marker gets the smallest lift: above the zone labels (z-index auto), below MapLibre's control corners (2) and the page's z-10 overlays.
      const other = markerClass(m, false).split(" ");
      expect(other).not.toContain("z-20");
      expect(other).toContain("z-[1]");
      expect(other.filter((c) => c.startsWith("z-"))).toEqual(["z-[1]"]);
    }
  });
});

describe("a truck with a plate", () => {
  it("is named by its plate on the marker; data-unit stays the unit number", () => {
    const plated: MapMarker = { ...free, plate: "P1041TM", label: "P1041TM · unit 1041 · 0 mph" };
    expect(markerText(plated)).toBe("P1041TM");
    expect(markerAttributes(plated, false)).toMatchObject({ "data-unit": "1041", "aria-label": "Truck P1041TM · unit 1041 · 0 mph · free" });
    expect(markerText({ ...plated, layer: "loads", loadId: "L1" })).toBe("");
  });

  it("is found by its plate too", () => {
    const list = [{ ...MIXED[0], plate: "IL 77K" }, ...MIXED.slice(1)];
    expect(filterTrucks(list, "77k").map((t) => t.unit)).toEqual([MIXED[0].unit]);
    expect(filterTrucks(list, MIXED[0].unit).map((t) => t.unit)).toEqual([MIXED[0].unit]);
  });

  it("lists the plate first and the unit number after it, muted; a truck without one shows its unit", () => {
    const trucks = [item({ truckId: "T1", unit: "1041", plate: "P1041TM", state: "moving" }), item({ truckId: "T2", unit: "1052", state: "moving" })];
    render(<TruckList title="All trucks" trucks={trucks} hrefFor={{}} selectedId={null} />);
    const rows = screen.getAllByRole("link");
    expect(rows[0].textContent).toContain("P1041TM 1041");
    expect(rows[0].querySelector(".text-muted")?.textContent).toBe(" 1041");
    expect(rows[1].textContent?.startsWith("1052")).toBe(true);
  });
});

describe("a marker drawn on the All trucks layer only (neither on a load nor free)", () => {
  const other: MapMarker = { ...free, truckId: "T3", unit: "1060", layer: "all" };
  it("looks like a free truck's marker, in the idle tone with its unit number, and can be chosen by its truck", () => {
    expect(markerText(other)).toBe("1060");
    expect(markerClass(other, false)).toBe(markerClass(free, false));
    expect(markerAttributes(other, false)).toMatchObject({ "data-tone": "idle", "data-layer": "all", "aria-label": "Truck 1041 · 0 mph" });
    expect(markerAttributes(other, false)["aria-disabled"]).toBeUndefined();
    expect(markerHref(other, {}, { T3: "/live?layer=all&truck=T3" })).toBe("/live?layer=all&truck=T3");
    expect(isMarkerSelected(other, null, "T3")).toBe(true);
  });
});

describe("a truck marker's state, hover and clustering", () => {
  it("is a compact pill toned by state: moving in the on-time tone, stopped idle, offline muted and dimmed", () => {
    expect(markerText({ ...free, state: "moving" })).toBe("1041");
    expect(markerClass({ ...free, state: "moving" }, false).split(" ")).toEqual(expect.arrayContaining(["border-d-ok", "text-[10.5px]", "px-1"]));
    expect(markerClass(free, false).split(" ")).not.toContain("opacity-60");
    const off = markerClass({ ...free, state: "offline", stale: true }, false).split(" ");
    expect(off).toEqual(expect.arrayContaining(["border-line", "text-muted", "opacity-60"]));
    // A load's dot keeps its risk tone, whatever the truck's state.
    expect(markerClass({ ...onLoad, state: "offline" }, false)).toBe(markerClass(onLoad, false));
  });

  it("says unit, driver, place and the fix's age on hover; a load's dot keeps its label", () => {
    expect(markerAttributes(free, false)).toMatchObject({ title: "1041 · Marcus Hill · Joliet, IL · 2 min ago", "data-state": "stopped" });
    expect(markerAttributes(onLoad, false).title).toBe("1041 · 0 mph");
    expect(markerAttributes(onLoad, false)["data-state"]).toBeUndefined();
  });

  it("folds only truck markers on the truck layers, never a load's marker or the chosen truck", () => {
    expect(isClusterable(free, "all", false)).toBe(true);
    expect(isClusterable(free, "free", false)).toBe(true);
    expect(isClusterable(free, "all", true)).toBe(false);
    expect(isClusterable(free, "loads", false)).toBe(false);
    expect(isClusterable(onLoad, "all", false)).toBe(false);
  });

  it("draws a cluster as a round button with the count that zooms in on click", () => {
    const zoom = vi.fn();
    const el = clusterElement(12, zoom);
    expect(el).toHaveTextContent("12");
    expect(el).toHaveAttribute("aria-label", "12 trucks: zoom in");
    expect(el.className).toContain("rounded-full");
    // Above the zone labels like the markers, below the map's controls.
    expect(el.className.split(" ").filter((c) => c.startsWith("z-"))).toEqual(["z-[1]"]);
    el.click();
    expect(zoom).toHaveBeenCalledTimes(1);
  });
});

describe("TruckList Google Maps link", () => {
  const withFix = [{ ...TRUCKS[0], lat: 41.5234567, lng: -88.0812347 }, TRUCKS[1]];
  const hrefs = { T1: "/live?truck=T1", T2: "/live?truck=T2" };

  it("shows an external link under the selected truck with coordinates, outside the row link", () => {
    render(<TruckList trucks={withFix} hrefFor={hrefs} selectedId="T1" />);
    const a = screen.getByRole("link", { name: "Open in Google Maps" });
    expect(a).toHaveAttribute("href", "https://www.google.com/maps/search/?api=1&query=41.523457,-88.081235");
    expect(a).toHaveAttribute("target", "_blank");
    expect(a).toHaveAttribute("rel", "noopener noreferrer");
    expect(a.closest("a[data-free-truck]")).toBeNull();
    expect(a).not.toHaveAttribute("data-free-truck");
  });
  it("is absent for an unselected truck and for a selected truck without coordinates", () => {
    const { rerender } = render(<TruckList trucks={withFix} hrefFor={hrefs} selectedId={null} />);
    expect(screen.queryByText("Open in Google Maps")).toBeNull();
    rerender(<TruckList trucks={withFix} hrefFor={hrefs} selectedId="T2" />);
    expect(screen.queryByText("Open in Google Maps")).toBeNull();
  });
});

describe("TruckList: a truck in a zone", () => {
  const trucks = [item({ truckId: "T1", unit: "1041", location: "Joliet, IL", place: "Joliet, IL", locatedAt: "2026-11-16T14:55:00Z", ago: "5 min ago", state: "moving" }), item({ truckId: "T2", unit: "1052", location: "Gary, IN", place: "Gary, IN", locatedAt: "2026-11-16T14:58:00Z", ago: "2 min ago", state: "moving" })];
  const hrefs = { T1: "/a", T2: "/b" };

  it("shows the zone line and the age in place of the place; the title stays the full location", () => {
    render(<TruckList trucks={trucks} hrefFor={hrefs} selectedId={null} zoneOf={{ T1: { name: "Yard #1", kind: "yard" } }} />);
    const [a, b] = screen.getAllByRole("link");
    expect(a).toHaveTextContent("In Yard #1 · 5 min ago");
    expect(a).not.toHaveTextContent("Joliet, IL");
    expect(a).toHaveAttribute("title", "Joliet, IL");
    expect(b).toHaveTextContent("Gary, IN · 2 min ago");
  });

  it("a restricted zone is in the bad tone", () => {
    render(<TruckList trucks={trucks} hrefFor={hrefs} selectedId={null} zoneOf={{ T1: { name: "Low bridge", kind: "restricted" } }} />);
    const [a, b] = screen.getAllByRole("link");
    expect(a).toHaveTextContent("In restricted zone: Low bridge · 5 min ago");
    expect(screen.getByText("In restricted zone: Low bridge")).toHaveClass("text-bad");
    expect(b.querySelector(".text-bad")).toBeNull();
  });

  it("the search finds the trucks in a zone by its name", () => {
    render(<TruckList trucks={trucks} hrefFor={hrefs} selectedId={null} zoneOf={{ T1: { name: "Yard #1", kind: "yard" } }} />);
    const search = screen.getByRole("searchbox", { name: "Search trucks" });
    const shown = () => screen.queryAllByRole("link").map((a) => a.querySelector(".num")?.textContent);
    fireEvent.change(search, { target: { value: "YARD #1" } });
    expect(shown()).toEqual(["1041"]);
    fireEvent.change(search, { target: { value: "" } });
    expect(shown()).toEqual(["1041", "1052"]);
  });

  it("without an age, just the zone line", () => {
    render(<TruckList trucks={[{ ...trucks[0], ago: null }]} hrefFor={hrefs} selectedId={null} zoneOf={{ T1: { name: "Yard #1", kind: "yard" } }} />);
    expect(screen.getByRole("link").lastElementChild).toHaveTextContent(/^In Yard #1$/);
  });
});
