// Fix wave C-4: the Free trucks layer lists the free trucks in the side panel.
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import type { MapMarker } from "@/lib/dispatch/live-model";
import { FreeTruckList } from "./free-truck-list";
import { isMarkerSelected, markerAttributes, markerClass, markerHref, markerText } from "./marker";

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

const TRUCKS = [
  { truckId: "T1", unit: "1041", driverName: "Marcus Hill", location: "Joliet, IL", locatedAt: "2026-11-16T14:58:00Z" },
  { truckId: "T2", unit: "1052", driverName: null, location: null, locatedAt: null },
];

describe("FreeTruckList", () => {
  it("heads 'Free trucks (N)' and names each truck: unit, driver, location and as of when; each links to its truck", () => {
    render(<FreeTruckList trucks={TRUCKS} hrefFor={{ T1: "/live?layer=free&truck=T1", T2: "/live?layer=free&truck=T2" }} selectedId="T1" tz="America/Chicago" />);
    expect(screen.getByRole("heading", { name: "Free trucks (2)" })).toBeInTheDocument();
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/live?layer=free&truck=T1", "/live?layer=free&truck=T2"]);
    expect(links[0]).toHaveTextContent("1041 · Marcus Hill");
    expect(links[0]).toHaveTextContent("Joliet, IL · as of Mon 11/16 08:58");
    expect(links[0]).toHaveAttribute("aria-current", "true");
    expect(links[1]).toHaveTextContent("1052No position yet");
    expect(links[1]).not.toHaveAttribute("aria-current");
  });

  it("says so when there are none", () => {
    render(<FreeTruckList trucks={[]} hrefFor={{}} selectedId={null} tz="America/Chicago" />);
    expect(screen.getByRole("heading", { name: "Free trucks (0)" })).toBeInTheDocument();
    expect(screen.getByText("No free trucks right now.")).toBeInTheDocument();
  });
});

const free: MapMarker = { truckId: "T1", unit: "1041", lat: 41, lng: -88, headingDeg: 0, speedMph: 0, tone: "idle", layer: "free", loadId: null, label: "1041 · 0 mph", stale: false };
const onLoad: MapMarker = { ...free, truckId: "T2", unit: "1052", tone: "ok", layer: "loads", loadId: "L2" };

describe("a free truck's marker", () => {
  it("is a truck marker in the neutral tone carrying its unit number, not a faint dot; it can be chosen", () => {
    expect(markerText(free)).toBe("1041");
    expect(markerText(onLoad)).toBe("");
    const cls = markerClass(free, false).split(" ");
    expect(cls).toEqual(expect.arrayContaining(["bg-raised", "text-text", "border-text2"]));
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
});
