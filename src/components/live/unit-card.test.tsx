// The live map's unit card (spec 2026-11-29, phase A): what it shows of a
// truck, its driver, trailer and load, and what the reader's modules leave out.
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { StopEstimate } from "@/lib/dispatch/eta";
import type { TruckListItem } from "@/lib/dispatch/live-model";
import type { UnitCardExtras } from "@/lib/dispatch/unit-card-queries";
import type { LiveTruckRow, LoadListRow, LoadStopView } from "@/types/database";
import { FIND_LOAD_HREF, UnitCard, type UnitCardCan } from "./unit-card";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }), usePathname: () => "/live", useSearchParams: () => new URLSearchParams("layer=all&truck=T1") }));
const requestPhoto = vi.fn();
const refreshPhoto = vi.fn();
vi.mock("@/lib/actions/truck-photo", () => ({
  requestTruckPhotoAction: (...a: unknown[]) => requestPhoto(...a),
  refreshTruckPhotoAction: (...a: unknown[]) => refreshPhoto(...a),
}));

beforeAll(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});
beforeEach(() => {
  refresh.mockClear();
  requestPhoto.mockReset();
  refreshPhoto.mockReset();
});

const NOW = new Date("2026-11-16T20:00:00Z"); // Mon 14:00 in Chicago
const TZ = "America/Chicago";

const truck: LiveTruckRow = {
  truck_id: "T1",
  organization_id: "room",
  unit_number: "1041",
  plate_number: "P1041TM",
  truck_status: "active",
  driver_id: "D1",
  driver_name: "Marcus Hill",
  active_load_id: "L1",
  is_free: false,
  lat: 41.52,
  lng: -88.08,
  heading_deg: 315,
  speed_mph: 54,
  located_at: "2026-11-16T19:55:00Z",
  location_label: "I-80 W, Joliet, IL",
  duty_status: "driving",
  drive_remaining_min: 125,
  shift_remaining_min: 300,
  cycle_remaining_min: 2460,
  hos_captured_at: "2026-11-16T19:50:00Z",
  co_driver_id: null,
  co_driver_name: null,
};

const item: TruckListItem = {
  truckId: "T1",
  unit: "1041",
  plate: "P1041TM",
  driverName: "Marcus Hill",
  location: "I-80 W, Joliet, IL",
  locatedAt: "2026-11-16T19:55:00Z",
  state: "moving",
  place: "Joliet, IL",
  ago: "5 min ago",
  lat: 41.52,
  lng: -88.08,
};

const extras: UnitCardExtras = {
  truck: { id: "T1", make: "Freightliner", model: "Cascadia", year: 2022, plate_state: "IL" },
  driver: { id: "D1", first_name: "Marcus", last_name: "Hill", phone: "(312) 555-0101" },
  trailer: { id: "R1", unit_number: "53012", plate_number: "TR53012", plate_state: "IL", equipment_type: "custom", equipment_type_option: { label: "Curtain side" } },
  vitals: null,
  still: null,
  trailerFix: null,
  nearbyTrailers: [],
  samsara: null,
  canRequestPhoto: false,
  photoRequest: null,
};

const load = (id: string, o: Partial<LoadListRow> = {}) =>
  ({
    id,
    load_number: `2611-00${id.slice(1)}`,
    status: "en_route_to_receiver",
    customer_name: "TQL",
    truck_id: "T1",
    first_pickup_city: "Groveport",
    first_pickup_state: "OH",
    first_pickup_place_name: "DC",
    last_delivery_city: "Portland",
    last_delivery_state: "OR",
    last_delivery_place_name: "Store",
    ...o,
  }) as LoadListRow;

const stops: LoadStopView[] = [
  { id: "S1", load_id: "L1", sequence: 1, stop_type: "pickup", appointment_start: "2026-11-15T14:00:00Z", appointment_end: null, departed_at: "2026-11-15T16:00:00Z", place_city: "Groveport", place_state: "OH", place_name: "DC", place_timezone: "America/New_York" },
  { id: "S2", load_id: "L1", sequence: 2, stop_type: "delivery", appointment_start: "2026-11-17T16:00:00Z", appointment_end: null, departed_at: null, place_city: "Portland", place_state: "OR", place_name: "Store", place_timezone: "America/Los_Angeles" },
] as LoadStopView[];

