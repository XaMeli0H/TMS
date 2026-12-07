// The telematics settings actions against an in-memory stand-in for the user's
// Supabase client, with the guard, the token layer, the provider probe, the
// sync and the audit mocked. What is proved: the guard runs before the form is
// read; the room is the session's; the token goes only to putRoomToken and
// never comes back (state, audit, other calls, console); the order row →
// token → reset → audit; a stale form writes nothing; refused syncs get their
// own sentence; a truck id of another room, or an extra field, is refused.
import { errorMessage } from "@/lib/errors/messages";
import { ActionError } from "./action-error";

const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER_ROOM = "22222222-2222-4222-8222-222222222222";
const CONN = "33333333-3333-4333-8333-333333333333";
const TRUCK = "44444444-4444-4444-8444-444444444444";
const TRUCK_2 = "55555555-5555-4555-8555-555555555555";
const FOREIGN_TRUCK = "66666666-6666-4666-8666-666666666666";
const V1 = "2026-11-14T12:00:00.123456+00:00";
const TOKEN = "tok-123";
/** connectionVersion of the room row as the page showed it. */
const VER = `${ROOM}|samsara|https://api.samsara.com|on`;
/** connectionVersion of the room without a connection. */
const NONE = `${ROOM}|none`;

type Row = Record<string, unknown>;
type PgError = { code?: string; message: string };

const db: Record<string, Row[]> = {};
/** Every step that writes, in order: "insert:<table>", "update:<table>", "token", "reset", "audit". */
const order: string[] = [];
/** Every argument any fake received, to grep for the token. */
const seen: unknown[] = [];
let version = 0;
let insertError: PgError | null = null;
/** Per-row insert failure (a unique violation of one truck, say); null lets the row in. */
let insertHook: ((table: string, row: Row) => PgError | null) | null = null;
/** Runs once after the next single-row read: another tab committing between the action's read and its write. */
let afterRead: (() => void) | null = null;
/** Each of the next N connection reads is followed by a sync writing the row (updated_at only). */
let syncBumps = 0;

function nextVersion(): string {
  version += 1;
  return `2026-11-14T13:00:${String(version).padStart(2, "0")}.000000+00:00`;
}

function from(table: string) {
  const filters: [string, unknown][] = [];
  let op: "select" | "update" | "insert" = "select";
  let patch: Row = {};
  const run = (): { data: Row[] | null; error: PgError | null } => {
    seen.push({ table, op, patch, filters });
    const rows = (db[table] ??= []);
    if (op === "insert") {
      if (insertError) return { data: null, error: insertError };
      const hooked = insertHook?.(table, patch);
      if (hooked) return { data: null, error: hooked };
      if (table === "telematics_connections" && rows.some((r) => r.organization_id === patch.organization_id))
        return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "telematics_connections_organization_id_key"' } };
      const row = { id: table === "trucks" ? `77777777-7777-4777-8777-${String(rows.length).padStart(12, "0")}` : CONN, ...patch, created_at: V1, updated_at: nextVersion() };
      rows.push(row);
      order.push(`insert:${table}`);
      return { data: [{ ...row }], error: null };
    }
    const hit = rows.filter((r) => filters.every(([k, v]) => (r[k] ?? null) === v));
    if (op === "update") {
      if (table === "trucks" && "external_vehicle_id" in patch && patch.external_vehicle_id !== null) {
        const taken = rows.some((r) => r.organization_id === hit[0]?.organization_id && r.id !== hit[0]?.id && r.external_vehicle_id === patch.external_vehicle_id);
        if (taken) return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "trucks_external_vehicle_id_active_key"' } };
      }
      for (const r of hit) Object.assign(r, patch, { updated_at: nextVersion() });
      if (hit.length > 0) order.push(`update:${table}`);
    }
    return { data: hit.map((r) => ({ ...r })), error: null };
  };
  const b = {
    select: () => b,
    eq: (k: string, v: unknown) => (filters.push([k, v]), b),
    is: (k: string, v: unknown) => (filters.push([k, v]), b),
    update: (p: Row) => ((op = "update"), (patch = p), b),
    insert: (p: Row) => ((op = "insert"), (patch = p), b),
    maybeSingle: async () => {
      const r = run();
      const hook = afterRead;
      afterRead = null;
      hook?.();
      if (table === "telematics_connections" && syncBumps > 0) {
        syncBumps -= 1;
        Object.assign(db.telematics_connections[0], { updated_at: nextVersion() });
      }
      return { data: r.data?.[0] ?? null, error: r.error };
    },
    single: async () => {
      const r = run();
      return { data: r.data?.[0] ?? null, error: r.error };
    },
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
  };
  return b;
}

const session = {
  userId: "u1",
  isPlatformAdmin: false,
  organization: { id: ROOM, name: "Test Freight", timezone: "America/Chicago" },
  timezone: "America/Chicago",
};
const assertModule = vi.fn<(...a: unknown[]) => Promise<typeof session>>(async () => session);
const putRoomToken = vi.fn<(...a: unknown[]) => Promise<void>>(async () => void order.push("token"));
const resetSyncState = vi.fn<(...a: unknown[]) => Promise<void>>(async () => void order.push("reset"));
const saveCapabilities = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined);
const restartPositionsFeed = vi.fn<(...a: unknown[]) => Promise<void>>(async () => void order.push("restart"));
const getMatchSummary = vi.fn();
const hasModuleAccess = vi.fn<(...a: unknown[]) => boolean>(() => true);
const recordAuditEvent = vi.fn<(...a: unknown[]) => Promise<void>>(async () => void order.push("audit"));
const hasRoomToken = vi.fn<(...a: unknown[]) => Promise<boolean>>(async () => true);
const probeRoomConnection = vi.fn();
const readSyncGate = vi.fn();
const syncRoomNow = vi.fn();
const revalidatePath = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("@/lib/auth/guards", () => ({ assertModule: (...a: unknown[]) => assertModule(...a) }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (...a: unknown[]) => (seen.push(a), recordAuditEvent(...a)) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from }) }));
vi.mock("@/lib/telematics/secrets", () => ({
  putRoomToken: (...a: unknown[]) => putRoomToken(...a),
  resetSyncState: (...a: unknown[]) => (seen.push(a), resetSyncState(...a)),
  saveCapabilities: (...a: unknown[]) => (seen.push(a), saveCapabilities(...a)),
  restartPositionsFeed: (...a: unknown[]) => (seen.push(a), restartPositionsFeed(...a)),
  hasRoomToken: (...a: unknown[]) => hasRoomToken(...a),
  readRoomToken: async () => {
    throw new Error("the actions never read the token");
  },
}));
const clearRoom = vi.fn();
vi.mock("@/lib/telematics/screen-cache", () => ({ clearRoom: (...a: unknown[]) => (order.push("clear"), clearRoom(...a)) }));
vi.mock("@/lib/telematics/queries", () => ({
  probeRoomConnection: (...a: unknown[]) => (seen.push(a), probeRoomConnection(...a)),
  readSyncGate: (...a: unknown[]) => (seen.push(a), readSyncGate(...a)),
  getMatchSummary: (...a: unknown[]) => (seen.push(a), getMatchSummary(...a)),
}));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: (...a: unknown[]) => hasModuleAccess(...a) }));
vi.mock("@/lib/telematics/sync-server", () => ({ syncRoomNow: (...a: unknown[]) => (seen.push(a), syncRoomNow(...a)) }));

