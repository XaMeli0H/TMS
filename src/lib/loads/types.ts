// Shapes the load screens and pickers share (pure: client components import them).
import type { Driver, LoadCharge, LoadPendingCharge, LoadDocumentView, LoadEventView, LoadInvoiceSummary, LoadListRow, LoadRef, LoadStopView, LoadUploadLink, Trailer, Truck } from "@/types/database";
import type { PlannedLeg, RouteStop } from "./route";

/** A place as the stop picker offers it (search_load_places, load_places_by_id). */
export interface PlaceOption {
  id: string;
  name: string;
  city: string;
  state: string;
  zip: string | null;
  timezone: string;
  lat: number | null;
  lng: number | null;
  is_banned: boolean;
}

/** A driver's papers that can expire (load_form_options `expired`: past their date today in the room's zone). */
export type DriverPaper = "cdl" | "medical_card";
/** A truck's or trailer's papers that can expire. */
export type UnitPaper = "inspection" | "registration";

/**
 * The small lists of the load form (load_form_options). Fix wave D: every
 * driver, truck and trailer also carries `expired` (its papers past their
 * date) and `busy` (the other loads, assigned or under way, that name it;
 * never the load being edited; under-way loads first). Optional like
 * `status`, so fixtures written before them still type-check.
 */
export interface LoadFormOptions {
  /** Neither terminated nor archived; truck_id is the driver's open truck and trailer_id the trailer hooked to that truck (0055: from truck_trailer_hooks, no longer the driver's own trailer row); status is the driver's: load_form_options always sends it; optional here so fixtures written before it still type-check (absent reads as active). */
  drivers: { id: string; name: string; driver_number: string; status?: Driver["status"]; truck_id: string | null; trailer_id: string | null; expired?: DriverPaper[]; busy?: LoadRef[]; seat?: "primary" | "co" | null; fleet_manager_member_id?: string | null }[];
  /** Not archived; holder_name is the driver who holds the truck; last_drop is the last delivery place of its latest non-cancelled load (other than the load being edited, when one is given); status as for drivers; trailer_id is the trailer on the truck's open hook (0055), absent from fixtures written before it. */
  trucks: { id: string; unit_number: string; status?: Truck["status"]; holder_name: string | null; last_drop: { lat: number; lng: number } | null; expired?: UnitPaper[]; busy?: LoadRef[]; in_repair?: boolean; repair_problem?: string | null; primary_driver_id?: string | null; co_driver_id?: string | null; trailer_id?: string | null }[];
  trailers: { id: string; unit_number: string; status?: Trailer["status"]; holder_name: string | null; expired?: UnitPaper[]; busy?: LoadRef[]; in_repair?: boolean; repair_problem?: string | null }[];
  /** Decision 11 (0027): `repair_problem` is the open repair's problem where unit_open_repair tells the caller (maintenance view: any unit; loads: a unit on a live load); absent otherwise. */
  /** Maintenance (Phase 8): `in_repair` on a truck or trailer is an open repair (unit_open_repair: in service, or urgent and not closed); the picker marks it. Optional like `expired`. */
  /**
   * Active members of the room. Decision 13 (0027): `loads_access` — the member may view loads
   * (member_has_loads_access); only they are offered as a load's dispatcher or sales rep. Absent
   * (fixtures written before it) reads as true.
   */
  members: { id: string; name: string; loads_access?: boolean }[];
}

/** One load with its stops (by sequence), charges (by created_at, id) and events (by occurred_at desc, id desc). */
export interface LoadDetail {
  load: LoadListRow;
  stops: LoadStopView[];
  charges: LoadCharge[];
  /** 0047: the charges not decided yet, oldest first. Optional like documents; absent reads as none. */
  pendingCharges?: LoadPendingCharge[];
  events: LoadEventView[];
  /** Phase 4: the documents not removed, newest first (load_document_list). Optional so fixtures written before it still type-check; absent reads as none. */
  documents?: LoadDocumentView[];
  /** Phase 4 Task 5: the load's unrevoked driver upload link, or null (load_upload_links without token_hash). Optional like documents; absent reads as none. */
  uploadLink?: LoadUploadLink | null;
  /** Phase 5: the load's invoices, newest first (load_invoice_summary, loads view). Optional like documents; absent reads as none. */
  invoices?: LoadInvoiceSummary[];
  /** 0044: the planned route for the card's map, from cached legs only (no Apple call on view); `appleMaps`: the server has Apple credentials. Optional like documents; absent shows no route section. */
  route?: { stops: RouteStop[]; legs: PlannedLeg[]; appleMaps: boolean };
  /** 0046: the trip the load is in, with its stops' places in the shared order (1-based) and the order's length; null or absent: none. */
  trip?: { id: string; trip_number: string; load_ids: string[]; stopIndex: Record<string, number>; stopCount: number; rpm?: string | null } | null;
}

/** The footer of the loads list: the count, and the sums (null above EXPORT_CAP: count only). */
export interface LoadTotals {
  count: number;
  sums: { linehaulCents: number; totalCents: number; loadedMi: number } | null;
}
