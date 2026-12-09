import "server-only";
import { cache } from "react";
import type { FilterDef } from "@/lib/grid/types";
import { isUuid } from "@/lib/shell/choices";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import { UPLOAD_LINK_COLUMNS } from "@/lib/documents/link-rules";
import type { LoadCharge, LoadPendingCharge, LoadDocumentView, LoadEventView, LoadInvoiceSummary, LoadListRow, LoadStopView, LoadUploadLink } from "@/types/database";
import { appleMapsConfigured } from "@/lib/maps/apple-token";
import { listMemberOptions } from "@/lib/masterdata/member-options";
import { routeFor } from "./route-server";
import type { RouteStop } from "./route";
import { loadFilterDefs, urlInactiveDispatcherIds } from "./list";
import { withoutBusyOn } from "./pickers";
import { tripTotals } from "@/lib/trips/plan";
import type { TripLoad } from "@/lib/trips/types";
import { tripRpmText } from "@/lib/trips/view";
import type { LoadDetail, LoadFormOptions, PlaceOption } from "./types";

// Reads of the load screens, as the signed-in user (RLS and the views' own
// gates apply). Every read is bound to the active room: views and tables carry
// .eq("organization_id", organizationId), functions take p_org = organizationId.
// A failed read throws (the page's error boundary shows it); actions catch.

type DbError = { code?: string; message: string };

function fail(what: string, error: DbError): never {
  console.error(`[loads] ${what} failed:`, error.code, error.message);
  throw new Error(`${what} failed`);
}