import { addTrucksFromProvider, removeTelematicsToken, saveTelematicsConnection, setTruckExternalId, syncTelematicsNow, testTelematicsConnection } from "./telematics";

/** A posted form; it carries the session's room unless `room_id` is given (null leaves it out). */
function form(fields: Record<string, string | null>): FormData {
  const fd = new FormData();
  if (!("room_id" in fields)) fd.set("room_id", ROOM);
  for (const [k, v] of Object.entries(fields)) if (v !== null) fd.set(k, v);
  return fd;
}

function connection(over: Row = {}): Row {
  return { id: CONN, organization_id: ROOM, provider: "samsara", config: { baseUrl: "https://api.samsara.com" }, is_enabled: true, auto_import: false, created_at: V1, updated_at: V1, ...over };
}

const consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k];
  order.length = 0;
  seen.length = 0;
  version = 0;
  insertError = null;
  insertHook = null;
  afterRead = null;
  syncBumps = 0;
  for (const f of [clearRoom, assertModule, putRoomToken, resetSyncState, saveCapabilities, recordAuditEvent, probeRoomConnection, readSyncGate, syncRoomNow, revalidatePath]) f.mockClear();
  restartPositionsFeed.mockReset();
  restartPositionsFeed.mockImplementation(async () => void order.push("restart"));
  getMatchSummary.mockReset();
  hasModuleAccess.mockReset();
  hasModuleAccess.mockImplementation(() => true);
  assertModule.mockImplementation(async () => session);
  putRoomToken.mockImplementation(async () => void order.push("token"));
  resetSyncState.mockImplementation(async () => void order.push("reset"));
  recordAuditEvent.mockImplementation(async () => void order.push("audit"));
  hasRoomToken.mockReset();
  hasRoomToken.mockImplementation(async () => true);
  db.telematics_connections = [connection(), connection({ id: "c2", organization_id: OTHER_ROOM, updated_at: V1 })];
  db.trucks = [
    { id: TRUCK, organization_id: ROOM, unit_number: "1041", external_vehicle_id: null, archived_at: null, updated_at: V1 },
    { id: TRUCK_2, organization_id: ROOM, unit_number: "1042", external_vehicle_id: "281474977000002", archived_at: null, updated_at: V1 },
    { id: FOREIGN_TRUCK, organization_id: OTHER_ROOM, unit_number: "9", external_vehicle_id: null, archived_at: null, updated_at: V1 },
  ];
  consoleSpies.length = 0;
  for (const m of ["log", "info", "warn", "error", "debug"] as const) consoleSpies.push(vi.spyOn(console, m).mockImplementation(() => undefined));
});

afterEach(() => {
  for (const s of consoleSpies) s.mockRestore();
});

/** Every argument any fake or console received, and the action's result, as one text. */
function everything(result: unknown): string {
  const consoleArgs = consoleSpies.flatMap((s) => s.mock.calls);
  const callArgs = [assertModule, resetSyncState, saveCapabilities, recordAuditEvent, probeRoomConnection, readSyncGate, syncRoomNow, revalidatePath].flatMap((f) => f.mock.calls);
  return JSON.stringify([result, seen, consoleArgs, callArgs, db]);
}

