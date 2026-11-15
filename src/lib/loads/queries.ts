import "server-only";
import { cache } from "react";
import type { FilterDef } from "@/lib/grid/types";
import { isUuid } from "@/lib/shell/choices";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import { UPLOAD_LINK_COLUMNS } from "@/lib/documents/link-rules";
import type { LoadCharge, LoadDocumentView, LoadEventView, LoadInvoiceSummary, LoadListRow, LoadStopView, LoadUploadLink } from "@/types/database";
import { loadFilterDefs, urlInactiveDispatcherIds } from "./list";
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

  return {
    load: load as LoadListRow,
    stops: (stops.data ?? []) as LoadStopView[],
    charges: (charges.data ?? []) as LoadCharge[],
    events,
    documents,
    uploadLink: ((link.data ?? []) as unknown as LoadUploadLink[])[0] ?? null,
    invoices: (invoices.data ?? []) as LoadInvoiceSummary[],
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
  return data as LoadFormOptions;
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
 * statuses, pickup dates); the page and its export share them. `urlDispatchers`
 * is the request's raw `f.dispatcher`: a former member it names (a Reports
 * row of a dispatcher deactivated since) is accepted by the filter and named
 * in its chip, but never offered in the menu.
 */
export async function loadFilters(organizationId: string, urlDispatchers?: string | readonly string[]): Promise<FilterDef[]> {
  const [options, customers] = await Promise.all([getLoadFormOptions(organizationId), getLoadFilterCustomers(organizationId)]);
  const former = await inactiveDispatchers(organizationId, urlInactiveDispatcherIds(urlDispatchers, options.members.map((m) => m.id)));
  return loadFilterDefs({ members: options.members, customers, inactiveDispatchers: former });
}
