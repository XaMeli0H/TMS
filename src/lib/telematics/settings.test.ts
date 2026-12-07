// The settings screen's pure rules: parsing the connection form (the token is
// trimmed, kept out of the refill values), the region shown back from the
// stored base URL, and the sentences of capabilities, ambiguity, status and
// refused syncs.
import { errorMessage } from "@/lib/errors/messages";
import {
  autoImportStatus,
  ambiguityLabel,
  capabilityLines,
  connectionStatus,
  connectionVersion,
  parseConnectionForm,
  regionOfBaseUrl,
  safeFormValues,
  SECRET_FIELDS,
  syncRefusalCode,
  syncResultText,
  waitText,
} from "./settings";

// Integration of fix wave W2: a dated time omits the year only in the current year, so the clock is
// frozen (the 2026 expectations would read "…/26" from 2027 on).
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-14T18:00:00Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

describe("the brief's cases", () => {
  it("parses, keeps the token out of the values and words capabilities, ambiguity and status", () => {
    expect(parseConnectionForm({ provider: "samsara", region: "eu", token: "  abc123  ", is_enabled: "on" })).toEqual({
      ok: true,
      value: { provider: "samsara", baseUrl: "https://api.eu.samsara.com", isEnabled: true, autoImport: false, token: "abc123", videoLibraryUrl: null },
    });
    expect(parseConnectionForm({ provider: "samsara", region: "us", token: "" })).toMatchObject({ ok: true, value: { token: null, isEnabled: false } });
    expect(parseConnectionForm({ provider: "geotab", region: "mars", token: "a b" })).toEqual({
      ok: false,
      fieldErrors: { provider: "invalid", region: "invalid_region", token: "invalid_token" },
    });
    const fd = new FormData();
    fd.set("provider", "samsara");
    fd.set("token", "tok-123");
    expect(safeFormValues(fd)).toEqual({ provider: "samsara" });
    expect(capabilityLines({ vehicles: 12, gps: "available", hos: "not_licensed" }, "samsara")).toEqual([
      "12 vehicles found",
      "Truck locations: available",
      "Driver hours: not licensed, or the token lacks access",
    ]);
    for (const reason of ["duplicate_vehicle_name", "duplicate_truck_unit", "unit_vin_conflict", "duplicate_vehicle_vin"] as const)
      expect(ambiguityLabel({ externalId: "s", name: "1044", reason, truckIds: [] })).not.toBe("");
    const NOW = new Date("2026-11-14T20:10:00Z");
    expect(connectionStatus({ is_enabled: true, last_sync_at: "2026-11-14T20:02:00Z", last_error_code: "auth" }, NOW, "America/Chicago")).toEqual({
      tone: "bad",
      text: "Last sync failed: Samsara did not accept the token. Create a new read-only API token and paste it here.",
    });
  });
});

describe("parseConnectionForm", () => {
  it("maps each region to its canonical host and the simulator to no base URL", () => {
    const base = (region: string) => {
      const r = parseConnectionForm({ provider: "samsara", region });
      return r.ok ? r.value.baseUrl : null;
    };
    expect(base("us")).toBe("https://api.samsara.com");
    expect(base("ca")).toBe("https://api.ca.samsara.com");
    expect(base("eu")).toBe("https://api.eu.samsara.com");
    expect(parseConnectionForm({ provider: "simulator", region: "mars", token: "x y" })).toEqual({
      ok: true,
      value: { provider: "simulator", baseUrl: null, isEnabled: false, autoImport: false, token: null, videoLibraryUrl: null },
    });
  });

  it("refuses a custom or missing region for Samsara: it must be replaced by a listed one", () => {
    for (const region of ["", "custom", "US", "https://api.samsara.com", "api.samsara.com"])
      expect(parseConnectionForm({ provider: "samsara", region })).toEqual({ ok: false, fieldErrors: { region: "invalid_region" } });
  });

  it("trims the token and refuses inner whitespace, control characters and over 512 characters", () => {
    const tok = (token: string) => parseConnectionForm({ provider: "samsara", region: "us", token });
    expect(tok("\t samsara_api_ABC.def-123 \n")).toMatchObject({ ok: true, value: { token: "samsara_api_ABC.def-123" } });
    expect(tok("   ")).toMatchObject({ ok: true, value: { token: null } });
    expect(tok("x".repeat(512))).toMatchObject({ ok: true });
    for (const bad of ["x".repeat(513), "ab\ncd", "ab\u0000cd", "ab​cd", "ab cd", "ab\u007fcd", "ab\tcd"])
      expect(tok(bad)).toEqual({ ok: false, fieldErrors: { token: "invalid_token" } });
  });

  it("never puts the token, or anything derived from it, into an error", () => {
    const r = parseConnectionForm({ provider: "samsara", region: "mars", token: "tok-123 secret" });
    expect(JSON.stringify(r)).not.toMatch(/tok-123|secret|14/);
  });

  it("reads a FormData the same way, and Enabled from on or true", () => {
    const fd = new FormData();
    fd.set("provider", "samsara");
    fd.set("region", "ca");
    fd.set("is_enabled", "true");
    expect(parseConnectionForm(fd)).toEqual({ ok: true, value: { provider: "samsara", baseUrl: "https://api.ca.samsara.com", isEnabled: true, autoImport: false, token: null, videoLibraryUrl: null } });
  });
});

