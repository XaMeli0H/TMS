// A rate confirmation's facts → a load draft (group 3, point 3). Pure. The
// model's answer is untrusted: every value is checked; one that fails is
// dropped and named in `problems`, and the rest still fills the form.
import { dateTextToIso, timeTextToHm } from "@/lib/format/date-text";
import { formatCents, parseDollarsToCents } from "@/lib/format/money";
import { isUsState } from "@/lib/format/us";
import type { ChargeKind } from "@/types/database";
import type { DraftStop, LoadDraft } from "./draft";
import type { PlaceOption } from "./types";
import { MAX_CHARGE_CENTS, TEXT_LIMITS } from "./validate";

/** A live place of the room with its street line, for the address match. */
export type RateConPlace = PlaceOption & { address_line1: string | null };

export interface RateConContext {
  customers: readonly { id: string; name: string; mc_number: string | null }[];
  places: readonly RateConPlace[];
}

export interface RateConFacts {
  brokerName: string | null;
  /** Digits only. */
  brokerMc: string | null;
  draft: LoadDraft;
  problems: string[];
}

const MAX_WEIGHT_LB = 200_000;
const ZIP_RE = /^\d{5}(-\d{4})?$/;
const UNREADABLE = "The document could not be read";

const squash = (s: string) => s.trim().replace(/\s+/g, " ");

/** The rule of place_address_key (migration 0044): lower case, single spaces, trimmed, ZIP first 5. */
export function normalizeAddress(line1: string, city: string, state: string, zip: string): string {
  return [squash(line1).toLowerCase(), squash(city).toLowerCase(), state.trim().toLowerCase(), zip.trim().slice(0, 5)].join("|");
}

/** A company name for matching: lower case, no punctuation, no trailing "inc" or "llc". */
function companyKey(name: string): string {
  return squash(name.toLowerCase().replace(/[^a-z0-9\s]/g, " "))
    .replace(/\s+(inc|llc)$/, "")
    .trim();
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? squash(v) : "");

function emptyFacts(fileName: string, problems: string[]): RateConFacts {
  return { brokerName: null, brokerMc: null, problems, draft: { customer: null, values: {}, charges: [], stops: [], source: { kind: "rate_con", fileName, problems } } };
}

/** A non-negative dollar amount (number or text) → cents, or null. */
function cents(v: unknown): number | null {
  const text = typeof v === "number" ? (Number.isFinite(v) && v >= 0 ? v.toFixed(2) : "") : typeof v === "string" ? v : "";
  const c = parseDollarsToCents(text);
  return c !== null && c > 0 && c <= MAX_CHARGE_CENTS ? c : null;
}

const dollars = (c: number) => formatCents(c).replace("$", "");

/** What an "other" line is called on paper; the first match wins. */
const OTHER_LINES: readonly [RegExp, ChargeKind][] = [
  [/lumper/i, "lumper"],
  [/detention/i, "detention"],
  [/\btonu\b|truck order(ed)? not used/i, "tonu"],
  [/lay[\s-]?over/i, "layover"],
  [/(extra|additional) (stop|pick|drop)|stop[\s-]?off/i, "extra_stop"],
  [/(extra|additional|out[\s-]of[\s-]route) mil/i, "extra_mileage"],
  [/\btarp/i, "tarping"],
  [/driver assist/i, "driver_assist"],
  [/\bpermits?\b/i, "permit"],
];

function chargeKind(kind: unknown, description: string): ChargeKind {
  if (kind === "linehaul" || kind === "fuel_surcharge") return kind;
  return OTHER_LINES.find(([re]) => re.test(description))?.[1] ?? "misc";
}