const estimate: StopEstimate = {
  state: "estimated",
  risk: "on_time",
  milesLeft: 912,
  drivingMin: 900,
  breaks: 1,
  eta: "2026-11-17T12:00:00Z",
  windowEnd: "2026-11-17T16:00:00Z",
  bufferMin: 240,
  clockKnown: true,
  positionAgeMin: 5,
};

const ALL: UnitCardCan = { trucks: true, drivers: true, trailers: true, placesEdit: true, maintenanceEdit: true, dispatchEdit: true };

function show(o: Partial<Parameters<typeof UnitCard>[0]> = {}) {
  return render(card(o));
}

function card(o: Partial<Parameters<typeof UnitCard>[0]> = {}) {
  return (
    <UnitCard
      truck={truck}
      item={item}
      extras={extras}
      loads={{ current: load("L1"), next: null }}
      stopsByLoad={{ L1: stops }}
      estimates={{ L1: estimate }}
      loadHrefFor={(id) => `/live?layer=all&truck=T1&id=${id}`}
      can={ALL}
      roomTz={TZ}
      displayTz={TZ}
      now={NOW}
      closeHref="/live?layer=all"
      {...o}
    />
  );
}

const section = (name: string) => screen.getByRole("heading", { level: 3, name }).parentElement!;