/** The load `id` of room `organizationId` with its stops, charges, history and live documents; null when it is not in that room (or not visible, or archived). */
export async function getLoadDetail(organizationId: string, id: string): Promise<LoadDetail | null> {
  if (!isUuid(id)) return null;
  const supabase = await createClient();
  const { data: load, error } = await supabase.from("load_list").select("*").eq("organization_id", organizationId).eq("id", id).maybeSingle();
  if (error) fail("load read", error);
  if (!load) return null;

  // At most 20 stops and 20 charges per load (MAX_STOPS, MAX_CHARGES); one request each, each in its entered order.
  const stops = await supabase.from("load_stop_list").select("*").eq("organization_id", organizationId).eq("load_id", id).order("sequence").limit(100);
  if (stops.error) fail("stops read", stops.error);
  const charges = await supabase.from("load_charges").select("*").eq("organization_id", organizationId).eq("load_id", id).order("sequence").limit(100);
  if (charges.error) fail("charges read", charges.error);
  // At most 50 per load (pending_charge_add).
  const pending = await supabase.from("load_pending_charges").select("*").eq("organization_id", organizationId).eq("load_id", id).eq("status", "pending").order("created_at").order("id").limit(100);
  if (pending.error) fail("pending charges read", pending.error);
  // The history grows with every step: read page by page, in the order the steps were recorded,
  // newest first (a step entered after the fact stays on top, so the top line says where the load
  // stands), the time it happened as the tie-break (exploratory fix wave, A1-1 addition 1).
  const events = await readAll<LoadEventView>((from, to) =>
    supabase
      .from("load_event_list")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("load_id", id)
      .order("recorded_at", { ascending: false })
      .order("occurred_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  ).catch((e: unknown) => fail("events read", { message: e instanceof Error ? e.message : String(e) }));
  // Phase 4: the load's documents not removed, newest first, page by page (a driver link adds up to 30 per link).
  const documents = await readAll<LoadDocumentView>((from, to) =>
    supabase
      .from("load_document_list")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("load_id", id)
      .is("archived_at", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  ).catch((e: unknown) => fail("documents read", { message: e instanceof Error ? e.message : String(e) }));
  // Phase 4 Task 5: the load's unrevoked driver upload link (at most one: load_upload_links_one_live_key), by name: token_hash is not readable.
  const link = await supabase
    .from("load_upload_links")
    .select(UPLOAD_LINK_COLUMNS.join(", "))
    .eq("organization_id", organizationId)
    .eq("load_id", id)
    .is("revoked_at", null)
    .order("created_at", { ascending: false })
    .limit(1);
  if (link.error) fail("upload link read", link.error);
  // Phase 5: the load's invoices for the card's Billing section; a new one only after a void, so a handful.
  const invoices = await supabase
    .from("load_invoice_summary")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("load_id", id)
    .order("sequence", { ascending: false })
    .limit(100);
  if (invoices.error) fail("invoices read", invoices.error);
  // 0044: the card's route from the room's cached legs only: viewing never asks Apple and never writes
  // (a missing leg is the straight estimate). The loaded stops only: the empty leg needs the truck's last drop.
  const routeStops: RouteStop[] = ((stops.data ?? []) as LoadStopView[]).map((s) => ({ lat: s.place_lat, lng: s.place_lng, stop_type: s.stop_type, sequence: s.sequence, name: s.place_name }));
  const legs = await routeFor(supabase, organizationId, routeStops, null, { ask: false, write: false });

  // 0046: the trip the load is in: its loads and where this load's stops stand in the shared order.
  let trip: LoadDetail["trip"] = null;
  const row = load as LoadListRow;
  if (row.trip_id) {
    const mates = await supabase
      .from("load_list")
      .select("id, load_number, loaded_mi, empty_mi, total_cents, rate_basis_cents")
      .eq("organization_id", organizationId)
      .eq("trip_id", row.trip_id)
      .order("load_number")
      .limit(10);
    if (mates.error) fail("trip loads read", mates.error);
    const order = await supabase.from("trip_stop_order").select("stop_id").eq("organization_id", organizationId).eq("trip_id", row.trip_id).order("position").limit(200);
    if (order.error) fail("trip order read", order.error);
    const ids = ((order.data ?? []) as { stop_id: string }[]).map((o) => o.stop_id);
    const own = new Set(((stops.data ?? []) as LoadStopView[]).map((st) => st.id));
    const stopIndex: Record<string, number> = {};
    ids.forEach((id, i) => {
      if (own.has(id)) stopIndex[id] = i + 1;
    });
    const loads: TripLoad[] = ((mates.data ?? []) as Omit<TripLoad, "frozen">[]).map((m) => ({ ...m, frozen: false, loaded_mi: m.loaded_mi === null ? null : Number(m.loaded_mi), empty_mi: m.empty_mi === null ? null : Number(m.empty_mi) }));
    const rpm = tripRpmText(tripTotals(loads, new Map(loads.map((m) => [m.id, m]))));
    trip = { id: row.trip_id, trip_number: row.trip_number ?? "", load_ids: loads.map((m) => m.id), stopIndex, stopCount: ids.length, rpm };
  }

  return {
    trip,
    load: load as LoadListRow,
    stops: (stops.data ?? []) as LoadStopView[],
    charges: (charges.data ?? []) as LoadCharge[],
    pendingCharges: (pending.data ?? []) as LoadPendingCharge[],
    events,
    documents,
    uploadLink: ((link.data ?? []) as unknown as LoadUploadLink[])[0] ?? null,
    invoices: (invoices.data ?? []) as LoadInvoiceSummary[],
    route: { stops: routeStops, legs, appleMaps: appleMapsConfigured() },
  };
}

/**
 * The load form's small lists of the room (load_form_options); one read per
 * request and arguments. `excludeLoadId` is the load being edited: a truck's
 * last drop then leaves it out, so empty miles are never measured from the
 * load's own delivery (the edit dialog and saveLoad pass the same id).
 */
export const getLoadFormOptions = cache(async (organizationId: string, excludeLoadId: string | null = null): Promise<LoadFormOptions> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("load_form_options", { p_org: organizationId, p_exclude_load_id: excludeLoadId });
  if (error) fail("form options read", error);
  const options = data as LoadFormOptions;
  if (excludeLoadId === null) return options;
  // 0046: the edited load's trip mates do not make its crew busy (load_list's busy lists skip them too).
  const { data: own, error: ownError } = await supabase.from("loads").select("trip_id").eq("organization_id", organizationId).eq("id", excludeLoadId).maybeSingle();
  if (ownError) fail("trip read", ownError);
  const tripId = (own as { trip_id?: string | null } | null)?.trip_id ?? null;
  if (tripId === null) return options;
  const { data: mates, error: matesError } = await supabase.from("loads").select("id").eq("organization_id", organizationId).eq("trip_id", tripId).is("archived_at", null).order("id").limit(10);
  if (matesError) fail("trip loads read", matesError);
  return withoutBusyOn(options, ((mates as { id: string }[] | null) ?? []).map((m) => m.id));
});

/**
 * Whether the room has any customer a load can name and any place a stop can
 * use: the pickers' own searches (loads:edit) with an empty query, which
 * match everything. Read for the load form's empty states only: a failed read
 * counts as "there are some" (the pickers then behave as before) and is logged.
 */
export async function getPickerStock(organizationId: string): Promise<{ customers: boolean; places: boolean }> {
  const supabase = await createClient();
  const [customers, places] = await Promise.all([
    supabase.rpc("search_load_customers", { p_org: organizationId, p_q: "" }),
    supabase.rpc("search_load_places", { p_org: organizationId, p_q: "" }),
  ]);
  const some = (r: { data: unknown; error: DbError | null }, what: string) => {
    if (r.error) {
      console.error(`[loads] ${what} stock read failed:`, r.error.code, r.error.message);
      return true;
    }
    return Array.isArray(r.data) && r.data.length > 0;
  };
  return { customers: some(customers, "customer"), places: some(places, "place") };
}

/** The given places of the room (archived ones too), at most 100; ids that are not uuids are ignored. */
export async function getPlacesById(organizationId: string, ids: string[]): Promise<PlaceOption[]> {
  const unique = [...new Set(ids.filter(isUuid).map((x) => x.toLowerCase()))].slice(0, 100);
  if (unique.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("load_places_by_id", { p_org: organizationId, p_ids: unique });
  if (error) fail("places read", error);
  return (data ?? []) as PlaceOption[];
}

/** Customers the room's live loads refer to, for the grid's Customer filter (500 by name). */
export async function getLoadFilterCustomers(organizationId: string): Promise<{ id: string; name: string }[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("load_filter_customers", { p_org: organizationId });
  if (error) fail("filter customers read", error);
  return (data ?? []) as { id: string; name: string }[];
}

/**
 * The former dispatchers among `ids` (not active members): those that are the
 * dispatcher of a load of room `organizationId`, with the name load_list gives
 * them. One small read per id (at most MAX_URL_INACTIVE_DISPATCHERS), only
 * when a link names someone outside the active members, reading list columns
 * only (LOAD_LIST_COLUMNS); an id of no load of the room is left out.
 */
async function inactiveDispatchers(organizationId: string, ids: readonly string[]): Promise<{ id: string; name: string | null }[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const found = await Promise.all(
    ids.map(async (id) => {
      const { data, error } = await supabase
        .from("load_list")
        .select("dispatcher_member_id, dispatcher_name")
        .eq("organization_id", organizationId)
        .eq("dispatcher_member_id", id)
        .order("id", { ascending: true })
        .limit(1);
      if (error) fail("former dispatcher read", error);
      const row = (data ?? [])[0] as { dispatcher_member_id: string; dispatcher_name: string | null } | undefined;
      return row ? { id: row.dispatcher_member_id, name: row.dispatcher_name } : null;
    }),
  );
  return found.filter((x): x is { id: string; name: string | null } => x !== null);
}

/**
 * The loads grid's filters of room `organizationId` (dispatchers, customers,
 * statuses, pickup dates); the page and its export share them. The Dispatcher
 * menu is the room's active members by name (listMemberOptions): the people
 * and names load_form_options gives the form, read without the form's
 * drivers, trucks and trailers, which every view of the list used to pay for.
 * `urlDispatchers` is the request's raw `f.dispatcher`: a former member it
 * names (a Reports row of a dispatcher deactivated since) is accepted by the
 * filter and named in its chip, but never offered in the menu.
 */
export async function loadFilters(organizationId: string, urlDispatchers?: string | readonly string[]): Promise<FilterDef[]> {
  const [active, customers] = await Promise.all([listMemberOptions(organizationId), getLoadFilterCustomers(organizationId)]);
  const members = active.map((m) => ({ id: m.value, name: m.label }));
  const former = await inactiveDispatchers(organizationId, urlInactiveDispatcherIds(urlDispatchers, members.map((m) => m.id)));
  return loadFilterDefs({ members, customers, inactiveDispatchers: former });
}