describe("the video library link (0052)", () => {
  const parse = (video_library_url: string, provider = "samsara") => parseConnectionForm({ provider, region: "us", video_library_url });
  it("keeps a Samsara cloud link (US, EU, Canada), trimmed; empty is no link", () => {
    expect(parse("  https://cloud.eu.samsara.com/o/123/fleet/video_library  ")).toMatchObject({ ok: true, value: { videoLibraryUrl: "https://cloud.eu.samsara.com/o/123/fleet/video_library" } });
    expect(parse("https://cloud.samsara.com/o/1/fleet/video_library")).toMatchObject({ ok: true, value: { videoLibraryUrl: "https://cloud.samsara.com/o/1/fleet/video_library" } });
    expect(parse("https://cloud.ca.samsara.com/o/1/x")).toMatchObject({ ok: true });
    expect(parse("   ")).toMatchObject({ ok: true, value: { videoLibraryUrl: null } });
  });
  it("refuses any other address, plain http and links over 500 characters", () => {
    for (const bad of ["https://evil.example/samsara.com/", "http://cloud.samsara.com/x", "https://cloud.samsara.com.evil.example/", "https://cloud.samsara.com/" + "a".repeat(475)]) {
      expect(parse(bad)).toEqual({ ok: false, fieldErrors: { video_library_url: "invalid_video_library_url" } });
    }
  });
  it("has no link for the simulator", () => {
    expect(parse("https://cloud.samsara.com/x", "simulator")).toMatchObject({ ok: true, value: { videoLibraryUrl: null } });
  });
  it("words the refusal", () => {
    expect(errorMessage("invalid_video_library_url")).toBe("Paste the Video Library link from cloud.samsara.com.");
  });
});

describe("safeFormValues", () => {
  it("leaves out every secret field and Next's own fields", () => {
    expect(SECRET_FIELDS).toEqual(["token"]);
    const fd = new FormData();
    fd.set("provider", "samsara");
    fd.set("region", "us");
    fd.set("token", "tok-123");
    fd.set("$ACTION_ID_abc", "");
    const v = safeFormValues(fd);
    expect(v).toEqual({ provider: "samsara", region: "us" });
    expect(Object.hasOwn(v, "token")).toBe(false);
  });
});

describe("connectionVersion", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";
  it("is the room and what the form showed (provider, base URL, Enabled), never updated_at", () => {
    expect(connectionVersion(A, null)).toBe(`${A}|none`);
    expect(connectionVersion(A, { provider: "samsara", config: { baseUrl: "https://api.eu.samsara.com" }, is_enabled: true })).toBe(`${A}|samsara|https://api.eu.samsara.com|on`);
    expect(connectionVersion(A, { provider: "simulator", config: {}, is_enabled: false })).toBe(`${A}|simulator||off`);
    expect(connectionVersion(A, { provider: "simulator", config: null, is_enabled: false })).toBe(`${A}|simulator||off`);
  });

  it("differs between two rooms with no connection or the same one (final review A-I1)", () => {
    expect(connectionVersion(A, null)).not.toBe(connectionVersion(B, null));
    const same = { provider: "samsara" as const, config: { baseUrl: "https://api.samsara.com" }, is_enabled: true };
    expect(connectionVersion(A, same)).not.toBe(connectionVersion(B, same));
  });
});

describe("regionOfBaseUrl", () => {
  it("shows the region back from a canonical stored URL; empty is the default (US) host; anything else is custom", () => {
    expect(regionOfBaseUrl("https://api.samsara.com")).toBe("us");
    expect(regionOfBaseUrl("https://api.eu.samsara.com")).toBe("eu");
    expect(regionOfBaseUrl("https://api.ca.samsara.com")).toBe("ca");
    expect(regionOfBaseUrl("")).toBe("us");
    expect(regionOfBaseUrl(undefined)).toBe("us");
    expect(regionOfBaseUrl("https://API.samsara.com/")).toBe("custom");
    expect(regionOfBaseUrl("https://evil.example")).toBe("custom");
  });
});

