"use server";

import type { ComboOption } from "@/components/ui/combobox";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom } from "@/lib/auth/room";
import { recordAuditEvent } from "@/lib/audit/log";
import { activeFirst, appleSuggestionOption, customerOption, normalizePickerQuery, PICKER_LIMIT, PICKER_MIN_CHARS, placeOption } from "@/lib/loads/pickers";
import { getPlacesById } from "@/lib/loads/queries";
import type { PlaceOption } from "@/lib/loads/types";
import { addressSuggestions, isSuggestionRef, resolveSuggestion, SUGGEST_LIMIT, SUGGEST_MIN_CHARS } from "@/lib/maps/apple-search";
import { timezoneForState } from "@/lib/places/timezone";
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
  // 0049: with the credit, factoring, rating, limit and open amount for the warning under the field.
  const rows = (data ?? []) as {
    id: string;
    name: string;
    mc_number: string | null;
    status: Customer["status"];
    credit_status: string;
    factoring_status: string;
    rating: number | null;
    credit_limit_cents: number | null;
    open_cents: number;
  }[];
  return activeFirst(rows).slice(0, PICKER_LIMIT).map(customerOption);
}

/**
 * Places of the session's room for a stop (not archived; banned ones marked),
 * at most 20 by name; then, from SUGGEST_MIN_CHARS, up to SUGGEST_LIMIT Apple
 * suggestions under "Addresses from Apple Maps" (0044): an address is chosen
 * through placeFromSuggestion, an area only narrows the search (decision 361).
 * An Apple failure leaves the saved places, never an error.
 */
export async function searchLoadPlaces(q: string): Promise<ComboOption[]> {
  const s = await assertModule("loads", "edit");
  const query = normalizePickerQuery(q);
  if (query.length < PICKER_MIN_CHARS) return [];
  const supabase = await createClient();
  const [saved, apple] = await Promise.all([
    supabase.rpc("search_load_places", { p_org: s.organization.id, p_q: query }),
    query.length < SUGGEST_MIN_CHARS
      ? Promise.resolve([])
      : addressSuggestions(query).catch((e: unknown) => {
          console.warn("[load-pickers] Apple suggestions failed:", e instanceof Error ? e.message : "unknown");
          return [];
        }),
  ]);
  if (saved.error) failed("place search", saved.error);
  const rows = (saved.data ?? []) as PlaceOption[];
  return [...rows.slice(0, PICKER_LIMIT).map(placeOption), ...apple.slice(0, SUGGEST_LIMIT).map(appleSuggestionOption)];
}

/**
 * A place of the session's room from an Apple suggestion (decision 362: loads
 * edit is enough). create_place_from_suggestion returns the room's place with
 * the same address, or a new one (audited). A suggestion that does not
 * resolve to a street address is "address_not_found". `roomId` is the room
 * the form was opened in (a place is written: another room is refused).
 */
export async function placeFromSuggestion(ref: string, roomId: string): Promise<ComboOption> {
  const s = await assertModule("loads", "edit");
  assertRoom(s, roomId);
  if (!isSuggestionRef(ref)) throw new ActionError("invalid");
  const organizationId = s.organization.id;
  const a = await resolveSuggestion(ref);
  const timezone = a ? timezoneForState(a.state) : null;
  if (!a || timezone === null) throw new ActionError("address_not_found");
  const name = a.name ?? `${a.line1}, ${a.city}, ${a.state}`;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_place_from_suggestion", {
    p_org: organizationId,
    p_place: { name, address_line1: a.line1, city: a.city, state: a.state, zip: a.zip, lat: a.lat, lng: a.lng, timezone },
  });
  if (error) failed("place from suggestion", error);
  const row = (Array.isArray(data) ? data[0] : data) as { id: string; created: boolean } | undefined;
  if (!row) throw new ActionError("search_failed");
  if (row.created) await recordAuditEvent({ organizationId, entityType: "place", entityId: row.id, action: "created_from_suggestion", payload: { name, source: "apple_suggestion" } });
  const [place] = await getPlacesById(organizationId, [row.id]);
  if (!place) throw new ActionError("search_failed");
  return placeOption(place);
}
