// Settings → Telematics: the pure rules of the screen. Parsing the connection
// form (the token is trimmed and checked, never echoed: safeFormValues leaves
// it out of the refill values), the region shown back from the stored base
// URL, and the sentences for capabilities, ambiguous vehicles, the
// connection's status and a sync that was refused or finished.
//
// Pure: imported by the client components and the server actions alike.

import { errorMessage } from "@/lib/errors/messages";
import { formatDayTime } from "@/lib/format/datetime";
import { formValues } from "@/lib/masterdata/form";
import { SAMSARA_HOSTS } from "./hosts";
import type { AmbiguousVehicle } from "./match";
import type { CapabilityReport, CapabilityState, TelematicsErrorCode, TelematicsProvider } from "./types";
import type { TelematicsConnection } from "@/types/database";

/** Form fields that carry a secret: never put back into a form, a state or a log. */
export const SECRET_FIELDS = ["token"] as const;

export const REGIONS = [
  { value: "us", label: "US", host: SAMSARA_HOSTS[0] },
  { value: "ca", label: "Canada", host: SAMSARA_HOSTS[2] },
  { value: "eu", label: "Europe", host: SAMSARA_HOSTS[1] },
] as const;

export type Region = (typeof REGIONS)[number]["value"];

/** A Samsara token: printable ASCII without spaces (Samsara's tokens are letters, digits and punctuation). */
const TOKEN_RE = /^[\x21-\x7e]+$/;
const TOKEN_MAX = 512;

/** The room's Samsara Video Library link (0052's check): a Samsara cloud page, at most 500 characters. */
const VIDEO_LIBRARY_RE = /^https:\/\/cloud(\.eu|\.ca)?\.samsara\.com\//;
const VIDEO_LIBRARY_MAX = 500;

export type ConnectionInput = {
  provider: TelematicsProvider;
  baseUrl: string | null;
  isEnabled: boolean;
  autoImport: boolean;
  token: string | null;
  /** The unit card's "Request video" opens it; null hides the button. */
  videoLibraryUrl: string | null;
};

function raw(input: FormData | Record<string, string>, key: string): string {
  const v = input instanceof FormData ? input.get(key) : Object.hasOwn(input, key) ? input[key] : undefined;
  return typeof v === "string" ? v : "";
}

/**
 * The connection form: provider, region (Samsara only; stored as its canonical
 * `https://<host>`), Enabled, "Add new vehicles automatically" and the token.
 * The token is trimmed; empty means "keep the saved one" (null). For the
 * simulator, region and token are ignored and the automatic import is off
 * (its vehicles are the room's own trucks). The Video Library link is trimmed,
 * empty is none, and it is Samsara only.
 */
export function parseConnectionForm(
  input: FormData | Record<string, string>,
): { ok: true; value: ConnectionInput } | { ok: false; fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};
  const providerRaw = raw(input, "provider");
  const provider = providerRaw === "samsara" || providerRaw === "simulator" ? providerRaw : null;
  if (!provider) fieldErrors.provider = "invalid";
  const isEnabled = ["on", "true"].includes(raw(input, "is_enabled"));
  const autoImport = provider === "samsara" && ["on", "true"].includes(raw(input, "auto_import"));

  let baseUrl: string | null = null;
  let token: string | null = null;
  let videoLibraryUrl: string | null = null;
  if (provider !== "simulator") {
    const v = raw(input, "video_library_url").trim();
    if (v !== "" && (v.length > VIDEO_LIBRARY_MAX || !VIDEO_LIBRARY_RE.test(v))) fieldErrors.video_library_url = "invalid_video_library_url";
    else videoLibraryUrl = v === "" ? null : v;
    const region = REGIONS.find((r) => r.value === raw(input, "region"));
    if (!region) fieldErrors.region = "invalid_region";
    else baseUrl = `https://${region.host}`;
    const t = raw(input, "token").trim();
    if (t !== "" && (t.length > TOKEN_MAX || !TOKEN_RE.test(t))) fieldErrors.token = "invalid_token";
    else token = t === "" ? null : t;
  }
  if (Object.keys(fieldErrors).length > 0 || !provider) return { ok: false, fieldErrors };
  return { ok: true, value: { provider, baseUrl, isEnabled, autoImport, token, videoLibraryUrl } };
}

/**
 * The version the connection form posts: the room it was opened in and what it
 * showed of the row (provider, base URL, Enabled, and "|auto" while "Add new
 * vehicles automatically" is on), or "none" when there was no
 * row. The room makes two rooms' forms differ even when both rooms have no
 * connection yet or the same provider and region (final review A-I1). Not
 * updated_at: every sync writes the row (claim and finish), so updated_at moves
 * each minute while an admin is still typing.
 */
export function connectionVersion(
  organizationId: string,
  c: { provider: TelematicsProvider; config: { baseUrl?: string } | null; is_enabled: boolean; auto_import?: boolean | null } | null,
): string {
  if (!c) return `${organizationId}|none`;
  return `${organizationId}|${c.provider}|${c.config?.baseUrl ?? ""}|${c.is_enabled ? "on" : "off"}${c.auto_import === true ? "|auto" : ""}`;
}

/** The posted strings to refill the form after a failed save, without any secret field. */
export function safeFormValues(form: FormData): Record<string, string> {
  const out = formValues(form);
  for (const k of SECRET_FIELDS) delete out[k];
  return out;
}

/**
 * The region a stored base URL stands for. Empty is the driver's default host
 * (US). A value that is not exactly a canonical `https://<host>` shows as
 * "custom": read-only, and a save must replace it with a listed region.
 */