function untouchableForm(): { fd: FormData; touched: () => boolean } {
  let touched = false;
  const fd = new Proxy(new FormData(), {
    get(target, prop) {
      touched = true;
      const v = Reflect.get(target, prop);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  return { fd, touched: () => touched };
}

describe("guard", () => {
  it("refuses a member without admin before reading the form", async () => {
    assertModule.mockImplementation(async () => {
      throw new ActionError("forbidden");
    });
    for (const call of [
      (fd: FormData) => saveTelematicsConnection({}, fd),
      () => testTelematicsConnection(ROOM),
      (fd: FormData) => setTruckExternalId({}, fd),
      (fd: FormData) => removeTelematicsToken({}, fd),
      (fd: FormData) => addTrucksFromProvider({}, fd),
    ]) {
      const { fd, touched } = untouchableForm();
      await expect(call(fd)).rejects.toMatchObject({ code: "forbidden" });
      expect(touched()).toBe(false);
    }
    await expect(syncTelematicsNow(ROOM)).rejects.toMatchObject({ code: "forbidden" });
    expect(assertModule.mock.calls.every((c) => c[0] === "admin" && c[1] === "edit")).toBe(true);
    expect(assertModule).toHaveBeenCalledTimes(6);
    expect(order).toEqual([]);
    for (const f of [putRoomToken, resetSyncState, probeRoomConnection, syncRoomNow, recordAuditEvent, getMatchSummary, restartPositionsFeed]) expect(f).not.toHaveBeenCalled();
  });
});

describe("a form opened in another room (final review A-I1)", () => {
  // The session is in ROOM; the tab was opened in OTHER_ROOM before another tab switched company.
  const stale = (room: string | null) => ({ room_id: room });
  const otherVersion = `${OTHER_ROOM}|samsara|https://api.samsara.com|on`;

  for (const [label, room] of [
    ["another room", OTHER_ROOM],
    ["no room", null],
  ] as const) {
    it(`a token paste from ${label} is refused: no row, no token, no reset, no audit, and the token is not echoed`, async () => {
      for (const version of [otherVersion, `${OTHER_ROOM}|none`, VER]) {
        const res = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", token: TOKEN, is_enabled: "on", version, ...stale(room) }));
        expect(res).toEqual({ error: "room_changed" });
        expect(everything(res)).not.toContain(TOKEN);
      }
      expect(order).toEqual([]);
      for (const f of [putRoomToken, resetSyncState, recordAuditEvent, clearRoom]) expect(f).not.toHaveBeenCalled();
      expect(seen).toEqual([]);
    });

    it(`Remove token, Set vehicle id, Test and Sync now from ${label} are refused and touch nothing`, async () => {
      expect(await removeTelematicsToken({}, form({ version: VER, ...stale(room) }))).toEqual({ error: "room_changed" });
      expect(await setTruckExternalId({}, form({ id: TRUCK, updated_at: V1, external_vehicle_id: "281474977000001", ...stale(room) }))).toEqual({ error: "room_changed" });
      expect(await addTrucksFromProvider({}, form({ ...stale(room) }))).toEqual({ error: "room_changed" });
      await expect(testTelematicsConnection(room ?? "")).rejects.toMatchObject({ code: "room_changed" });
      await expect(syncTelematicsNow(room ?? "")).rejects.toMatchObject({ code: "room_changed" });
      expect(order).toEqual([]);
      expect(seen).toEqual([]);
      for (const f of [putRoomToken, resetSyncState, recordAuditEvent, probeRoomConnection, syncRoomNow, getMatchSummary, restartPositionsFeed]) expect(f).not.toHaveBeenCalled();
    });
  }

  it("the version string names the room: a form of another room is stale even if the room check were missing", async () => {
    const res = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", token: TOKEN, is_enabled: "on", version: otherVersion }));
    expect(res.error).toBe("stale_record");
    expect(putRoomToken).not.toHaveBeenCalled();
  });
});

describe("saveTelematicsConnection", () => {
  it("stores the token only through putRoomToken and never echoes it", async () => {
    // A failed save (bad region): no token anywhere in the state, nothing written.
    const failed = await saveTelematicsConnection({}, form({ provider: "samsara", region: "mars", token: TOKEN, is_enabled: "on", version: VER }));
    expect(failed.fieldErrors).toEqual({ region: "invalid_region" });
    expect(failed.values).toBeDefined();
    expect(Object.hasOwn(failed.values ?? {}, "token")).toBe(false);
    expect(JSON.stringify(failed)).not.toContain(TOKEN);
    expect(putRoomToken).not.toHaveBeenCalled();
    expect(order).toEqual([]);

    // A good save: the token goes to putRoomToken for the session's room, and nowhere else.
    const ok = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", token: `  ${TOKEN}  `, is_enabled: "on", version: VER }));
    expect(ok.error).toBeUndefined();
    expect(putRoomToken).toHaveBeenCalledTimes(1);
    expect(putRoomToken).toHaveBeenCalledWith(ROOM, TOKEN);
    const audit = recordAuditEvent.mock.calls[0][0] as { payload: Record<string, unknown> };
    expect(audit).toMatchObject({ organizationId: ROOM, entityType: "telematics_connection", entityId: CONN, action: "update" });
    expect(audit.payload).toEqual({ provider: "samsara", is_enabled: true, auto_import: false, base_url: "https://api.samsara.com", video_library_url: null, token_changed: true });
    expect(JSON.stringify(audit)).not.toContain(TOKEN);
    expect(everything([failed, ok])).not.toContain(TOKEN);
    expect(everything([failed, ok])).not.toContain("tok-");
  });

  it("keeps the saved token when the field is empty", async () => {
    const res = await saveTelematicsConnection({}, form({ provider: "samsara", region: "eu", token: "", is_enabled: "on", version: VER }));
    expect(res.error).toBeUndefined();
    expect(putRoomToken).not.toHaveBeenCalled();
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ payload: { token_changed: false, base_url: "https://api.eu.samsara.com" } });
  });

  it("refuses a region outside US, Canada and Europe", async () => {
    for (const region of ["mars", "custom", "", "https://evil.example"]) {
      const res = await saveTelematicsConnection({}, form({ provider: "samsara", region, version: VER }));
      expect(res.fieldErrors).toEqual({ region: "invalid_region" });
    }
    expect(order).toEqual([]);
  });

  it("refuses a stale form", async () => {
    // The page showed Europe and Off; another tab has saved US and On since.
    const res = await saveTelematicsConnection({}, form({ provider: "simulator", token: TOKEN, version: `${ROOM}|samsara|https://api.eu.samsara.com|off` }));
    expect(res.error).toBe("stale_record");
    expect(putRoomToken).not.toHaveBeenCalled();
    expect(resetSyncState).not.toHaveBeenCalled();
    expect(recordAuditEvent).not.toHaveBeenCalled();
    expect(order).toEqual([]);
    expect(db.telematics_connections[0]).toMatchObject({ provider: "samsara", updated_at: V1 });
  });

  it("refuses a form that went stale between the read and the write: neither row, token nor reset", async () => {
    afterRead = () => Object.assign(db.telematics_connections[0], { provider: "simulator", updated_at: "2026-11-14T12:30:00.000000+00:00" });
    const res = await saveTelematicsConnection({}, form({ provider: "samsara", region: "eu", token: TOKEN, version: VER }));
    expect(res.error).toBe("stale_record");
    expect(order).toEqual([]);
    expect(putRoomToken).not.toHaveBeenCalled();
    expect(db.telematics_connections[0]).toMatchObject({ provider: "simulator" });
  });

  it("a token-only save still checks the version (the row is written first)", async () => {
    afterRead = () => Object.assign(db.telematics_connections[0], { is_enabled: false, updated_at: "2026-11-14T12:30:00.000000+00:00" });
    const res = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", token: TOKEN, is_enabled: "on", version: VER }));
    expect(res.error).toBe("stale_record");
    expect(putRoomToken).not.toHaveBeenCalled();
    expect(order).toEqual([]);
  });

  it("a sync that wrote the row since the page was rendered, or between read and write, does not make the form stale", async () => {
    // A sync's claim and finish bump updated_at only.
    db.telematics_connections[0].updated_at = "2026-11-14T12:40:00.000000+00:00";
    afterRead = () => Object.assign(db.telematics_connections[0], { updated_at: "2026-11-14T12:41:00.000000+00:00" });
    const res = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", token: TOKEN, is_enabled: "on", version: VER }));
    expect(res.error).toBeUndefined();
    expect(order).toEqual(["update:telematics_connections", "token", "clear", "reset", "audit"]);
  });

  it("resets the sync state after a provider change, after both writes, then audits", async () => {
    const res = await saveTelematicsConnection({}, form({ provider: "simulator", is_enabled: "on", version: VER }));
    expect(res.error).toBeUndefined();
    expect(order).toEqual(["update:telematics_connections", "clear", "reset", "audit"]);
    expect(resetSyncState).toHaveBeenCalledWith(ROOM);
    expect(db.telematics_connections[0]).toMatchObject({ provider: "simulator", config: {} });
  });

  it("resets after a region (base URL) change", async () => {
    await saveTelematicsConnection({}, form({ provider: "samsara", region: "ca", is_enabled: "on", version: VER }));
    expect(order).toEqual(["update:telematics_connections", "clear", "reset", "audit"]);
  });

  it("resets after a token paste, in the order row, token, reset, audit", async () => {
    await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", token: TOKEN, is_enabled: "on", version: VER }));
    expect(order).toEqual(["update:telematics_connections", "token", "clear", "reset", "audit"]);
  });

  it("clears the room's held vehicle list after a provider or region change and after a token paste, not for Enabled (fix round 1)", async () => {
    await saveTelematicsConnection({}, form({ provider: "samsara", region: "ca", is_enabled: "on", version: VER }));
    expect(clearRoom).toHaveBeenCalledWith(ROOM);
    expect(order).toEqual(["update:telematics_connections", "clear", "reset", "audit"]);
    clearRoom.mockClear();
    order.length = 0;
    await saveTelematicsConnection({}, form({ provider: "samsara", region: "ca", token: TOKEN, is_enabled: "on", version: `${ROOM}|samsara|https://api.ca.samsara.com|on` }));
    expect(order).toEqual(["update:telematics_connections", "token", "clear", "reset", "audit"]);
    clearRoom.mockClear();
    await saveTelematicsConnection({}, form({ provider: "samsara", region: "ca", version: `${ROOM}|samsara|https://api.ca.samsara.com|on` }));
    expect(clearRoom).not.toHaveBeenCalled();
    await removeTelematicsToken({}, form({ version: `${ROOM}|samsara|https://api.ca.samsara.com|off` }));
    expect(clearRoom).toHaveBeenCalledWith(ROOM);
  });

  it("keeps trying while only updated_at moved (a sync writing the row), at most 3 attempts (fix round 1)", async () => {
    syncBumps = 2; // a sync wrote the row after the first read and after the first re-read: the third attempt wins
    const ok = await saveTelematicsConnection({}, form({ provider: "samsara", region: "eu", is_enabled: "on", version: VER }));
    expect(ok.error).toBeUndefined();
    expect(db.telematics_connections[0]).toMatchObject({ config: { baseUrl: "https://api.eu.samsara.com" } });
  });

  it("gives up as stale_record after 3 attempts that each lost to a sync", async () => {
    syncBumps = 3;
    const res = await saveTelematicsConnection({}, form({ provider: "samsara", region: "eu", is_enabled: "on", version: VER }));
    expect(res.error).toBe("stale_record");
    expect(order).toEqual([]);
  });

  it("does not reset on an unchanged save, nor for switching Enabled", async () => {
    const same = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", is_enabled: "on", version: VER }));
    expect(same).toEqual({ saved: { id: CONN, updatedAt: V1 } });
    expect(order).toEqual([]);
    const off = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", version: VER }));
    expect(off.error).toBeUndefined();
    expect(order).toEqual(["update:telematics_connections", "audit"]);
    expect(resetSyncState).not.toHaveBeenCalled();
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ payload: { is_enabled: false, token_changed: false } });
  });

  it("saves, changes and clears the Video Library link as a guarded change, audited, without a reset (0052)", async () => {
    const link = "https://cloud.samsara.com/o/1/fleet/video_library";
    const set = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", is_enabled: "on", video_library_url: link, version: VER }));
    expect(set.error).toBeUndefined();
    expect(db.telematics_connections[0]).toMatchObject({ video_library_url: link });
    expect(order).toEqual(["update:telematics_connections", "audit"]);
    expect(resetSyncState).not.toHaveBeenCalled();
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ payload: { video_library_url: link, token_changed: false } });
    const same = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", is_enabled: "on", video_library_url: link, version: VER }));
    expect(same.saved).toBeDefined();
    expect(order).toEqual(["update:telematics_connections", "audit"]);
    const cleared = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", is_enabled: "on", version: VER }));
    expect(cleared.error).toBeUndefined();
    expect(db.telematics_connections[0]).toMatchObject({ video_library_url: null });
    const bad = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", is_enabled: "on", video_library_url: "https://evil.example/samsara.com/", version: VER }));
    expect(bad.fieldErrors).toEqual({ video_library_url: "invalid_video_library_url" });
  });

  it("switches Add new vehicles automatically on and off as a guarded connection change, audited, without a reset", async () => {
    const on = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", is_enabled: "on", auto_import: "on", version: VER }));
    expect(on.error).toBeUndefined();
    expect(db.telematics_connections[0]).toMatchObject({ auto_import: true });
    expect(order).toEqual(["update:telematics_connections", "audit"]);
    expect(resetSyncState).not.toHaveBeenCalled();
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ action: "update", payload: { auto_import: true, token_changed: false } });
    // The form now posts the version with "|auto": a form still showing the old version is stale.
    const stale = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", is_enabled: "on", version: VER }));
    expect(stale.error).toBe("stale_record");
    const off = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", is_enabled: "on", version: `${VER}|auto` }));
    expect(off.error).toBeUndefined();
    expect(db.telematics_connections[0]).toMatchObject({ auto_import: false });
  });

  it("inserts the first connection for the session's room, then writes the token", async () => {
    db.telematics_connections = [connection({ id: "c2", organization_id: OTHER_ROOM })];
    const res = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", token: TOKEN, is_enabled: "on", version: NONE, organization_id: OTHER_ROOM }));
    expect(res.error).toBeUndefined();
    expect(order).toEqual(["insert:telematics_connections", "token", "clear", "reset", "audit"]);
    const inserted = db.telematics_connections.find((r) => r.id === CONN);
    expect(inserted).toMatchObject({ organization_id: ROOM, provider: "samsara", config: { baseUrl: "https://api.samsara.com" }, is_enabled: true });
    expect(Object.keys(inserted ?? {}).sort()).toEqual(["auto_import", "config", "created_at", "id", "is_enabled", "organization_id", "provider", "updated_at", "video_library_url"]);
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ action: "create", organizationId: ROOM });
    expect(putRoomToken).toHaveBeenCalledWith(ROOM, TOKEN);
  });

  it("treats a first save that races another tab's first save as stale", async () => {
    // The page had no row when it rendered (updated_at ""), but one exists now.
    const res = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", token: TOKEN, version: NONE }));
    expect(res.error).toBe("stale_record");
    expect(putRoomToken).not.toHaveBeenCalled();
    db.telematics_connections = [];
    insertError = { code: "23505", message: 'duplicate key value violates unique constraint "telematics_connections_organization_id_key"' };
    const raced = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", token: TOKEN, version: NONE }));
    expect(raced.error).toBe("stale_record");
    expect(putRoomToken).not.toHaveBeenCalled();
  });

  it("binds every read and write to the session's room, whatever the form says", async () => {
    await saveTelematicsConnection({}, form({ provider: "simulator", version: VER, organization_id: OTHER_ROOM, id: "c2" }));
    const chains = seen.filter((s): s is { table: string; filters: [string, unknown][] } => typeof s === "object" && s !== null && "filters" in s);
    expect(chains.length).toBeGreaterThan(0);
    for (const c of chains) expect(c.filters).toContainEqual(["organization_id", ROOM]);
    expect(db.telematics_connections[1]).toMatchObject({ organization_id: OTHER_ROOM, provider: "samsara" });
  });

  it("a failed token write reports it with the saved version, and does not reset", async () => {
    putRoomToken.mockImplementation(async () => {
      throw new Error("secret_write_failed");
    });
    const res = await saveTelematicsConnection({}, form({ provider: "samsara", region: "eu", token: TOKEN, is_enabled: "on", version: VER }));
    expect(res.error).toBe("telematics_token_save_failed");
    expect(res.saved).toEqual({ id: CONN, updatedAt: db.telematics_connections[0].updated_at });
    expect(resetSyncState).not.toHaveBeenCalled();
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ payload: { token_changed: false } });
    expect(everything(res)).not.toContain(TOKEN);
  });

  it("a failed reset is retried once; a second failure is reported after the audit, with the saved version", async () => {
    resetSyncState.mockImplementation(async () => {
      throw new Error("sync_reset_failed");
    });
    const res = await saveTelematicsConnection({}, form({ provider: "simulator", version: VER }));
    expect(res.error).toBe("telematics_reset_failed");
    expect(res.saved?.id).toBe(CONN);
    expect(resetSyncState).toHaveBeenCalledTimes(2);
    expect(recordAuditEvent).toHaveBeenCalledTimes(1);
    expect(errorMessage("telematics_reset_failed")).toBe("The change was saved, but the sync state could not be cleared. Paste the token again and save.");
  });

  it("a reset that fails once and then succeeds is a clean save", async () => {
    resetSyncState.mockImplementationOnce(async () => {
      throw new Error("sync_reset_failed");
    });
    const res = await saveTelematicsConnection({}, form({ provider: "simulator", version: VER }));
    expect(res.error).toBeUndefined();
    expect(resetSyncState).toHaveBeenCalledTimes(2);
    expect(order).toEqual(["update:telematics_connections", "clear", "reset", "audit"]);
  });

  it("Remove token also retries a failed reset once", async () => {
    resetSyncState.mockImplementationOnce(async () => {
      throw new Error("sync_reset_failed");
    });
    const res = await removeTelematicsToken({}, form({ version: VER }));
    expect(res.error).toBeUndefined();
    expect(resetSyncState).toHaveBeenCalledTimes(2);
  });

  it("a failed audit is audit_failed with the saved version, after row, token and reset", async () => {
    recordAuditEvent.mockImplementation(async () => {
      throw new ActionError("audit_failed");
    });
    const res = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", token: TOKEN, is_enabled: "on", version: VER }));
    expect(res).toEqual({ error: "audit_failed", saved: { id: CONN, updatedAt: db.telematics_connections[0].updated_at }, values: expect.any(Object) });
    expect(Object.hasOwn(res.values ?? {}, "token")).toBe(false);
    expect(order).toEqual(["update:telematics_connections", "token", "clear", "reset"]);
  });

  // ── Fix wave C-5 ──
  it("refuses to turn Samsara on with no saved token and none typed, under the token field, writing nothing", async () => {
    hasRoomToken.mockImplementation(async () => false);
    const res = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", token: "", is_enabled: "on", version: VER }));
    expect(res.fieldErrors).toEqual({ token: "telematics_token_required" });
    expect(errorMessage("telematics_token_required")).toBe("Paste a Samsara API token to turn Samsara on.");
    expect(hasRoomToken).toHaveBeenCalledWith(ROOM);
    expect(order).toEqual([]);
    // The first connection too.
    db.telematics_connections = [];
    const first = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", is_enabled: "on", version: NONE }));
    expect(first.fieldErrors).toEqual({ token: "telematics_token_required" });
    expect(order).toEqual([]);
  });

  it("allows Samsara on with a typed token, or a saved one; Samsara off or the simulator without one", async () => {
    hasRoomToken.mockImplementation(async () => false);
    const typed = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", token: TOKEN, is_enabled: "on", version: VER }));
    expect(typed.error).toBeUndefined();
    expect(typed.fieldErrors).toBeUndefined();
    const off = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", version: VER }));
    expect(off.fieldErrors).toBeUndefined();
    const sim = await saveTelematicsConnection({}, form({ provider: "simulator", is_enabled: "on", version: `${ROOM}|samsara|https://api.samsara.com|off` }));
    expect(sim.fieldErrors).toBeUndefined();
    hasRoomToken.mockImplementation(async () => true);
    db.telematics_connections[0] = connection({ is_enabled: false });
    const saved = await saveTelematicsConnection({}, form({ provider: "samsara", region: "us", is_enabled: "on", version: `${ROOM}|samsara|https://api.samsara.com|off` }));
    expect(saved.error).toBeUndefined();
    expect(saved.fieldErrors).toBeUndefined();
  });

  it("refuses a missing version field as invalid input", async () => {
    const fd = form({ provider: "simulator" });
    const res = await saveTelematicsConnection({}, fd);
    expect(res.error).toBe("invalid_input");
    expect(order).toEqual([]);
  });
});

