// Dispatchers (migration 0042, section 4): the reassign functions' results and the
// summary rows above the board.

/** One changed row: its id and the dispatcher it had before. */
export interface ReassignedRow {
  id: string;
  from: string | null;
}

export interface ReassignCounts {
  drivers_moved: number;
  loads_moved: number;
  loads_kept: number;
}

export interface ReassignResult {
  drivers: ReassignedRow[];
  loads: ReassignedRow[];
  counts: ReassignCounts;
}

/** A dispatcher_summary row; member_id null stands for "No dispatcher". */
export interface DispatcherSummaryRow {
  member_id: string | null;
  name: string | null;
  drivers: number;
  available_now: number;
  open_loads: number;
  delivering_this_week: number;
}

/** A member of the active room as load_form_options lists them; `loads_access` absent reads as yes (decision 13). */
export interface ReassignMember {
  id: string;
  name: string;
  loads_access?: boolean;
}
