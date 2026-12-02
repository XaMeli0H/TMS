import { render, screen } from "@testing-library/react";
import type { FleetPickOption } from "@/lib/fleet/options";
import type { TrailerListRow } from "@/types/database";
import { TrailerForm } from "./trailer-form";

vi.mock("@/lib/actions/trailers", () => ({ saveTrailer: vi.fn(async () => ({})) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

beforeAll(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

const YARD_A = "aaaaaaaa-0000-4000-8000-000000000001";
const YARD_B = "aaaaaaaa-0000-4000-8000-000000000002";
const OLD = "aaaaaaaa-0000-4000-8000-000000000003";
// The room's live yards, by name (as roomYardOptions reads them).
const YARDS: FleetPickOption[] = [
  { id: YARD_A, label: "Demo Carrier Yard", archived: false },
  { id: YARD_B, label: "Yard FL", archived: false },
];

function trailer(home: Pick<TrailerListRow, "home_place_id" | "home_place">): TrailerListRow {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    organization_id: "11111111-1111-4111-8111-111111111111",
    unit_number: "27734",
    status: "active",
    equipment_type: "dry_van",
    equipment_type_option_id: null,
    vin: null,
    make: null,
    year: null,
    plate_number: null,
    plate_state: null,
    ownership: "owned",
    ownership_option_id: null,
    vendor: null,
    length_ft: null,
    annual_inspection_expires_on: null,
    registration_expires_on: null,
    registration_no_expiry: false,
    notes: null,
    archived_at: null,
    created_at: "2026-11-30T12:00:00Z",
    updated_at: "2026-11-30T12:00:00Z",
    equipment_type_option: null,
    ownership_option: null,
    ...home,
  };
}

/** The form as renderTrailerForm gives it: `homeYard` says whether the session may choose a yard (Places view). */
const form = (row: TrailerListRow | null, yards?: FleetPickOption[], homeYard = true) =>
  render(<TrailerForm row={row} closeHref="/trailers" maxYear={2027} own={{ trailerTypes: [], ownership: [], homeYard, ...(yards ? { yards } : {}) }} />);
const homeYard = () => screen.getByRole("combobox", { name: "Home yard" }) as HTMLSelectElement;
const optionTexts = (select: HTMLSelectElement) => [...select.options].map((o) => o.textContent);

describe("TrailerForm: Home yard (0041)", () => {
  it("with yards the form has Home yard after Vendor: None, then the yards by name", () => {
    form(null, YARDS);
    const select = homeYard();
    expect(optionTexts(select)).toEqual(["None", "Demo Carrier Yard", "Yard FL"]);
    expect([...select.options].map((o) => o.value)).toEqual(["", YARD_A, YARD_B]);
    expect(select.value).toBe("");
    const vendor = screen.getByRole("textbox", { name: "Vendor" });
    expect(vendor.compareDocumentPosition(select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(select.compareDocumentPosition(screen.getByLabelText("Inspection expires")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("an edited trailer starts on its yard", () => {
    form(trailer({ home_place_id: YARD_B, home_place: { name: "Yard FL", zone_kind: "yard", archived_at: null } }), YARDS);
    expect(homeYard().value).toBe(YARD_B);
    expect(optionTexts(homeYard())).toEqual(["None", "Demo Carrier Yard", "Yard FL"]);
  });

  it("offers the current yard marked (archived) or (not a yard), so a save keeps it", () => {
    const { unmount } = form(trailer({ home_place_id: OLD, home_place: { name: "Old Yard", zone_kind: "yard", archived_at: "2026-11-01T00:00:00Z" } }), YARDS);
    expect(optionTexts(homeYard())).toEqual(["None", "Demo Carrier Yard", "Yard FL", "Old Yard (archived)"]);
    expect(homeYard().value).toBe(OLD);
    unmount();
    // Readable but no live yard left in the room: the field stays, with the current choice.
    const second = form(trailer({ home_place_id: OLD, home_place: { name: "Joliet Shop", zone_kind: "shop", archived_at: null } }), []);
    expect(optionTexts(homeYard())).toEqual(["None", "Joliet Shop (not a yard)"]);
    expect(homeYard().value).toBe(OLD);
    second.unmount();
    // A shown field never drops the stored value, even one whose name could not be read.
    form(trailer({ home_place_id: OLD, home_place: null }), YARDS);
    expect(optionTexts(homeYard())).toEqual(["None", "Demo Carrier Yard", "Yard FL", "Unnamed"]);
    expect(homeYard().value).toBe(OLD);
  });

  it("no yards and no readable current yard: no field at all, so the save leaves the stored value alone", () => {
    const { container, unmount } = form(trailer({ home_place_id: YARD_A, home_place: null }), []);
    expect(screen.queryByRole("combobox", { name: "Home yard" })).toBeNull();
    expect(container.ownerDocument.querySelector('[name="home_place_id"]')).toBeNull();
    unmount();
    // A caller that passes no yards at all.
    form(null);
    expect(screen.queryByText("Home yard")).toBeNull();
    expect(document.querySelector('[name="home_place_id"]')).toBeNull();
  });

  it("without Places view no field at all, even for a trailer whose yard RLS shows (a platform admin in a room with Places switched off)", () => {
    const row = trailer({ home_place_id: YARD_A, home_place: { name: "Demo Carrier Yard", zone_kind: "yard", archived_at: null } });
    const { unmount } = form(row, [], false);
    expect(screen.queryByRole("combobox", { name: "Home yard" })).toBeNull();
    expect(document.querySelector('[name="home_place_id"]')).toBeNull();
    unmount();
    // A caller that does not say whether the session may choose one gets no field either.
    render(<TrailerForm row={row} closeHref="/trailers" maxYear={2027} own={{ trailerTypes: [], ownership: [], yards: YARDS }} />);
    expect(document.querySelector('[name="home_place_id"]')).toBeNull();
  });
});

describe("TrailerForm: hidden built-in names (0045)", () => {
  it("keeps a unit's hidden type, marked, and leaves it out for other units", () => {
    const layout = [{ entry: "reefer", position: 10, hidden: true }];
    const own = { trailerTypes: [], ownership: [], trailerTypeLayout: layout };
    const { unmount } = render(<TrailerForm row={{ ...trailer({ home_place_id: null, home_place: null }), equipment_type: "reefer" }} closeHref="/trailers" maxYear={2027} own={own} />);
    const select = screen.getByRole("option", { name: "Reefer (hidden)" }).closest("select") as HTMLSelectElement;
    expect(select.value).toBe("reefer");
    unmount();
    render(<TrailerForm row={null} closeHref="/trailers" maxYear={2027} own={own} />);
    expect(screen.queryByRole("option", { name: /Reefer/ })).toBeNull();
  });
});