describe("removeTelematicsToken", () => {
  it("removes the token after a version-checked touch of the row, resets, then audits token_removed", async () => {
    const res = await removeTelematicsToken({}, form({ version: VER }));
    expect(res.error).toBeUndefined();
    expect(putRoomToken).toHaveBeenCalledWith(ROOM, null);
    expect(order).toEqual(["update:telematics_connections", "token", "clear", "reset", "audit"]);
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ organizationId: ROOM, action: "update", payload: { token_removed: true } });
  });

  // Stream P, P-3: Samsara on is never left without a token.
  it("removing the token of a Samsara connection that is on turns it off in the same save, and the audit says both", async () => {
    const res = await removeTelematicsToken({}, form({ version: VER }));
    expect(res.error).toBeUndefined();
    expect(db.telematics_connections[0].is_enabled).toBe(false);
    expect(putRoomToken).toHaveBeenCalledWith(ROOM, null);
    expect(order).toEqual(["update:telematics_connections", "token", "clear", "reset", "audit"]);
    expect(recordAuditEvent).toHaveBeenCalledTimes(1);
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ action: "update", payload: { token_removed: true, is_enabled: false } });
    expect(everything(recordAuditEvent.mock.calls)).not.toContain(TOKEN);
  });

  it("a connection already off stays off and the audit says only that the token was removed", async () => {
    db.telematics_connections[0] = connection({ is_enabled: false });
    const res = await removeTelematicsToken({}, form({ version: `${ROOM}|samsara|https://api.samsara.com|off` }));
    expect(res.error).toBeUndefined();
    expect(db.telematics_connections[0].is_enabled).toBe(false);
    expect((recordAuditEvent.mock.calls[0][0] as { payload: object }).payload).toEqual({ token_removed: true });
  });

  it("the simulator, which needs no token, is left on", async () => {
    db.telematics_connections[0] = connection({ provider: "simulator", config: {} });
    const res = await removeTelematicsToken({}, form({ version: `${ROOM}|simulator||on` }));
    expect(res.error).toBeUndefined();
    expect(db.telematics_connections[0].is_enabled).toBe(true);
    expect((recordAuditEvent.mock.calls[0][0] as { payload: object }).payload).toEqual({ token_removed: true });
  });

  // Fix round 1, ruling 2: the turn-off is written before the token delete, so a failed delete still audits it.
  it("a failed token delete after the turn-off audits the turn-off and says Samsara was turned off; a retry records the removal", async () => {
    putRoomToken.mockImplementationOnce(async () => {
      throw new Error("vault down");
    });
    const res = await removeTelematicsToken({}, form({ version: VER }));
    expect(res).toEqual({ error: "telematics_token_remove_failed_turned_off", saved: { id: CONN, updatedAt: db.telematics_connections[0].updated_at } });
    expect(errorMessage("telematics_token_remove_failed_turned_off")).toBe("The token could not be removed. Samsara was turned off. Try again.");
    expect(db.telematics_connections[0].is_enabled).toBe(false);
    expect(recordAuditEvent).toHaveBeenCalledTimes(1);
    expect((recordAuditEvent.mock.calls[0][0] as { payload: object }).payload).toEqual({ is_enabled: false, token_removed: false });
    expect(order).toEqual(["update:telematics_connections", "audit"]);

    // The retry, from the page that now shows the connection off.
    recordAuditEvent.mockClear();
    order.length = 0;
    const again = await removeTelematicsToken({}, form({ version: `${ROOM}|samsara|https://api.samsara.com|off` }));
    expect(again.error).toBeUndefined();
    expect(putRoomToken).toHaveBeenLastCalledWith(ROOM, null);
    expect(order).toEqual(["update:telematics_connections", "token", "clear", "reset", "audit"]);
    expect((recordAuditEvent.mock.calls[0][0] as { payload: object }).payload).toEqual({ token_removed: true });
  });

  it("a failed token delete that turned nothing off keeps its sentence and writes no audit row", async () => {
    db.telematics_connections[0] = connection({ is_enabled: false });
    putRoomToken.mockImplementationOnce(async () => {
      throw new Error("vault down");
    });
    const res = await removeTelematicsToken({}, form({ version: `${ROOM}|samsara|https://api.samsara.com|off` }));
    expect(res.error).toBe("telematics_token_remove_failed");
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it("a failed token delete whose turn-off audit also fails still says Samsara was turned off", async () => {
    putRoomToken.mockImplementationOnce(async () => {
      throw new Error("vault down");
    });
    recordAuditEvent.mockImplementationOnce(async () => {
      throw new ActionError("audit_failed");
    });
    const res = await removeTelematicsToken({}, form({ version: VER }));
    expect(res.error).toBe("telematics_token_remove_failed_turned_off");
  });

  it("removes nothing from a stale page", async () => {
    expect((await removeTelematicsToken({}, form({ version: `${ROOM}|samsara|https://api.eu.samsara.com|on` }))).error).toBe("stale_record");
    afterRead = () => Object.assign(db.telematics_connections[0], { provider: "simulator", updated_at: "2026-11-14T12:30:00.000000+00:00" });
    expect((await removeTelematicsToken({}, form({ version: VER }))).error).toBe("stale_record");
    expect((await removeTelematicsToken({}, form({}))).error).toBe("invalid_input");
    expect(putRoomToken).not.toHaveBeenCalled();
    expect(order).toEqual([]);
  });
});

