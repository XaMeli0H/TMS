// A load draft (group 3, points 3 and 5): what a new load form starts from
// when it is not empty — a copy of an existing load ("Duplicate") or the facts
// read from a rate confirmation. Pure: the dialog builds it on the server and
// the client form turns it into its model.
import { formatCents } from "@/lib/format/money";
import type { ChargeKind, StopType } from "@/types/database";
import { initialLoadFormModel, type LoadFormModel } from "./form-model";
import type { LoadDetail, LoadFormOptions, PlaceOption } from "./types";

export interface DraftStop {
  stop_type: StopType;
  place: PlaceOption | null;
  fcfs: boolean;
  /** "YYYY-MM-DDTHH:mm" in the place's zone, or "". */
  start_local: string;
  end_local: string;
  reference: string;
  notes: string;
  /** The address as read, for the place search when `place` is null. */
  address_query: string;
}

export type DraftField = "customer_ref" | "load_type" | "dispatcher_member_id" | "sales_rep_member_id" | "commodity" | "weight_lb" | "notes";

export interface LoadDraft {
  customer: { id: string; name: string } | null;
  /** Defaults of the form's plain inputs. */
  values: Partial<Record<DraftField, string>>;
  charges: { kind: ChargeKind; amount: string; description: string }[];
  stops: DraftStop[];
  source: { kind: "copy"; loadNumber: string } | { kind: "rate_con"; fileName: string; problems: string[] };
}

const dollars = (cents: number) => formatCents(cents).replace("$", "");

/** A copy of `d` for a new load: the customer, terms, charges and stops repeat; the reference, crew, dates and miles do not. */
export function duplicateDraft(d: LoadDetail): LoadDraft {
  const l = d.load;
  const values: LoadDraft["values"] = { load_type: l.load_type };
  if (l.dispatcher_member_id) values.dispatcher_member_id = l.dispatcher_member_id;
  if (l.sales_rep_member_id) values.sales_rep_member_id = l.sales_rep_member_id;
  if (l.commodity) values.commodity = l.commodity;
  if (l.weight_lb !== null) values.weight_lb = String(l.weight_lb);
  if (l.notes) values.notes = l.notes;
  return {
    customer: { id: l.customer_id, name: l.customer_name },
    values,
    charges: [...d.charges].sort((a, b) => a.sequence - b.sequence).map((c) => ({ kind: c.kind, amount: dollars(c.amount_cents), description: c.description ?? "" })),
    stops: [...d.stops]
      .sort((a, b) => a.sequence - b.sequence)
      .map((s) => ({
        stop_type: s.stop_type,
        place: { id: s.place_id, name: s.place_name, city: s.place_city, state: s.place_state, zip: null, timezone: s.place_timezone, lat: s.place_lat, lng: s.place_lng, is_banned: s.place_is_banned },
        fcfs: s.fcfs === true,
        start_local: "",
        end_local: "",
        reference: s.reference ?? "",
        notes: s.notes ?? "",
        address_query: "",
      })),
    source: { kind: "copy", loadNumber: l.load_number },
  };
}

/** The form's state for a new load that starts from `draft`: rows without ids, nothing locked, miles left to the estimate. */
export function draftLoadFormModel(o: LoadFormOptions, draft: LoadDraft): LoadFormModel {
  const v: Record<string, string> = {};
  if (draft.customer) v.customer_id = draft.customer.id;
  draft.stops.forEach((s, i) => {
    const k = `stops.${i}`;
    v[`${k}.stop_type`] = s.stop_type;
    v[`${k}.place_id`] = s.place?.id ?? "";
    v[`${k}.fcfs`] = s.fcfs ? "1" : "0";
    v[`${k}.start_local`] = s.start_local;
    v[`${k}.end_local`] = s.end_local;
    v[`${k}.reference`] = s.reference;
    v[`${k}.notes`] = s.notes;
  });
  draft.charges.forEach((c, i) => {
    v[`charges.${i}.kind`] = c.kind;
    v[`charges.${i}.amount`] = c.amount;
    v[`charges.${i}.description`] = c.description;
  });
  const places = draft.stops.flatMap((s) => (s.place ? [s.place] : []));
  const m = initialLoadFormModel(o, null, v, places, draft.customer ? [draft.customer] : []);
  return { ...m, stops: m.stops.map((s, i) => (draft.stops[i]?.address_query && !s.place ? { ...s, address_query: draft.stops[i].address_query } : s)) };
}