describe("capabilityLines", () => {
  it("words every state and the count", () => {
    expect(capabilityLines({ vehicles: 1, gps: "available", hos: "not_supported" }, "simulator")).toEqual([
      "1 vehicle found",
      "Truck locations: available",
      "Driver hours: not available from this provider",
    ]);
    expect(capabilityLines({ vehicles: 0, gps: "not_licensed", hos: "available" }, "samsara")).toEqual([
      "0 vehicles found",
      "Truck locations: not licensed, or the token lacks access",
      "Driver hours: available",
    ]);
  });
});

describe("ambiguityLabel", () => {
  it("has the brief's sentence for each reason", () => {
    const v = (reason: Parameters<typeof ambiguityLabel>[0]["reason"]) => ambiguityLabel({ externalId: "s", name: "1044", reason, truckIds: [] });
    expect(v("duplicate_vehicle_name")).toBe("Two vehicles are named 1044");
    expect(v("duplicate_truck_unit")).toBe("More than one truck claims this vehicle");
    expect(v("unit_vin_conflict")).toBe("Unit number and VIN point to different trucks");
    expect(v("duplicate_vehicle_vin")).toBe("Another vehicle reports the same VIN");
  });
});

describe("connectionStatus", () => {
  const NOW = new Date("2026-11-14T20:10:00Z");
  const tz = "America/Chicago";
  it("is Off when disabled, whatever else is stored", () => {
    expect(connectionStatus({ is_enabled: false, last_sync_at: "2026-11-14T20:09:00Z", last_error_code: "auth" }, NOW, tz)).toEqual({ tone: "idle", text: "Off" });
  });
  it("shows the last sync in the room's zone", () => {
    expect(connectionStatus({ is_enabled: true, last_sync_at: "2026-11-14T20:02:00Z", last_error_code: null }, NOW, tz)).toEqual({ tone: "ok", text: "Last sync Sat 11/14 2:02 PM" });
  });
  it("warns after more than 10 minutes without a sync", () => {
    expect(connectionStatus({ is_enabled: true, last_sync_at: "2026-11-14T19:55:00Z", last_error_code: null }, NOW, tz)).toEqual({ tone: "warn", text: "No sync for 15 minutes" });
    expect(connectionStatus({ is_enabled: true, last_sync_at: "2026-11-14T20:00:00Z", last_error_code: null }, NOW, tz).tone).toBe("ok");
    expect(connectionStatus({ is_enabled: true, last_sync_at: "2026-11-14T16:10:00Z", last_error_code: null }, NOW, tz).text).toBe("No sync for 4 hours");
    expect(connectionStatus({ is_enabled: true, last_sync_at: "2026-11-11T20:10:00Z", last_error_code: null }, NOW, tz).text).toBe("No sync for 3 days");
  });
  it("says when no sync has run yet", () => {
    expect(connectionStatus({ is_enabled: true, last_sync_at: null, last_error_code: null }, NOW, tz)).toEqual({ tone: "idle", text: "Not synced yet" });
  });
});

describe("syncRefusalCode (why a manual claim was refused)", () => {
  const NOW = new Date("2026-11-14T20:10:00Z");
  const row = { is_enabled: true, last_error_code: null, retry_after: null, sync_started_at: null };
  it("names each case of the truth table, and each has its sentence", () => {
    expect(syncRefusalCode(null, NOW)).toBe("telematics_not_configured");
    expect(syncRefusalCode({ ...row, is_enabled: false }, NOW)).toBe("telematics_disabled");
    expect(syncRefusalCode({ ...row, last_error_code: "rate_limited", retry_after: "2026-11-14T20:11:00Z" }, NOW)).toBe("telematics_wait");
    // A pending wait binds a manual claim only after a 429.
    // After a failed attempt the cooldown does not claim a sync happened (R-9).
    expect(syncRefusalCode({ ...row, last_error_code: "auth", retry_after: "2026-11-14T20:20:00Z" }, NOW)).toBe("telematics_cooldown_tried");
    expect(syncRefusalCode({ ...row, last_error_code: "rate_limited", retry_after: "2026-11-14T20:09:00Z" }, NOW)).toBe("telematics_cooldown_tried");
    expect(errorMessage("telematics_cooldown_tried")).toBe("Tried a moment ago. Try again in a few seconds.");
    expect(syncRefusalCode({ ...row, sync_started_at: "2026-11-14T20:09:00Z" }, NOW)).toBe("telematics_running");
    // An abandoned lease (over 2 minutes) no longer holds the room: the cooldown is the reason.
    expect(syncRefusalCode({ ...row, sync_started_at: "2026-11-14T20:07:00Z" }, NOW)).toBe("telematics_cooldown");
    expect(syncRefusalCode(row, NOW)).toBe("telematics_cooldown");
    expect(errorMessage("telematics_cooldown")).toBe("Synced a moment ago. Try again in a few seconds.");
    expect(errorMessage("telematics_wait")).toBe("Samsara asked us to wait. Try again later.");
    for (const c of ["telematics_not_configured", "telematics_disabled", "telematics_running", "telematics_stale_claim"])
      expect(errorMessage(c)).not.toBe(errorMessage("no_such_code"));
  });
});

