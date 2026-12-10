// What the rules look at in one room (spec B "Sweep"), read with the service
// client: the sweep and notifyNow have no user session. Every read is filtered
// by the room and paged with an explicit order. Labels never carry a person's
// or a file's own name: a company file is its folder ("IFTA file"), a paper
// its kind ("CDL").
import "server-only";
import { folderLabel, folderModule } from "@/lib/company-files/folders";
import { KIND_LABELS as DOCUMENT_KIND_LABELS } from "@/lib/documents/kinds";
import { todayIn } from "@/lib/format/datetime";
import { stopDeadline } from "@/lib/loads/fcfs";
import { ACTIVE_STATUSES } from "@/lib/loads/model";
import { ownerHref, paperName } from "@/lib/safety/model";
import { addDays } from "@/lib/safety/expirations";
import type { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import type { BillingStatus, CompanyFolderKey, ComplianceOwnerType, LoadDocumentReviewStatus, LoadStatus } from "@/types/database";
import { roadEtaFor } from "./road-eta";
import { bookedAt, EXPIRY_STEPS, type RoomSnapshot, type SnapDriver, type SnapExpiry, type SnapLoad, type SnapStop } from "./rules";

type Admin = ReturnType<typeof createAdminClient>;

/** Delivered loads older than this are left to the billing screens. */
export const DELIVERED_LOOKBACK_DAYS = 30;
const CHUNK = 200;
const DAY = 86_400_000;

type LoadRow = {
  id: string;
  load_number: string;
  status: LoadStatus;
  billing_status: BillingStatus;
  dispatcher_member_id: string | null;
  driver_id: string | null;
  truck_id: string | null;
  delivered_at: string | null;
  created_at: string;
};
type StopRow = {
  id: string;
  load_id: string;
  sequence: number;
  stop_type: "pickup" | "delivery";
  appointment_start: string;
  appointment_end: string | null;
  arrived_at: string | null;
  fcfs: boolean;
  place: PlaceRow | PlaceRow[] | null;
};
type PlaceRow = { city: string | null; state: string | null; lat: number | null; lng: number | null; timezone: string | null };
/** PostgREST embeds a to-one row as an object; the untyped client calls it an array. */
const placeOf = (s: StopRow): PlaceRow | null => (Array.isArray(s.place) ? (s.place[0] ?? null) : s.place);
type DocRow = { id: string; load_id: string; kind: string; review_status: LoadDocumentReviewStatus; archived_at: string | null; expires_on: string | null };

const LOAD_COLUMNS = "id, load_number, status, billing_status, dispatcher_member_id, driver_id, truck_id, delivered_at, created_at";

function chunks<T>(xs: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
}

async function readIn<T>(ids: readonly string[], page: (part: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (const part of chunks(ids)) out.push(...(await readAll<T>((from, to) => page(part, from, to))));
  return out;
}

function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  if (r.data === null) throw new Error("no_data");
  return r.data;
}

async function readLoads(admin: Admin, org: string, now: Date, loadId: string | null): Promise<LoadRow[]> {
  const base = () => {
    const q = admin.from("loads").select(LOAD_COLUMNS).eq("organization_id", org).is("archived_at", null);
    return loadId === null ? q : q.eq("id", loadId);
  };
  const open = await readAll<LoadRow>((from, to) => base().not("status", "in", "(delivered,cancelled)").order("id").range(from, to));
  const since = new Date(now.getTime() - DELIVERED_LOOKBACK_DAYS * DAY).toISOString();
  const delivered = await readAll<LoadRow>((from, to) =>
    base().eq("status", "delivered").gte("delivered_at", since).in("billing_status", ["not_ready", "missing_paperwork", "ready_to_bill"]).order("id").range(from, to),
  );
  return [...open, ...delivered];
}

/**
 * One room as the rules see it. `loadId` narrows the loads (and what hangs off them) to one; `etas` lets the sweep ask Apple for road times.
 * `companyFiles: false` leaves out company_files, which only the service key reads: the home screen passes it with the
 * signed-in person's own client, so row security decides what that person's snapshot holds (owner decision 714).
 */
export async function readRoomSnapshot(admin: Admin, org: string, now: Date, o: { loadId?: string | null; etas?: boolean; companyFiles?: boolean } = {}): Promise<RoomSnapshot> {
  const loadId = o.loadId ?? null;
  const room = must(await admin.from("organizations").select("timezone").eq("id", org).single<{ timezone: string }>());
  const tz = room.timezone;
  const today = todayIn(tz, now);
  const horizon = addDays(today, Math.max(...EXPIRY_STEPS));

  const loads = await readLoads(admin, org, now, loadId);
  const ids = loads.map((l) => l.id);

  // Independent reads go out together: the home screen waits for this snapshot on every open.
  const stopsRead = readIn<StopRow>(ids, (part, from, to) =>
    admin
      .from("load_stops")
      .select("id, load_id, sequence, stop_type, appointment_start, appointment_end, arrived_at, fcfs, place:places!load_stops_place_fk(city, state, lat, lng, timezone)")
      .eq("organization_id", org)
      .in("load_id", part)
      .order("load_id")
      .order("sequence")
      .range(from, to),
  );
  const docsRead = readIn<DocRow>(ids, (part, from, to) =>
    admin.from("load_documents").select("id, load_id, kind, review_status, archived_at, expires_on").eq("organization_id", org).is("archived_at", null).in("load_id", part).order("id").range(from, to),
  );
  const eventsRead = readIn<{ load_id: string; field: string; to_status: string; occurred_at: string; id: string }>(ids, (part, from, to) =>
    admin.from("load_status_events").select("id, load_id, field, to_status, occurred_at").eq("organization_id", org).eq("field", "status").eq("to_status", "booked").in("load_id", part).order("id").range(from, to),
  );
  const truckIds = [...new Set(loads.map((l) => l.truck_id).filter((x): x is string => x !== null))];
  const positionsRead = readIn<{ id: string; truck_id: string; lat: number; lng: number; located_at: string }>(truckIds, (part, from, to) =>
    admin.from("truck_positions").select("id, truck_id, lat, lng, located_at").eq("organization_id", org).in("truck_id", part).order("id").range(from, to),
  );
  const chargesRead = readAll<{ id: string; load_id: string; created_at: string }>((from, to) => {
    const q = admin.from("load_pending_charges").select("id, load_id, created_at").eq("organization_id", org).eq("status", "pending");
    return (loadId === null ? q : q.eq("load_id", loadId)).order("id").range(from, to);
  });
  const [stops, docs, events, positions, charges] = await Promise.all([stopsRead, docsRead, eventsRead, positionsRead, chargesRead]);

  const group = <T extends { load_id: string }>(rows: readonly T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(r.load_id, [...(m.get(r.load_id) ?? []), r]);
    return m;
  };
  const stopsBy = group(stops);
  const docsBy = group(docs);
  const eventsBy = group(events);
  const positionBy = new Map(positions.map((p) => [p.truck_id, { lat: Number(p.lat), lng: Number(p.lng), recorded_at: p.located_at }]));

  const snapLoads: SnapLoad[] = [];
  for (const l of loads) {
    const snapStops: SnapStop[] = (stopsBy.get(l.id) ?? [])
      .sort((a, b) => a.sequence - b.sequence)
      .map((s) => ({ s, place: placeOf(s) }))
      .map(({ s, place }) => ({
        id: s.id,
        type: s.stop_type,
        appointment_start: s.appointment_start,
        appointment_end: s.appointment_end,
        fcfs: s.fcfs,
        arrived_at: s.arrived_at,
        tz: place?.timezone ?? tz,
        city: place?.city ?? null,
        state: place?.state ?? null,
        lat: place?.lat == null ? null : Number(place.lat),
        lng: place?.lng == null ? null : Number(place.lng),
      }));
    const position = l.truck_id !== null ? (positionBy.get(l.truck_id) ?? null) : null;
    const etas: SnapLoad["etas"] = {};
    const open = l.status !== "delivered" && l.status !== "cancelled";
    const next = snapStops.find((s) => s.arrived_at === null);
    if (o.etas === true && open && next !== undefined && next.appointment_start !== null) {
      etas[next.id] = await roadEtaFor(next.id, { ...next, appointment_start: next.appointment_start, notDispatched: l.status === "booked" || l.status === "assigned" }, position, now);
    }
    snapLoads.push({
      id: l.id,
      number: l.load_number,
      status: l.status,
      billing_status: l.billing_status,
      dispatcher_member_id: l.dispatcher_member_id,
      driver_id: l.driver_id,
      truck_id: l.truck_id,
      booked_at: bookedAt(l, eventsBy.get(l.id) ?? []),
      delivered_at: l.delivered_at,
      stops: snapStops,
      documents: (docsBy.get(l.id) ?? []).map((d) => ({ kind: d.kind, review_status: d.review_status, archived_at: d.archived_at })),
      position,
      etas,
    });
  }

  // A driver on an active load: it ends at its last stop's close; open_loads counts what is queued behind it.
  const drivers: SnapDriver[] = [];
  const byDriver = new Map<string, LoadRow[]>();
  for (const l of loads) {
    if (l.driver_id === null || l.status === "delivered" || l.status === "cancelled") continue;
    byDriver.set(l.driver_id, [...(byDriver.get(l.driver_id) ?? []), l]);
  }
  for (const [driverId, own] of byDriver) {
    const active = own.filter((l) => ACTIVE_STATUSES.includes(l.status));
    const ends = active
      .map((l) => {
        const last = (stopsBy.get(l.id) ?? []).sort((a, b) => a.sequence - b.sequence).at(-1);
        return last ? { l, at: stopDeadline(last.appointment_start, last.appointment_end, placeOf(last)?.timezone ?? tz, last.fcfs) } : null;
      })
      .filter((x): x is { l: LoadRow; at: string } => x !== null)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const current = ends.at(-1);
    if (current) drivers.push({ id: driverId, load_id: current.l.id, next_available_at: current.at, open_loads: own.length });
  }

  const expiring = loadId === null ? await readExpiring(admin, org, horizon, docs, loads, o.companyFiles !== false) : permitsOnly(docs, loads, horizon);
  return { tz, loads: snapLoads, charges, drivers, expiring };
}

function permitsOnly(docs: readonly DocRow[], loads: readonly LoadRow[], horizon: string): SnapExpiry[] {
  const open = new Set(loads.filter((l) => l.status !== "delivered" && l.status !== "cancelled").map((l) => l.id));
  return docs
    .filter((d) => d.kind === "permit" && d.expires_on !== null && d.expires_on <= horizon && open.has(d.load_id))
    .map((d) => ({ type: "permit", id: d.id, label: DOCUMENT_KIND_LABELS.permit, expires_on: d.expires_on!, module: "safety", href: `/loads?id=${d.load_id}`, load_id: d.load_id }));
}

async function readExpiring(admin: Admin, org: string, horizon: string, docs: readonly DocRow[], loads: readonly LoadRow[], withCompanyFiles: boolean): Promise<SnapExpiry[]> {
  const files = !withCompanyFiles
    ? []
    : await readAll<{ id: string; folder_key: CompanyFolderKey; expires_on: string }>((from, to) =>
    admin.from("company_files").select("id, folder_key, expires_on").eq("organization_id", org).is("archived_at", null).not("expires_on", "is", null).lte("expires_on", horizon).order("id").range(from, to),
  );
  const items = await readAll<{ id: string; kind: string; owner_type: ComplianceOwnerType; driver_id: string | null; truck_id: string | null; trailer_id: string | null; expires_on: string }>((from, to) =>
    admin
      .from("compliance_items")
      .select("id, kind, owner_type, driver_id, truck_id, trailer_id, expires_on")
      .eq("organization_id", org)
      .is("archived_at", null)
      .lte("expires_on", horizon)
      .order("id")
      .range(from, to),
  );
  const people = await readAll<{ id: string; cdl_expires_on: string | null; medical_card_expires_on: string | null }>((from, to) =>
    admin
      .from("drivers")
      .select("id, cdl_expires_on, medical_card_expires_on")
      .eq("organization_id", org)
      .is("archived_at", null)
      .neq("status", "terminated")
      .or(`cdl_expires_on.lte.${horizon},medical_card_expires_on.lte.${horizon}`)
      .order("id")
      .range(from, to),
  );
  const out: SnapExpiry[] = [];
  for (const f of files) {
    const owner = folderModule(f.folder_key) === "accounting" ? "accounting" : "safety";
    out.push({ type: "company_file", id: f.id, label: `${folderLabel(f.folder_key)} file`, expires_on: f.expires_on, module: owner, href: `/files?folder=${f.folder_key}` });
  }
  for (const c of items) {
    const ownerId = c.driver_id ?? c.truck_id ?? c.trailer_id;
    // An `other` paper's own title may name anyone; the notice says "Other paper".
    const label = c.kind === "other" ? "Other paper" : paperName(c.kind);
    out.push({ type: "compliance_item", id: c.id, label, expires_on: c.expires_on, module: "safety", href: ownerId ? ownerHref(c.owner_type, ownerId) : "/safety" });
  }
  for (const d of people) {
    if (d.cdl_expires_on !== null && d.cdl_expires_on <= horizon) out.push({ type: "cdl", id: d.id, label: "CDL", expires_on: d.cdl_expires_on, module: "safety", href: `/drivers?id=${d.id}` });
    if (d.medical_card_expires_on !== null && d.medical_card_expires_on <= horizon)
      out.push({ type: "medical_card", id: d.id, label: "Medical card", expires_on: d.medical_card_expires_on, module: "safety", href: `/drivers?id=${d.id}` });
  }
  return [...out, ...permitsOnly(docs, loads, horizon)];
}
