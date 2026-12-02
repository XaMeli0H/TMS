import type { StopType } from "@/types/database";

/** A stop of a trip load, as the trip's shared order sees it. */
export interface TripStop {
  stop_id: string;
  load_id: string;
  sequence: number;
  stop_type: StopType;
  appointment_start: string;
  departed: boolean;
  /** When it was departed; null or absent while it is open. */
  departed_at?: string | null;
  lat: number | null;
  lng: number | null;
  name: string;
}

/** A load of a trip, with what its miles and RPM need. */
export interface TripLoad {
  id: string;
  load_number: string;
  frozen: boolean;
  loaded_mi: number | null;
  empty_mi: number | null;
  total_cents: number;
  /** Every approved charge but lumper (rateBasisCents). */
  rate_basis_cents: number;
}

export type Miles = { loaded_mi: number | null; empty_mi: number | null };