describe("syncResultText", () => {
  it("words a finished run, a failed run (the stored sentence) and a run that lost its claim", () => {
    expect(syncResultText({ ok: true, positions: 3, clocks: 1 })).toBe("Synced: 3 truck positions, 1 driver clock.");
    expect(syncResultText({ ok: true, positions: 1, clocks: 0 })).toBe("Synced: 1 truck position, 0 driver clocks.");
    expect(syncResultText({ ok: false, positions: 0, clocks: 0, code: "auth" })).toBe(errorMessage("telematics_auth"));
    expect(syncResultText({ ok: false, positions: 0, clocks: 0, code: "stale_claim" })).toBe(errorMessage("telematics_stale_claim"));
    expect(syncResultText({ ok: false, positions: 0, clocks: 0 })).toBe(errorMessage("telematics_internal"));
  });
});

describe("waitText (fix round 1, ruling 1)", () => {
  it("says until when, in the room's zone", () => {
    expect(waitText("2026-11-14T20:05:00.000Z", "America/Chicago")).toBe("Samsara asked us to wait. Try again after Sat 11/14 2:05 PM.");
    expect(waitText("2026-11-14T20:05:00.000Z", "America/New_York")).toBe("Samsara asked us to wait. Try again after Sat 11/14 3:05 PM.");
  });
});

describe("Add new vehicles automatically", () => {
  it("is parsed for Samsara only (the simulator's vehicles are the room's own trucks)", () => {
    expect(parseConnectionForm({ provider: "samsara", region: "us", auto_import: "on" })).toMatchObject({ ok: true, value: { autoImport: true } });
    expect(parseConnectionForm({ provider: "samsara", region: "us" })).toMatchObject({ ok: true, value: { autoImport: false } });
    expect(parseConnectionForm({ provider: "simulator", auto_import: "on" })).toMatchObject({ ok: true, value: { autoImport: false } });
  });

  it("is part of the form's version only while on, so older versions stay the same", () => {
    const c = { provider: "samsara" as const, config: {}, is_enabled: true };
    expect(connectionVersion("r", c)).toBe("r|samsara||on");
    expect(connectionVersion("r", { ...c, auto_import: false })).toBe("r|samsara||on");
    expect(connectionVersion("r", { ...c, auto_import: true })).toBe("r|samsara||on|auto");
  });

  it("words the last check: none yet, running, added, failed; nothing while off", () => {
    const now = new Date("2026-11-14T18:00:00Z");
    const off = { auto_import: false, auto_import_checked_at: null, auto_import_added: null, auto_import_error_code: null };
    expect(autoImportStatus(off, now, "America/Chicago")).toBeNull();
    const on = { ...off, auto_import: true };
    expect(autoImportStatus(on, now, "America/Chicago")).toEqual({ tone: "idle", text: "Not checked yet" });
    const at = "2026-11-14T17:50:00Z";
    expect(autoImportStatus({ ...on, auto_import_checked_at: at }, now, "America/Chicago")?.text).toMatch(/^Last check \S.*$/);
    expect(autoImportStatus({ ...on, auto_import_checked_at: at, auto_import_added: 1 }, now, "America/Chicago")?.text).toMatch(/ · 1 truck added$/);
    expect(autoImportStatus({ ...on, auto_import_checked_at: at, auto_import_added: 0 }, now, "America/Chicago")).toMatchObject({ tone: "ok", text: expect.stringMatching(/ · 0 trucks added$/) });
    const failed = autoImportStatus({ ...on, auto_import_checked_at: at, auto_import_added: 0, auto_import_error_code: "auth" }, now, "America/Chicago");
    expect(failed).toMatchObject({ tone: "bad" });
    expect(failed?.text).toContain(`failed: ${errorMessage("telematics_auth")}`);
  });
});