describe("testTelematicsConnection", () => {
  it("tests the saved connection, stores the report and audits it", async () => {
    const probed = { provider: "samsara", baseUrl: "https://api.samsara.com" };
    probeRoomConnection.mockResolvedValue({ provider: "samsara", report: { vehicles: 12, gps: "available", hos: "not_licensed" }, probed });
    const res = await testTelematicsConnection(ROOM);
    expect(res).toEqual({ provider: "samsara", report: { vehicles: 12, gps: "available", hos: "not_licensed" } });
    expect(probeRoomConnection).toHaveBeenCalledWith(ROOM);
    // Stored only for the connection that was probed (fix round 1, ruling 5).
    expect(saveCapabilities).toHaveBeenCalledWith(ROOM, { vehicles: 12, gps: "available", hos: "not_licensed" }, probed);
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({
      organizationId: ROOM,
      entityType: "telematics_connection",
      action: "test",
      payload: { provider: "samsara", vehicles: 12, gps: "available", hos: "not_licensed" },
    });
  });

  it("reports the provider's error as a code and audits it, without storing capabilities", async () => {
    probeRoomConnection.mockResolvedValue({ provider: "samsara", error: "auth" });
    const res = await testTelematicsConnection(ROOM);
    expect(res).toEqual({ provider: "samsara", error: "auth" });
    expect(saveCapabilities).not.toHaveBeenCalled();
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ action: "test", payload: { provider: "samsara", error: "auth" } });
  });

  it("passes on a provider wait and the test cooldown without storing or auditing (fix round 1)", async () => {
    probeRoomConnection.mockResolvedValueOnce({ provider: "samsara", error: "wait", waitUntil: "2026-11-14T20:05:00.000Z" });
    expect(await testTelematicsConnection(ROOM)).toEqual({ provider: "samsara", error: "wait", waitUntil: "2026-11-14T20:05:00.000Z" });
    probeRoomConnection.mockResolvedValueOnce({ provider: "samsara", error: "test_cooldown" });
    expect(await testTelematicsConnection(ROOM)).toEqual({ provider: "samsara", error: "test_cooldown" });
    expect(recordAuditEvent).not.toHaveBeenCalled();
    expect(saveCapabilities).not.toHaveBeenCalled();
  });

  it("asks for a saved connection first, without an audit", async () => {
    probeRoomConnection.mockResolvedValue({ provider: null, error: "not_configured" });
    expect(await testTelematicsConnection(ROOM)).toEqual({ error: "not_configured" });
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it("keeps the report when the capability save or the audit fails", async () => {
    probeRoomConnection.mockResolvedValue({ provider: "simulator", report: { vehicles: 2, gps: "available", hos: "available" }, probed: { provider: "simulator", baseUrl: null } });
    saveCapabilities.mockImplementationOnce(async () => {
      throw new Error("capabilities_save_failed");
    });
    recordAuditEvent.mockImplementationOnce(async () => {
      throw new ActionError("audit_failed");
    });
    const res = await testTelematicsConnection(ROOM);
    expect(res).toEqual({ provider: "simulator", report: { vehicles: 2, gps: "available", hos: "available" }, error: "audit_failed" });
  });
});