/** The facts of `output` (the model's JSON) as a draft for the room's lists. */
export function rateConDraft(output: unknown, fileName: string, ctx: RateConContext): RateConFacts {
  if (!isObject(output) || (output.stops !== undefined && !Array.isArray(output.stops)) || (output.rate_lines !== undefined && !Array.isArray(output.rate_lines))) {
    return emptyFacts(fileName, [UNREADABLE]);
  }
  const problems: string[] = [];
  const text = (v: unknown, limit: number, label: string): string => {
    const s = str(v);
    if (s.length <= limit) return s;
    problems.push(`${label} not read`);
    return "";
  };

  // Broker → customer: the MC wins over the name.
  const brokerName = str(output.broker_name) || null;
  const brokerMc = str(output.broker_mc).replace(/\D/g, "") || null;
  const byMc = brokerMc ? ctx.customers.find((c) => (c.mc_number ?? "").replace(/\D/g, "") === brokerMc) : undefined;
  const byName = brokerName ? ctx.customers.find((c) => companyKey(c.name) === companyKey(brokerName)) : undefined;
  const match = byMc ?? byName;
  if (!match && (brokerName || brokerMc)) {
    problems.push(`Broker on the document: ${[brokerName, brokerMc && `MC ${brokerMc}`].filter(Boolean).join(", ")}. Not found in customers`);
  }

  const values: LoadDraft["values"] = {};
  const ref = text(output.load_number, TEXT_LIMITS.customer_ref, "Load number");
  if (ref) values.customer_ref = ref;
  const commodity = text(output.commodity, TEXT_LIMITS.commodity, "Commodity");
  if (commodity) values.commodity = commodity;
  if (output.weight_lb !== undefined) {
    const w = output.weight_lb;
    if (typeof w === "number" && Number.isInteger(w) && w >= 1 && w <= MAX_WEIGHT_LB) values.weight_lb = String(w);
    else problems.push("Weight not read");
  }

  const charges: LoadDraft["charges"] = [];
  const lines = (output.rate_lines ?? []) as unknown[];
  lines.forEach((line, i) => {
    const l = isObject(line) ? line : {};
    const c = cents(l.amount);
    if (c === null) {
      problems.push(`Amount on rate line ${i + 1} not read`);
      return;
    }
    const description = text(l.description, TEXT_LIMITS.description, `Description on rate line ${i + 1}`);
    charges.push({ kind: chargeKind(l.kind, description), amount: dollars(c), description });
  });
  if (lines.length === 0 && output.total_rate !== undefined) {
    const c = cents(output.total_rate);
    if (c === null) problems.push("Total rate not read");
    else charges.push({ kind: "linehaul", amount: dollars(c), description: "" });
  }

  const places = new Map(ctx.places.map((p) => [normalizeAddress(p.address_line1 ?? "", p.city, p.state, p.zip ?? ""), p]));
  const stops: DraftStop[] = ((output.stops ?? []) as unknown[]).map((raw, i) => {
    const s = isObject(raw) ? raw : {};
    const n = i + 1;
    const line1 = str(s.address);
    const city = str(s.city);
    let state = str(s.state).toUpperCase();
    if (state && !isUsState(state)) {
      problems.push(`State on stop ${n} not read`);
      state = "";
    }
    let zip = str(s.zip);
    if (zip && !ZIP_RE.test(zip)) {
      problems.push(`ZIP on stop ${n} not read`);
      zip = "";
    }
    const found = line1 && city && state && zip ? places.get(normalizeAddress(line1, city, state, zip)) : undefined;
    const address = [line1, city, [state, zip.slice(0, 5)].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    if (!found && address) problems.push(`Place of stop ${n} not found. Pick it from the address search`);

    const rawDate = str(s.date);
    const date = rawDate && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(rawDate) ? (dateTextToIso(rawDate) ?? "") : "";
    if (rawDate && !date) problems.push(`Date on stop ${n} not read`);
    const time = (v: unknown): string | null => {
      const t = str(v);
      if (!t) return "";
      const hm = timeTextToHm(t);
      return hm ? hm : null;
    };
    const start = time(s.start_time);
    const end = time(s.end_time);
    if (start === null || end === null) problems.push(`Time on stop ${n} not read`);
    if (date && start === "") problems.push(`Stop ${n} is on ${rawDate} with no time printed`);
    const at = (hm: string | null) => (date && hm ? `${date}T${hm}` : "");
    const startLocal = at(start);

    return {
      stop_type: s.type === "delivery" ? "delivery" : "pickup",
      place: found ? { id: found.id, name: found.name, city: found.city, state: found.state, zip: found.zip, timezone: found.timezone, lat: found.lat, lng: found.lng, is_banned: found.is_banned } : null,
      fcfs: s.fcfs === true,
      start_local: startLocal,
      end_local: startLocal ? at(end) : "",
      reference: text(s.reference, TEXT_LIMITS.reference, `Reference on stop ${n}`),
      notes: text(s.notes, TEXT_LIMITS.stop_notes, `Notes on stop ${n}`),
      address_query: found ? "" : address,
    };
  });

  return {
    brokerName,
    brokerMc,
    problems,
    draft: { customer: match ? { id: match.id, name: match.name } : null, values, charges, stops, source: { kind: "rate_con", fileName, problems } },
  };
}
