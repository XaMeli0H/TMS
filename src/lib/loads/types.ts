// Shapes the load screens and pickers share (pure: client components import them).
import type { LoadCharge, LoadEventView, LoadListRow, LoadStopView } from "@/types/database";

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

/** The small lists of the load form (load_form_options). */
export interface LoadFormOptions {
  /** Neither terminated nor archived; truck_id and trailer_id are the driver's current units (open assignments). */
  drivers: { id: string; name: string; driver_number: string; truck_id: string | null; trailer_id: string | null }[];
  /** Not archived; holder_name is the driver who holds the truck; last_drop is the last delivery place of its latest non-cancelled load (other than the load being edited, when one is given). */
  trucks: { id: string; unit_number: string; holder_name: string | null; last_drop: { lat: number; lng: number } | null }[];
  trailers: { id: string; unit_number: string; holder_name: string | null }[];
  /** Active members of the room. */
  members: { id: string; name: string }[];
}

/** One load with its stops (by sequence), charges (by created_at, id) and events (by occurred_at desc, id desc). */
export interface LoadDetail {
  load: LoadListRow;
  stops: LoadStopView[];
  charges: LoadCharge[];
  events: LoadEventView[];
}

/** The footer of the loads list: the count, and the sums (null above EXPORT_CAP: count only). */
export interface LoadTotals {
  count: number;
  sums: { linehaulCents: number; totalCents: number; loadedMi: number } | null;
}
