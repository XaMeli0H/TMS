"use server";

import type { ComboOption } from "@/components/ui/combobox";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { activeFirst, customerOption, normalizePickerQuery, PICKER_LIMIT, PICKER_MIN_CHARS, placeOption } from "@/lib/loads/pickers";
import type { PlaceOption } from "@/lib/loads/types";
import { createClient } from "@/lib/supabase/server";
import type { Customer } from "@/types/database";

// Searches of the load form's pickers (migration 0008: search_load_customers,
// search_load_places). Read-only: guarded, never audited. The room is the
// session's, never the client's; the query is normalized here and the
// database escapes LIKE wildcards itself.
//
// A query below PICKER_MIN_CHARS answers [] without a database call. A
// database error throws ActionError: "forbidden" for the function's own
// refusal (42501), otherwise "search_failed" (logged without row data). The
// Combobox catches a rejected search and shows "Could not search. Try again.",
// which is honest where an empty answer would read as "No matches".

type DbError = { code?: string; message: string };

function failed(what: string, error: DbError): never {
  if (error.code === "42501") throw new ActionError("forbidden");
  console.error(`[load-pickers] ${what} failed:`, error.code, error.message);
  throw new ActionError("search_failed");
}

/** Customers of the session's room for the load form (not archived, not do-not-use), at most 20 by name. */
export async function searchLoadCustomers(q: string): Promise<ComboOption[]> {
  const s = await assertModule("loads", "edit");
  const query = normalizePickerQuery(q);
  if (query.length < PICKER_MIN_CHARS) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("search_load_customers", { p_org: s.organization.id, p_q: query });
  if (error) failed("customer search", error);
  // Active customers first (a potential or inactive one is marked and listed after them); search_load_customers returns each one's status.
  const rows = (data ?? []) as { id: string; name: string; mc_number: string | null; status: Customer["status"] }[];
  return activeFirst(rows).slice(0, PICKER_LIMIT).map(customerOption);
}

/** Places of the session's room for a stop (not archived; banned ones marked), at most 20 by name. */
export async function searchLoadPlaces(q: string): Promise<ComboOption[]> {
  const s = await assertModule("loads", "edit");
  const query = normalizePickerQuery(q);
  if (query.length < PICKER_MIN_CHARS) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("search_load_places", { p_org: s.organization.id, p_q: query });
  if (error) failed("place search", error);
  const rows = (data ?? []) as PlaceOption[];
  return rows.slice(0, PICKER_LIMIT).map(placeOption);
}