export function regionOfBaseUrl(baseUrl: string | undefined | null): Region | "custom" {
  if (!baseUrl) return "us";
  return REGIONS.find((r) => baseUrl === `https://${r.host}`)?.value ?? "custom";
}

function stateText(s: CapabilityState, provider: TelematicsProvider): string {
  switch (s) {
    case "available":
      return "available";
    case "not_licensed":
      // A 403 means either: the plan lacks it, or the token's scopes do (Task 3 carry).
      return provider === "samsara" ? "not licensed, or the token lacks access" : "not licensed";
    case "not_supported":
      return "not available from this provider";
  }
}

/** The test result as lines: vehicle count, truck locations, driver hours. */
export function capabilityLines(r: CapabilityReport, provider: TelematicsProvider): string[] {
  return [
    `${r.vehicles} ${r.vehicles === 1 ? "vehicle" : "vehicles"} found`,
    `Truck locations: ${stateText(r.gps, provider)}`,
    `Driver hours: ${stateText(r.hos, provider)}`,
  ];
}

/** Why a provider vehicle matched no truck although it could have. */
export function ambiguityLabel(v: AmbiguousVehicle): string {
  switch (v.reason) {
    case "duplicate_vehicle_name":
      return `Two vehicles are named ${v.name}`;
    case "duplicate_truck_unit":
      return "More than one truck claims this vehicle";
    case "unit_vin_conflict":
      return "Unit number and VIN point to different trucks";
    case "duplicate_vehicle_vin":
      return "Another vehicle reports the same VIN";
  }
}

/** A sync is late after this long. */
const LATE_MS = 10 * 60_000;

function ago(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 120) return `${min} minutes`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} hours`;
  return `${Math.floor(h / 24)} days`;
}

/** The connection's status line: Off, the last sync, its failure, or how long it has been silent. */
export function connectionStatus(
  c: Pick<TelematicsConnection, "is_enabled" | "last_sync_at" | "last_error_code">,
  now: Date,
  tz: string,
): { tone: "ok" | "warn" | "bad" | "idle"; text: string } {
  if (!c.is_enabled) return { tone: "idle", text: "Off" };
  if (c.last_error_code) return { tone: "bad", text: `Last sync failed: ${errorMessage(`telematics_${c.last_error_code}`)}` };
  if (!c.last_sync_at) return { tone: "idle", text: "Not synced yet" };
  const since = now.getTime() - new Date(c.last_sync_at).getTime();
  if (since > LATE_MS) return { tone: "warn", text: `No sync for ${ago(since)}` };
  return { tone: "ok", text: `Last sync ${formatDayTime(c.last_sync_at, tz, now)}` };
}

/** The connection's claim gate, as the service role reads it after a refused manual claim. */
export type SyncGate = {
  is_enabled: boolean;
  last_error_code: TelematicsErrorCode | null;
  retry_after: string | null;
  sync_started_at: string | null;
};

/** A running sync's lease (claim_telematics_sync). */
const LEASE_MS = 2 * 60_000;

/**
 * The message code for a refused "Sync now", read from the gate the claim
 * checked (the sync report's truth table): no connection; switched off;
 * Samsara's 429 wait (it binds a manual claim only after a 429); a run
 * holding its 2-minute lease; else the 20-second manual cooldown — said as
 * "Tried a moment ago" when the last attempt failed, which is no sync (R-9).
 */
export function syncRefusalCode(g: SyncGate | null, now: Date): string {
  if (!g) return "telematics_not_configured";
  if (!g.is_enabled) return "telematics_disabled";
  if (g.last_error_code === "rate_limited" && g.retry_after && new Date(g.retry_after).getTime() > now.getTime()) return "telematics_wait";
  if (g.sync_started_at && now.getTime() - new Date(g.sync_started_at).getTime() < LEASE_MS) return "telematics_running";
  return g.last_error_code ? "telematics_cooldown_tried" : "telematics_cooldown";
}

/** What "Sync now" returns about a run that held the claim. */
export type SyncRunSummary = { ok: boolean; positions: number; clocks: number; code?: TelematicsErrorCode | "stale_claim" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The line shown after a run: counts, the stored sentence of its error, or that it lost its claim. */
export function syncResultText(r: SyncRunSummary): string {
  if (r.ok) return `Synced: ${plural(r.positions, "truck position", "truck positions")}, ${plural(r.clocks, "driver clock", "driver clocks")}.`;
  return errorMessage(`telematics_${r.code ?? "internal"}`);
}

/** The sentence while the provider asks us to wait (a stored 429, or one this screen met), in `tz`: the reader's display zone. */
export function waitText(untilIso: string, tz: string): string {
  return `Samsara asked us to wait. Try again after ${formatDayTime(untilIso, tz)}.`;
}

/**
 * The line under "Add new vehicles automatically" while it is on: the last
 * check and what it added, its failure, or that none has run yet. Null when
 * the switch is off.
 */
export function autoImportStatus(
  c: Pick<TelematicsConnection, "auto_import" | "auto_import_checked_at" | "auto_import_added" | "auto_import_error_code">,
  now: Date,
  tz: string,
): { tone: "ok" | "bad" | "idle"; text: string } | null {
  if (!c.auto_import) return null;
  if (!c.auto_import_checked_at) return { tone: "idle", text: "Not checked yet" };
  const when = formatDayTime(c.auto_import_checked_at, tz, now);
  if (c.auto_import_error_code) return { tone: "bad", text: `Last check ${when} failed: ${errorMessage(`telematics_${c.auto_import_error_code}`)}` };
  // A check still running (claimed, not finished) has no count yet.
  if (c.auto_import_added === null) return { tone: "idle", text: `Last check ${when}` };
  return { tone: "ok", text: `Last check ${when} · ${plural(c.auto_import_added, "truck", "trucks")} added` };
}