describe("syncTelematicsNow", () => {
  const ran = (over: Row = {}) => ({ organizationId: ROOM, ok: true, positions: 2, clocks: 1, ...over });

  it("reports cooldown when the claim is refused", async () => {
    syncRoomNow.mockResolvedValue({ organizationId: ROOM, ok: false, skipped: "not_claimed", positions: 0, clocks: 0 });
    readSyncGate.mockResolvedValue({ is_enabled: true, last_error_code: null, retry_after: null, sync_started_at: null });
    expect(await syncTelematicsNow(ROOM)).toEqual({ error: "telematics_cooldown" });
    expect(syncRoomNow).toHaveBeenCalledWith(ROOM);
    expect(readSyncGate).toHaveBeenCalledWith(ROOM);
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it("names each refused case: Samsara's wait, a running sync, a disabled connection", async () => {
    syncRoomNow.mockResolvedValue({ organizationId: ROOM, ok: false, skipped: "not_claimed", positions: 0, clocks: 0 });
    const future = new Date(Date.now() + 60_000).toISOString();
    readSyncGate.mockResolvedValueOnce({ is_enabled: true, last_error_code: "rate_limited", retry_after: future, sync_started_at: null });
    expect(await syncTelematicsNow(ROOM)).toEqual({ error: "telematics_wait" });
    readSyncGate.mockResolvedValueOnce({ is_enabled: true, last_error_code: null, retry_after: null, sync_started_at: new Date().toISOString() });
    expect(await syncTelematicsNow(ROOM)).toEqual({ error: "telematics_running" });
    readSyncGate.mockResolvedValueOnce({ is_enabled: false, last_error_code: null, retry_after: null, sync_started_at: null });
    expect(await syncTelematicsNow(ROOM)).toEqual({ error: "telematics_disabled" });
    // A failed last attempt: "Tried a moment ago" (R-9); the gate unread: the same, it claims no sync.
    readSyncGate.mockResolvedValueOnce({ is_enabled: true, last_error_code: "auth", retry_after: null, sync_started_at: null });
    expect(await syncTelematicsNow(ROOM)).toEqual({ error: "telematics_cooldown_tried" });
    readSyncGate.mockRejectedValueOnce(new Error("telematics_gate_unavailable"));
    expect(await syncTelematicsNow(ROOM)).toEqual({ error: "telematics_cooldown_tried" });
  });

  it("returns a finished run and audits it", async () => {
    syncRoomNow.mockResolvedValue(ran());
    expect(await syncTelematicsNow(ROOM)).toEqual({ result: { ok: true, positions: 2, clocks: 1 } });
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ organizationId: ROOM, entityType: "telematics_connection", action: "sync", payload: { ok: true, positions: 2, clocks: 1, code: null } });
    expect(revalidatePath).toHaveBeenCalledWith("/settings/telematics");
  });

  it("returns a failed run's code (the stored sentence) and audits it", async () => {
    syncRoomNow.mockResolvedValue(ran({ ok: false, positions: 0, clocks: 0, code: "auth" }));
    expect(await syncTelematicsNow(ROOM)).toEqual({ result: { ok: false, positions: 0, clocks: 0, code: "auth" } });
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ payload: { ok: false, code: "auth" } });
  });

  it("treats a run that lost its claim as its own outcome, never as a provider error", async () => {
    syncRoomNow.mockResolvedValue(ran({ ok: false, code: "stale_claim" }));
    expect(await syncTelematicsNow(ROOM)).toEqual({ result: { ok: false, positions: 2, clocks: 1, code: "stale_claim" } });
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ payload: { ok: false, code: "stale_claim" } });
  });

  it("a budget skip (never expected for one room) is an internal failure, not audited", async () => {
    syncRoomNow.mockResolvedValue({ organizationId: ROOM, ok: false, skipped: "budget", positions: 0, clocks: 0 });
    expect(await syncTelematicsNow(ROOM)).toEqual({ error: "telematics_internal" });
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it("an audit failure after a run keeps the result and says so", async () => {
    syncRoomNow.mockResolvedValue(ran());
    recordAuditEvent.mockImplementationOnce(async () => {
      throw new ActionError("audit_failed");
    });
    expect(await syncTelematicsNow(ROOM)).toEqual({ result: { ok: true, positions: 2, clocks: 1 }, error: "audit_failed" });
  });
});