describe("UnitCard", () => {
  describe("the road camera still", () => {
    const still = (o: Partial<NonNullable<UnitCardExtras["still"]>> = {}) => ({ kind: "trip_end" as const, taken_at: "2026-11-16T17:55:00Z", url_expires_at: "2026-11-16T23:00:00Z", ...o });
    const camera = () => section("Camera");
    const headings = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);

    it("shows the thumbnail and the caption in its own Camera section, for each kind with its age", () => {
      const { unmount } = show({ extras: { ...extras, still: still() } });
      expect(within(camera()).getByText("Road camera · trip end · 2 h ago")).toBeInTheDocument();
      unmount();
      show({ extras: { ...extras, still: still({ kind: "trip_start" }) } });
      expect(within(camera()).getByText("Road camera · trip start · 2 h ago")).toBeInTheDocument();
    });

    it("the Camera section is the last one, after Load (the driver and the trailer come first on a phone); Where holds no picture", () => {
      show({ extras: { ...extras, still: still() } });
      expect(headings()).toEqual(["Where", "Driver", "Trailer", "Load", "Camera"]);
      expect(within(section("Where")).queryByRole("img")).toBeNull();
      expect(within(section("Where")).queryByText(/^Road camera/)).toBeNull();
    });

    it("the image fills the card width (16:9, at most 420 wide), has the alt text and an address carrying the picture's time; it opens the full picture in a dialog (Esc closes)", () => {
      show({ extras: { ...extras, still: still() } });
      const img = within(camera()).getByRole("img", { name: "Road camera still" });
      // width and height only give the 16:9 shape; the size on screen comes from the classes (jsdom has no layout).
      expect(img).toHaveAttribute("width", "160");
      expect(img).toHaveAttribute("height", "90");
      expect(img.className.split(/\s+/)).toEqual(expect.arrayContaining(["w-full", "h-auto", "aspect-video"]));
      const frame = within(camera()).getByRole("button", { name: "Show the road camera still full size" });
      expect(frame.className.split(/\s+/)).toEqual(expect.arrayContaining(["w-full", "max-w-[420px]"]));
      expect(img).toHaveAttribute("loading", "eager");
      const href = "/live/still/T1?t=2026-11-16T17%3A55%3A00Z";
      // The route itself, never the image optimizer's /_next/image (unoptimized); next/image may make the address absolute.
      const src = new URL(img.getAttribute("src")!, document.baseURI);
      expect(src.pathname).toBe("/live/still/T1");
      expect(src.searchParams.get("t")).toBe("2026-11-16T17:55:00Z");
      fireEvent.click(within(camera()).getByRole("button", { name: "Show the road camera still full size" }));
      const dialog = screen.getByRole("dialog", { name: "Road camera" });
      const full = within(dialog).getByRole("img", { name: "Road camera still, full size" });
      expect(new URL(full.getAttribute("src")!, document.baseURI).pathname).toBe("/live/still/T1");
      expect(within(dialog).getByText("Road camera · trip end · 2 h ago")).toBeInTheDocument();
      const tab = within(dialog).getByRole("link", { name: "Open in a new tab" });
      expect(tab).toHaveAttribute("target", "_blank");
      expect(tab).toHaveAttribute("rel", "noopener noreferrer");
      expect(decodeURIComponent(tab.getAttribute("href")!)).toBe(decodeURIComponent(href));
      fireEvent(dialog, new Event("cancel", { cancelable: true }));
      expect(dialog).not.toHaveAttribute("open");
    });

    it("shows nothing, not even the Camera heading, without a still or once its link has expired", () => {
      const a = show({ extras: { ...extras, still: null } });
      expect(screen.queryByRole("heading", { level: 3, name: "Camera" })).toBeNull();
      expect(screen.queryByRole("img", { name: "Road camera still" })).toBeNull();
      a.unmount();
      show({ extras: { ...extras, still: still({ url_expires_at: "2026-11-16T19:59:00Z" }) } });
      expect(screen.queryByRole("heading", { level: 3, name: "Camera" })).toBeNull();
      expect(screen.queryByRole("img", { name: "Road camera still" })).toBeNull();
      expect(screen.queryByText(/^Road camera/)).toBeNull();
    });

    it("a picture the route refuses hides the whole section (no broken image); a newer still is tried again", () => {
      const { rerender } = show({ extras: { ...extras, still: still() } });
      fireEvent.error(within(camera()).getByRole("img", { name: "Road camera still" }));
      expect(screen.queryByRole("heading", { level: 3, name: "Camera" })).toBeNull();
      expect(screen.queryByRole("img", { name: "Road camera still" })).toBeNull();
      expect(screen.queryByText(/^Road camera/)).toBeNull();
      expect(headings()).toEqual(["Where", "Driver", "Trailer", "Load"]);
      rerender(
        <UnitCard
          truck={truck}
          item={item}
          extras={{ ...extras, still: still({ taken_at: "2026-11-16T19:15:00Z" }) }}
          loads={{ current: load("L1"), next: null }}
          stopsByLoad={{ L1: stops }}
          estimates={{ L1: estimate }}
          loadHrefFor={(id) => `/live?layer=all&truck=T1&id=${id}`}
          can={ALL}
          roomTz={TZ}
          displayTz={TZ}
          now={NOW}
          closeHref="/live?layer=all"
        />,
      );
      expect(within(camera()).getByText("Road camera · trip end · 45 min ago")).toBeInTheDocument();
    });
  });

  describe("Samsara links and Request new photo (point 16)", () => {
    const SAM = { webUrl: "https://cloud.samsara.com", videoLibraryUrl: "https://cloud.samsara.com/o/1/fleet/video_library" };
    const at = (minAgo: number) => new Date(NOW.getTime() - minAgo * 60000).toISOString();

    it("Open Samsara opens the web app in a new tab; Request video only with a saved link", () => {
      const a = show({ extras: { ...extras, samsara: SAM } });
      const open = screen.getByRole("link", { name: "Open Samsara" });
      expect(open).toHaveAttribute("href", "https://cloud.samsara.com");
      expect(open).toHaveAttribute("target", "_blank");
      expect(open).toHaveAttribute("rel", "noopener noreferrer");
      const video = screen.getByRole("link", { name: "Request video" });
      expect(video).toHaveAttribute("href", SAM.videoLibraryUrl);
      expect(video).toHaveAttribute("target", "_blank");
      expect(video).toHaveAttribute("rel", "noopener noreferrer");
      a.unmount();
      show({ extras: { ...extras, samsara: { ...SAM, videoLibraryUrl: null } } });
      expect(screen.getByRole("link", { name: "Open Samsara" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Request video" })).toBeNull();
    });

    it("neither link for the simulator (no Samsara)", () => {
      show({ extras: { ...extras, samsara: null, canRequestPhoto: true } });
      expect(screen.queryByRole("link", { name: "Open Samsara" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Request video" })).toBeNull();
      expect(screen.getByRole("button", { name: "Request new photo" })).toBeEnabled();
    });

    it("Request new photo needs dispatch edit and a truck that can take one", () => {
      const a = show({ can: { ...ALL, dispatchEdit: false }, extras: { ...extras, canRequestPhoto: true } });
      expect(screen.queryByRole("button", { name: "Request new photo" })).toBeNull();
      a.unmount();
      show({ extras: { ...extras, canRequestPhoto: false } });
      expect(screen.queryByRole("button", { name: "Request new photo" })).toBeNull();
    });

    it("asks for a photo, then shows it as requested with the button disabled", async () => {
      requestPhoto.mockResolvedValue({ ok: true });
      refreshPhoto.mockResolvedValue({ state: "pending" });
      show({ extras: { ...extras, canRequestPhoto: true } });
      fireEvent.click(screen.getByRole("button", { name: "Request new photo" }));
      expect(await screen.findByText(/^Photo requested/)).toBeInTheDocument();
      expect(requestPhoto).toHaveBeenCalledWith("", "T1");
      expect(screen.getByRole("button", { name: "Request new photo" })).toBeDisabled();
      expect(refresh).toHaveBeenCalled();
    });

    it("once the photo is in, the card no longer says requested and the button is offered again", async () => {
      requestPhoto.mockResolvedValue({ ok: true });
      refreshPhoto.mockResolvedValue({ state: "pending" });
      const withRequest = (photoRequest: { requestedAt: string } | null) => ({ extras: { ...extras, canRequestPhoto: true, photoRequest } });
      const a = show(withRequest(null));
      fireEvent.click(screen.getByRole("button", { name: "Request new photo" }));
      expect(await screen.findByText(/^Photo requested/)).toBeInTheDocument();
      // The refresh brings the open request, then (fulfilled) no open request at all.
      a.rerender(card(withRequest({ requestedAt: at(0) })));
      expect(screen.getByText(/^Photo requested/)).toBeInTheDocument();
      a.rerender(card(withRequest(null)));
      expect(screen.queryByText(/^Photo requested/)).toBeNull();
      expect(screen.getByRole("button", { name: "Request new photo" })).toBeEnabled();
    });

    it("a refused request shows its message", async () => {
      requestPhoto.mockResolvedValue({ ok: false, error: "photo_no_permission" });
      show({ extras: { ...extras, canRequestPhoto: true } });
      fireEvent.click(screen.getByRole("button", { name: "Request new photo" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Your Samsara token can't request photos. Add the Write Media Retrieval permission in Samsara.");
      await waitFor(() => expect(screen.getByRole("button", { name: "Request new photo" })).toBeEnabled());
    });

    it("an open request shows its age and disables the button; after 30 minutes it says the truck may be offline", () => {
      refreshPhoto.mockResolvedValue({ state: "pending" });
      const a = show({ extras: { ...extras, canRequestPhoto: true, photoRequest: { requestedAt: at(2) } } });
      expect(screen.getByText("Photo requested · 2 min")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Request new photo" })).toBeDisabled();
      a.unmount();
      show({ extras: { ...extras, canRequestPhoto: true, photoRequest: { requestedAt: at(31) } } });
      expect(screen.getByText("No photo yet. The truck may be offline.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Request new photo" })).toBeEnabled();
    });

    it("a viewer sees the open request without the button", () => {
      show({ can: { ...ALL, dispatchEdit: false }, extras: { ...extras, canRequestPhoto: true, photoRequest: { requestedAt: at(2) } } });
      expect(screen.getByText("Photo requested · 2 min")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Request new photo" })).toBeNull();
    });

    describe("polling while the card is open", () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
        vi.setSystemTime(NOW);
      });
      afterEach(() => vi.useRealTimers());

      it("checks every 20 s, for at most 10 minutes", async () => {
        refreshPhoto.mockResolvedValue({ state: "pending" });
        show({ extras: { ...extras, canRequestPhoto: true, photoRequest: { requestedAt: at(1) } } });
        expect(refreshPhoto).not.toHaveBeenCalled();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(20_000);
        });
        expect(refreshPhoto).toHaveBeenCalledTimes(1);
        expect(refreshPhoto).toHaveBeenCalledWith("", "T1");
        await act(async () => {
          await vi.advanceTimersByTimeAsync(20 * 60_000);
        });
        expect(refreshPhoto).toHaveBeenCalledTimes(30);
      });

      it("stops and reloads the card once the photo is in", async () => {
        refreshPhoto.mockResolvedValue({ state: "fulfilled" });
        show({ extras: { ...extras, canRequestPhoto: true, photoRequest: { requestedAt: at(1) } } });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(60_000);
        });
        expect(refreshPhoto).toHaveBeenCalledTimes(1);
        expect(refresh).toHaveBeenCalledTimes(1);
      });

      it("a request made here and fulfilled before the card's reload stops saying requested", async () => {
        requestPhoto.mockResolvedValue({ ok: true });
        refreshPhoto.mockResolvedValue({ state: "fulfilled" });
        show({ extras: { ...extras, canRequestPhoto: true, photoRequest: null } });
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: "Request new photo" }));
        });
        expect(screen.getByText(/^Photo requested/)).toBeInTheDocument();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(20_000);
        });
        expect(screen.queryByText(/^Photo requested/)).toBeNull();
        expect(screen.getByRole("button", { name: "Request new photo" })).toBeEnabled();
      });

      it("a viewer's card does not poll", async () => {
        show({ can: { ...ALL, dispatchEdit: false }, extras: { ...extras, canRequestPhoto: true, photoRequest: { requestedAt: at(1) } } });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(60_000);
        });
        expect(refreshPhoto).not.toHaveBeenCalled();
      });
    });
  });

  it("the zone line under the motion line: a yard in normal text, a restricted zone in the danger class, nothing without a zone", () => {
    const z = { id: "Z1", name: "Yard #1", kind: "yard" as const, lat: 41.52, lng: -88.08, radiusM: 300 };
    const { container, unmount } = show({ zone: z });
    const el = container.querySelector("[data-unit-zone]")!;
    expect(el).toHaveTextContent("In Yard #1");
    expect(el).not.toHaveClass("text-bad");
    unmount();
    const r = show({ zone: { ...z, name: "Low bridge", kind: "restricted" } });
    const bad = r.container.querySelector("[data-unit-zone]")!;
    expect(bad).toHaveTextContent("In restricted zone: Low bridge");
    expect(bad).toHaveClass("text-bad");
    r.unmount();
    expect(show({ zone: null }).container.querySelector("[data-unit-zone]")).toBeNull();
  });

  it("a truck with no signal shows the zone of its last fix muted, as the engine line, with the same words", () => {
    const z = { id: "Z1", name: "Low bridge", kind: "restricted" as const, lat: 41.52, lng: -88.08, radiusM: 300 };
    const offline = { ...item, state: "offline" as const, ago: "3 h ago" };
    const { container, unmount } = show({ item: offline, zone: z });
    const el = container.querySelector("[data-unit-zone]")!;
    expect(el).toHaveTextContent("In restricted zone: Low bridge");
    expect(el).toHaveClass("text-muted");
    expect(el).not.toHaveClass("text-bad");
    unmount();
    const yard = show({ item: offline, zone: { ...z, name: "Yard #1", kind: "yard" } }).container.querySelector("[data-unit-zone]")!;
    expect(yard).toHaveTextContent("In Yard #1");
    expect(yard).toHaveClass("text-muted");
    expect(yard).not.toHaveClass("text-text2");
  });

  it("the header: plate, unit, status, year, make and model; Close clears the truck", () => {
    show();
    const h = screen.getByRole("heading", { level: 2 });
    expect(h).toHaveTextContent("P1041TM · unit 1041");
    expect(h).toHaveTextContent("Active");
    expect(screen.getByText("2022 Freightliner Cascadia")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Close" })).toHaveAttribute("href", "/live?layer=all");
  });

  it("where: the location, moving with speed and heading, the fix's age, Google Maps and the coordinates", () => {
    show();
    const w = section("Where");
    expect(within(w).getByText("I-80 W, Joliet, IL")).toBeInTheDocument();
    expect(within(w).getByText("Moving · 54 mph · heading NW")).toBeInTheDocument();
    expect(within(w).getByText("Position 5 min ago")).toBeInTheDocument();
    expect(within(w).getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute("href", "https://www.google.com/maps/search/?api=1&query=41.52,-88.08");
    expect(within(w).getByText("41.52, -88.08")).toBeInTheDocument();
  });

  describe("vitals line", () => {
    const at = (min: number) => new Date(NOW.getTime() - min * 60000).toISOString();
    const vit = (o: Partial<NonNullable<UnitCardExtras["vitals"]>>) => ({ fuel_percent: 62, fuel_at: at(5), engine_state: "idle" as const, engine_at: at(10), ...o });
    const line = (container: HTMLElement) => container.querySelector("[data-unit-vitals]") as HTMLElement | null;

    it("fuel and engine on one line, each with its exact time in a title", () => {
      const { container } = show({ extras: { ...extras, vitals: vit({}) } });
      const l = line(container)!;
      expect(l).toHaveTextContent("Fuel 62%·Idling");
      expect(l.querySelectorAll("[title]")).toHaveLength(2);
      expect(within(l).getByText("Fuel 62%")).not.toHaveClass("text-warn");
      expect(l.textContent).not.toContain("ago");
    });

    it("low fuel is flagged in the warning colour", () => {
      const { container } = show({ extras: { ...extras, vitals: vit({ fuel_percent: 12, engine_state: "off" }) } });
      expect(within(line(container)!).getByText("Low fuel 12%")).toHaveClass("text-warn");
      expect(line(container)).toHaveTextContent("Engine off");
    });

    it("a stale reading shows its age", () => {
      const { container } = show({ extras: { ...extras, vitals: vit({ fuel_at: at(180), engine_at: at(61) }) } });
      expect(line(container)).toHaveTextContent("Fuel 62% · 3 h ago");
      expect(line(container)).toHaveTextContent(/Idling$/);
      expect(line(container)!.textContent).not.toContain("1 h ago");
      const engine = line(container)!.querySelectorAll("[title]")[1] as HTMLElement;
      expect(engine.getAttribute("title")).toMatch(/^Reported /);
    });

    it("a truck with no signal shows the engine as last reported, muted and without its dot, never as current", () => {
      for (const [state, text] of [["on", "Last reported: engine on"], ["idle", "Last reported: idling"], ["off", "Last reported: engine off"]] as const) {
        const { container, unmount } = show({ item: { ...item, state: "offline", ago: "3 h ago" }, extras: { ...extras, vitals: vit({ engine_state: state }) } });
        const engine = within(line(container)!).getByText(text);
        expect(engine).toHaveClass("text-muted");
        expect(engine.getAttribute("title")).toMatch(/^Reported /);
        expect(engine.querySelector("[aria-hidden]")).toBeNull();
        expect(line(container)!.textContent).not.toMatch(/Engine on|Engine off|Idling/);
        unmount();
      }
      // With a signal the same reading is the current state, with its dot.
      const { container } = show({ extras: { ...extras, vitals: vit({ engine_state: "on" }) } });
      const engine = within(line(container)!).getByText("Engine on");
      expect(engine).not.toHaveClass("text-muted");
      expect(engine.querySelector("[aria-hidden]")).not.toBeNull();
    });

    it("one part alone shows alone", () => {
      const { container } = show({ extras: { ...extras, vitals: vit({ engine_state: null, engine_at: null }) } });
      expect(line(container)).toHaveTextContent(/^Fuel 62%$/);
    });

    it("nothing at all without vitals or without usable parts", () => {
      expect(line(show().container)).toBeNull();
      const { container } = show({ extras: { ...extras, vitals: vit({ fuel_percent: null, fuel_at: null, engine_state: null, engine_at: null }) } });
      expect(line(container)).toBeNull();
    });
  });

  it("Copy coordinates puts them on the clipboard and says so", async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Copy coordinates" }));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("41.52, -88.08");
  });

  it("a truck without a fix: no position, no signal, no map links and no Create place here", () => {
    show({ item: { ...item, lat: null, lng: null, locatedAt: null, location: null, state: "offline", ago: null } });
    const w = section("Where");
    expect(within(w).getByText("No position yet")).toBeInTheDocument();
    expect(within(w).getByText("No signal")).toBeInTheDocument();
    expect(within(w).queryByRole("link", { name: "Open in Google Maps" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy coordinates" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Create place here" })).toBeNull();
  });

  it("the driver: a link, a tel: phone and the hours with their time", () => {
    show();
    const d = section("Driver");
    expect(within(d).getByRole("link", { name: "Marcus Hill" })).toHaveAttribute("href", "/drivers?id=D1");
    expect(within(d).getByRole("link", { name: "(312) 555-0101" })).toHaveAttribute("href", "tel:3125550101");
    expect(within(d).getByText("2h 05m")).toBeInTheDocument();
    expect(within(d).getByText(/Driving · as of Mon 11\/16 1:50 PM/)).toBeInTheDocument();
  });

  it("the trailer: a link, the room's own type and the plate; No trailer hooked without one", () => {
    const { unmount } = show();
    const t = section("Trailer");
    expect(within(t).getByRole("link", { name: "53012" })).toHaveAttribute("href", "/trailers?id=R1");
    expect(within(t).getByText("Curtain side")).toBeInTheDocument();
    expect(within(t).getByText("TR53012 IL")).toBeInTheDocument();
    expect(within(t).queryByText("No trailer hooked")).toBeNull();
    unmount();
    show({ extras: { ...extras, trailer: null } });
    expect(within(section("Trailer")).getByText("No trailer hooked")).toBeInTheDocument();
  });

  describe("the trailer lines", () => {
    const here = { lat: 41.52, lng: -88.08, speed_mph: 54, heading_deg: 315, located_at: "2026-11-16T19:54:00Z", location_label: null };
    const lines = (container: HTMLElement) => [...container.querySelectorAll("[data-trailer-state]")].map((e) => [e.getAttribute("data-trailer-state"), e.textContent]);

    it("with the truck", () => {
      const { container } = show({ extras: { ...extras, trailerFix: here } });
      expect(lines(container)).toEqual([["with_truck", "With the truck"]]);
    });

    it("not with the truck: the miles, the place and the age", () => {
      const { container } = show({ extras: { ...extras, trailerFix: { ...here, lat: 43.2, speed_mph: 0, located_at: "2026-11-16T17:50:00Z", location_label: "Joliet, IL" } } });
      expect(lines(container)).toEqual([["away", expect.stringMatching(/^Not with the truck · \d+ mi away · Joliet, IL · 2 h ago$/)]]);
    });

    it("another trailer moving with the truck: a link to it, warn tone beside an assigned trailer", () => {
      const other = { trailer_id: "R2", unit_number: "27845", ...here, located_at: "2026-11-16T19:55:00Z" };
      const { container } = show({ extras: { ...extras, trailerFix: { ...here, lat: 43.2 }, nearbyTrailers: [other] } });
      const l = container.querySelector('[data-trailer-state="moving_with"]')!;
      expect(l).toHaveTextContent("Samsara sees 27845 moving with the truck");
      expect(within(l as HTMLElement).getByRole("link", { name: "27845" })).toHaveAttribute("href", "/trailers?id=R2");
      expect(l).toHaveClass("text-warn");
    });

    it("an assigned trailer without a point: the moving one still reads warn", () => {
      const other = { trailer_id: "R2", unit_number: "27845", ...here, located_at: "2026-11-16T19:55:00Z" };
      const { container } = show({ extras: { ...extras, trailerFix: null, nearbyTrailers: [other] } });
      expect(container.querySelector('[data-trailer-state="moving_with"]')).toHaveClass("text-warn");
    });

    it("no assigned trailer: the moving one reads plain", () => {
      const other = { trailer_id: "R2", unit_number: "27845", ...here, located_at: "2026-11-16T19:55:00Z" };
      const { container } = show({ extras: { ...extras, trailer: null, nearbyTrailers: [other] } });
      expect(lines(container)).toEqual([["moving_with", "Samsara sees 27845 moving with the truck"]]);
      expect(container.querySelector('[data-trailer-state="moving_with"]')).not.toHaveClass("text-warn");
    });

    it("a truck with no position: last seen", () => {
      const { container } = show({ item: { ...item, lat: null, lng: null, locatedAt: null }, extras: { ...extras, trailerFix: { ...here, location_label: "Joliet, IL", located_at: "2026-11-16T19:00:00Z" } } });
      expect(lines(container)).toEqual([["last_seen", "Last seen Joliet, IL · 1 h ago"]]);
    });

    it("without trailers:view there are no lines", () => {
      const { container } = show({ can: { ...ALL, trailers: false }, extras: { ...extras, trailerFix: here } });
      expect(lines(container)).toEqual([]);
    });
  });

  it("the load under way: its number opens the load card, the customer, the current stop, the risk and the ETA", () => {
    show({ loads: { current: load("L1"), next: load("L2", { status: "assigned" }) } });
    const l = section("Load");
    expect(within(l).getByRole("link", { name: "2611-001" })).toHaveAttribute("href", "/live?layer=all&truck=T1&id=L1");
    expect(within(l).getByText("Groveport, OH to Portland, OR")).toBeInTheDocument();
    expect(within(l).getByText("TQL")).toBeInTheDocument();
    expect(within(l).getByText("Delivery").parentElement).toHaveTextContent("Delivery · Portland, OR");
    expect(within(l).getByText("Tue 11/17 8:00 AM")).toBeInTheDocument();
    expect(within(l).getByText(/^On time · \+4h 00m$/)).toBeInTheDocument();
    expect(within(l).getByText(/^ETA /)).toBeInTheDocument();
    expect(within(l).getByRole("link", { name: "2611-002" })).toHaveAttribute("href", "/live?layer=all&truck=T1&id=L2");
  });

  it("only a planned load: shown as the next load", () => {
    show({ loads: { current: null, next: load("L2", { status: "assigned" }) }, estimates: {} });
    expect(within(section("Next load")).getByRole("link", { name: "2611-002" })).toBeInTheDocument();
  });

  it("no load: says so and offers Find a load", () => {
    show({ loads: { current: null, next: null } });
    const l = section("Load");
    expect(within(l).getByText("No load")).toBeInTheDocument();
    expect(within(l).getByRole("link", { name: "Find a load" })).toHaveAttribute("href", FIND_LOAD_HREF);
  });

  it("actions: Open truck, Create place here prefilled, Report a problem for the truck", () => {
    show();
    expect(screen.getByRole("link", { name: "Open truck" })).toHaveAttribute("href", "/trucks?id=T1");
    expect(screen.getByRole("link", { name: "Create place here" })).toHaveAttribute("href", "/places?new=1&lat=41.52&lng=-88.08&label=I-80+W%2C+Joliet%2C+IL");
    expect(screen.getByRole("link", { name: "Report a problem" })).toHaveAttribute("href", "/maintenance?new=1&for=truck%3AT1");
  });

  it("leaves out what the reader's modules do not allow", () => {
    show({ can: { trucks: false, drivers: false, trailers: false, placesEdit: false, maintenanceEdit: false, dispatchEdit: false }, extras: { truck: null, driver: null, trailer: null, vitals: null, still: null, trailerFix: null, nearbyTrailers: [], samsara: null, canRequestPhoto: false, photoRequest: null } });
    expect(screen.queryByRole("link", { name: "Open truck" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Create place here" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Report a problem" })).toBeNull();
    expect(screen.queryByRole("heading", { level: 3, name: "Trailer" })).toBeNull();
    // The driver's name and hours come with the live view (dispatch); the link and the phone need drivers.
    const d = section("Driver");
    expect(within(d).getByText("Marcus Hill")).toBeInTheDocument();
    expect(within(d).queryByRole("link")).toBeNull();
    expect(within(d).getByText("2h 05m")).toBeInTheDocument();
    expect(screen.queryByText("2022 Freightliner Cascadia")).toBeNull();
  });

  it("a team truck names its co-driver under the driver (0042)", () => {
    show({ truck: { ...truck, co_driver_id: "D-102", co_driver_name: "Dana Ortiz" } });
    expect(within(section("Driver")).getByText("Co-driver: Dana Ortiz")).toBeInTheDocument();
  });

  it("a truck without a driver says so", () => {
    show({ truck: { ...truck, driver_id: null, driver_name: null }, extras: { ...extras, driver: null, trailer: null } });
    expect(within(section("Driver")).getByText("No driver assigned")).toBeInTheDocument();
  });
});