describe("setTruckExternalId", () => {
  it("sets, then clears, a truck's vehicle id in the session's room, auditing the change", async () => {
    const res = await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "  281474977000001 ", updated_at: V1 }));
    expect(res.error).toBeUndefined();
    expect(res.fieldErrors).toBeUndefined();
    expect(db.trucks[0]).toMatchObject({ external_vehicle_id: "281474977000001" });
    expect(recordAuditEvent.mock.calls[0][0]).toMatchObject({ organizationId: ROOM, entityType: "truck", entityId: TRUCK, action: "update" });
    const updates = seen.filter((s): s is { op: string; patch: Row; filters: [string, unknown][] } => typeof s === "object" && s !== null && (s as { op?: string }).op === "update");
    expect(updates).toHaveLength(1);
    expect(Object.keys(updates[0].patch)).toEqual(["external_vehicle_id"]);
    expect(updates[0].filters).toContainEqual(["organization_id", ROOM]);

    const cleared = await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "", updated_at: String(db.trucks[0].updated_at) }));
    expect(cleared.error).toBeUndefined();
    expect(db.trucks[0].external_vehicle_id).toBeNull();
    expect(revalidatePath).toHaveBeenCalledWith("/settings/telematics");
  });

  it("refuses an archived truck of the room as not found, writing nothing (fix round 1)", async () => {
    db.trucks[0].archived_at = V1;
    const res = await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "281474977000002", updated_at: V1 }));
    expect(res.error).toBe("not_found");
    expect(order).toEqual([]);
    expect(db.trucks[0].external_vehicle_id).toBeNull();
  });

  it("refuses a truck of another room as not found, writing nothing", async () => {
    const res = await setTruckExternalId({}, form({ id: FOREIGN_TRUCK, external_vehicle_id: "x1", updated_at: V1 }));
    expect(res.error).toBe("not_found");
    expect(db.trucks[2].external_vehicle_id).toBeNull();
    expect(order).toEqual([]);
  });

  it("refuses extra fields: it changes the vehicle id and nothing else", async () => {
    for (const extra of <Record<string, string>[]>[{ unit_number: "9999" }, { organization_id: OTHER_ROOM }, { archived_at: V1 }, { status: "inactive" }]) {
      const res = await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "x1", updated_at: V1, ...extra }));
      expect(res.error).toBe("invalid_input");
    }
    expect(order).toEqual([]);
    expect(db.trucks[0]).toMatchObject({ unit_number: "1041", external_vehicle_id: null });
  });

  it("refuses a bad id, a missing version, an over-long or control-character value", async () => {
    expect((await setTruckExternalId({}, form({ id: "not-a-uuid", external_vehicle_id: "x", updated_at: V1 }))).error).toBe("invalid_input");
    expect((await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "x" }))).error).toBe("invalid_input");
    expect((await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "x".repeat(65), updated_at: V1 }))).fieldErrors).toEqual({ external_vehicle_id: "too_long" });
    expect((await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "a\u0001b", updated_at: V1 }))).fieldErrors).toEqual({ external_vehicle_id: "invalid" });
    expect(order).toEqual([]);
  });

  it("shows a vehicle id another truck uses as the field's duplicate error", async () => {
    const res = await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "281474977000002", updated_at: V1 }));
    expect(res.fieldErrors).toEqual({ external_vehicle_id: "duplicate" });
    expect(res.values).toMatchObject({ id: TRUCK, external_vehicle_id: "281474977000002" });
  });

  it("refuses a stale truck form", async () => {
    const res = await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "x1", updated_at: "2026-11-14T11:00:00.000000+00:00" }));
    expect(res.error).toBe("stale_record");
    expect(order).toEqual([]);
  });
});

describe("setTruckExternalId: the positions feed after a link change", () => {
  it("restarts the feed after the link is set and after it is cleared, after the write", async () => {
    await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "281474977000001", updated_at: V1 }));
    expect(restartPositionsFeed).toHaveBeenCalledTimes(1);
    expect(restartPositionsFeed).toHaveBeenCalledWith(ROOM);
    expect(order.indexOf("update:trucks")).toBeLessThan(order.indexOf("restart"));
    await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "", updated_at: String(db.trucks[0].updated_at) }));
    expect(restartPositionsFeed).toHaveBeenCalledTimes(2);
    expect(resetSyncState).not.toHaveBeenCalled();
  });

  it("does not restart for an unchanged link, nor for a refused or failed save", async () => {
    expect((await setTruckExternalId({}, form({ id: TRUCK_2, external_vehicle_id: "281474977000002", updated_at: V1 }))).error).toBeUndefined();
    await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "281474977000002", updated_at: V1 })); // duplicate
    await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "x1", updated_at: "2026-11-14T11:00:00.000000+00:00" })); // stale
    await setTruckExternalId({}, form({ id: FOREIGN_TRUCK, external_vehicle_id: "x1", updated_at: V1 })); // other room
    expect(restartPositionsFeed).not.toHaveBeenCalled();
  });

  it("retries a failed restart once, then reports it; the link stays saved", async () => {
    restartPositionsFeed.mockImplementation(async () => {
      throw new Error("feed_restart_failed");
    });
    const res = await setTruckExternalId({}, form({ id: TRUCK, external_vehicle_id: "281474977000001", updated_at: V1 }));
    expect(res).toEqual({ error: "telematics_feed_restart_failed" });
    expect(restartPositionsFeed).toHaveBeenCalledTimes(2);
    expect(db.trucks[0].external_vehicle_id).toBe("281474977000001");
  });
});

describe("addTrucksFromProvider", () => {
  const VIN_A = "1FUJGLDR5CLBP8834";
  /** The provider's list as getMatchSummary hands it over, with the plan made from the room's trucks. */
  async function provider(vehicles: { externalId: string; name: string; vin?: string | null; make?: string; year?: number }[]) {
    const { planFleetImport } = await import("@/lib/telematics/fleet-import");
    const list = vehicles.map((v) => ({ plate: null, vin: null, ...v }));
    const trucks = db.trucks
      .filter((t) => t.organization_id === ROOM && t.archived_at === null)
      .map((t) => ({ id: String(t.id), unit_number: String(t.unit_number), vin: (t.vin as string | null) ?? null, external_vehicle_id: (t.external_vehicle_id as string | null) ?? null }));
    getMatchSummary.mockResolvedValue({ provider: "samsara", matched: [], ambiguous: [], unknownVehicles: [], trucksWithoutVehicle: [], trucks: [], vehicleNames: {}, positionsAt: {}, importPlan: planFleetImport(list, trucks) });
  }
  const created = () => db.trucks.filter((t) => String(t.id).startsWith("77777777"));
  const importAudit = () => recordAuditEvent.mock.calls.map((c) => c[0] as { entityType: string; action: string; payload: Record<string, unknown> }).filter((e) => e.action === "import_trucks");

  it("creates the planned trucks in the session's room, linked and active, then restarts the feed, then audits counts and ids", async () => {
    await provider([
      { externalId: "v-10", name: "024 - 8530 Rafael", vin: VIN_A, make: "Freightliner", year: 2021 },
      { externalId: "v-11", name: "Dmytro 074" },
      { externalId: "v-12", name: "No number here" },
    ]);
    const res = await addTrucksFromProvider({}, form({}));
    expect(res).toEqual({ added: 2, skipped: 1 });
    expect(getMatchSummary).toHaveBeenCalledWith(ROOM);
    const rows = created();
    expect(rows.map((t) => [t.unit_number, t.external_vehicle_id, t.organization_id, t.status])).toEqual([
      ["024", "v-10", ROOM, "active"],
      ["074", "v-11", ROOM, "active"],
    ]);
    expect(rows[0]).toMatchObject({ vin: VIN_A, make: "Freightliner", year: 2021, notes: "Provider name: 024 - 8530 Rafael" });
    expect(rows[0]).not.toHaveProperty("ownership");
    expect(order).toEqual(["insert:trucks", "audit", "insert:trucks", "audit", "restart", "audit"]);
    expect(restartPositionsFeed).toHaveBeenCalledWith(ROOM);
    const [ev] = importAudit();
    expect(ev).toMatchObject({ organizationId: ROOM, entityType: "telematics_connection", entityId: ROOM });
    expect(ev.payload).toEqual({ created: 2, skipped: 1, truck_ids: rows.map((t) => t.id) });
    expect(revalidatePath).toHaveBeenCalledWith("/settings/telematics");
    expect(revalidatePath).toHaveBeenCalledWith("/trucks");
  });

  it("re-reads the provider's list itself: posted vehicles or units are refused, nothing is read or written", async () => {
    for (const extra of <Record<string, string>[]>[{ vehicles: '[{"externalId":"x","name":"9"}]' }, { unit_number: "9" }, { organization_id: OTHER_ROOM }]) {
      expect(await addTrucksFromProvider({}, form(extra))).toEqual({ error: "invalid_input" });
    }
    expect(getMatchSummary).not.toHaveBeenCalled();
    expect(order).toEqual([]);
  });

  it("refuses a member who may not edit trucks before any provider call", async () => {
    hasModuleAccess.mockImplementation((_s, module) => module !== "trucks");
    expect(await addTrucksFromProvider({}, form({}))).toEqual({ error: "forbidden" });
    expect(hasModuleAccess).toHaveBeenCalledWith(session, "trucks", "edit");
    expect(getMatchSummary).not.toHaveBeenCalled();
    expect(order).toEqual([]);
  });

  it("a unit another save took meanwhile skips that vehicle; the rest are still added", async () => {
    await provider([
      { externalId: "v-1", name: "201" },
      { externalId: "v-2", name: "202" },
      { externalId: "v-3", name: "203" },
    ]);
    insertHook = (table, row) =>
      table === "trucks" && row.unit_number === "202" ? { code: "23505", message: 'duplicate key value violates unique constraint "trucks_unit_number_active_key"' } : null;
    const res = await addTrucksFromProvider({}, form({}));
    expect(res).toEqual({ added: 2, skipped: 1 });
    expect(created().map((t) => t.unit_number)).toEqual(["201", "203"]);
    expect(importAudit()[0].payload).toMatchObject({ created: 2, skipped: 1 });
  });

  it("when every insert lost its race, nothing is restarted or audited", async () => {
    await provider([{ externalId: "v-1", name: "201" }]);
    insertHook = () => ({ code: "23505", message: 'duplicate key value violates unique constraint "trucks_external_vehicle_id_active_key"' });
    expect(await addTrucksFromProvider({}, form({}))).toEqual({ error: "telematics_import_nothing", added: 0, skipped: 1 });
    expect(restartPositionsFeed).not.toHaveBeenCalled();
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it("with nothing to add writes nothing, restarts nothing and audits nothing", async () => {
    await provider([{ externalId: "v-1", name: "1041" }, { externalId: "v-2", name: "Spare" }]);
    expect(await addTrucksFromProvider({}, form({}))).toEqual({ error: "telematics_import_nothing", added: 0, skipped: 1 });
    expect(order).toEqual([]);
    expect(restartPositionsFeed).not.toHaveBeenCalled();
  });

  it("a refusal under RLS stops the batch and is reported; trucks made before it stay and are audited", async () => {
    await provider([
      { externalId: "v-1", name: "201" },
      { externalId: "v-2", name: "202" },
      { externalId: "v-3", name: "203" },
    ]);
    insertHook = (_t, row) => (row.unit_number === "202" ? { code: "42501", message: "new row violates row-level security policy" } : null);
    const res = await addTrucksFromProvider({}, form({}));
    expect(res).toEqual({ added: 1, skipped: 0, error: "forbidden" });
    expect(created().map((t) => t.unit_number)).toEqual(["201"]);
    expect(restartPositionsFeed).toHaveBeenCalledTimes(1);
    expect(importAudit()).toHaveLength(1);
  });

  it("passes the provider's refusals on as codes, writing nothing", async () => {
    for (const [answer, code] of [
      [{ error: "wait", waitUntil: "2026-11-14T13:00:00Z" }, "telematics_wait"],
      [{ error: "not_configured" }, "telematics_not_configured"],
      [{ error: "unavailable" }, "telematics_trucks_provider_error"],
    ] as const) {
      getMatchSummary.mockResolvedValueOnce(answer);
      expect(await addTrucksFromProvider({}, form({}))).toEqual({ error: code });
    }
    getMatchSummary.mockRejectedValueOnce(new Error("Missing the service key: secret-env-value"));
    const res = await addTrucksFromProvider({}, form({}));
    expect(res).toEqual({ error: "telematics_trucks_provider_error" });
    expect(order).toEqual([]);
    expect(JSON.stringify(res)).not.toContain("secret-env-value");
  });

  it("the audit row carries counts and truck ids only: no provider names, VINs, payloads or token", async () => {
    await provider([{ externalId: "v-1", name: "Unit 301 Secretive Name", vin: VIN_A }]);
    const res = await addTrucksFromProvider({}, form({}));
    expect(res.added).toBe(1);
    const text = JSON.stringify(importAudit());
    for (const leak of ["Secretive", VIN_A, "v-1", TOKEN]) expect(text).not.toContain(leak);
    expect(JSON.stringify(res)).not.toContain(TOKEN);
  });

  it("a failed restart is retried once and then reported with the counts; a failed audit says so", async () => {
    await provider([{ externalId: "v-1", name: "301" }]);
    restartPositionsFeed.mockImplementation(async () => {
      throw new Error("feed_restart_failed");
    });
    expect(await addTrucksFromProvider({}, form({}))).toEqual({ added: 1, skipped: 0, error: "telematics_feed_restart_failed" });
    expect(restartPositionsFeed).toHaveBeenCalledTimes(2);

    await provider([{ externalId: "v-2", name: "302" }]);
    restartPositionsFeed.mockImplementation(async () => void order.push("restart"));
    recordAuditEvent.mockImplementation(async () => {
      throw new Error("audit down");
    });
    const res = await addTrucksFromProvider({}, form({}));
    expect(res).toMatchObject({ added: 1, error: "audit_failed" });
  });
});
