// The platform room actions against a tiny in-memory stand-in for the service
// client: a room is created even when its owner cannot be invited, a stale edit
// writes nothing, archiving is idempotent, entering refuses what it must.
type Row = Record<string, unknown>;

const tables: Record<string, Row[]> = {};
const writes: { table: string; op: string; patch: Row }[] = [];
let afterRead: (() => void) | null = null;
let insertError: { code: string; message: string } | null = null;

function from(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let patch: Row | null = null;
  let insert: Row | null = null;
  const run = () => {
    if (insert) {
      if (insertError) return { data: null, error: insertError };
      const row = { id: `00000000-0000-4000-8000-${String((tables[table] ?? []).length + 100).padStart(12, "0")}`, archived_at: null, updated_at: V1, ...insert };
      (tables[table] ??= []).push(row);
      writes.push({ table, op: "insert", patch: insert });
      return { data: [{ ...row }], error: null };
    }
    const hit = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    if (patch && hit.length > 0) {
      writes.push({ table, op: "update", patch });
      for (const r of hit) Object.assign(r, patch, { updated_at: V2 });
    }
    return { data: hit.map((r) => ({ ...r })), error: null };
  };
  const b = {
    select: () => b,
    insert: (row: Row) => {
      insert = row;
      return b;
    },
    update: (p: Row) => {
      patch = p;
      return b;
    },
    eq: (k: string, v: unknown) => {
      filters.push((r) => r[k] === v);
      return b;
    },
    is: (k: string, v: null) => {
      filters.push((r) => r[k] === v);
      return b;
    },
    order: () => b,
    range: () => b,
    not: (k: string, _op: "is", v: null) => {
      filters.push((r) => r[k] !== v);
      return b;
    },
    single: async () => {
      const r = run();
      return { data: r.data?.[0] ?? null, error: r.error };
    },
    maybeSingle: async () => {
      const data = run().data?.[0] ?? null;
      const hook = afterRead;
      afterRead = null;
      hook?.();
      return { data, error: null };
    },
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
  };
  return b;
}

const ROOM = "00000000-0000-4000-8000-0000000000aa";
const V1 = "2026-11-14T12:00:00.123456+00:00";
const V2 = "2026-11-14T12:05:00.654321+00:00";
const room = { id: ROOM, name: "North Freight", timezone: "America/Chicago", enabled_modules: ["loads"], settings: {}, archived_at: null, created_at: V1, updated_at: V1 };

const audit = vi.fn<(e: Record<string, unknown>) => Promise<undefined>>(async () => undefined);
const invite = vi.fn();
const setCookie = vi.fn<(id: string) => Promise<undefined>>(async () => undefined);
const redirect = vi.fn((to: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${to};307;` });
});
let isPlatformAdmin = true;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirect(to) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from }) }));
vi.mock("@/lib/platform/audit", () => ({ recordPlatformAuditEvent: (e: Record<string, unknown>) => audit(e) }));
vi.mock("@/lib/platform/invites", () => ({ inviteToRoom: (r: unknown) => invite(r) }));
const sendEmail = vi.fn();
vi.mock("@/lib/email/send", () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a), emailConfigured: () => true }));
vi.mock("@/lib/shell/cookie-options", () => ({ writeActiveRoomCookie: (id: string) => setCookie(id) }));
vi.mock("@/lib/auth/guards", async () => {
  const { ActionError } = await import("./action-error");
  return {
    requirePlatform: async () => {
      if (!isPlatformAdmin) throw new ActionError("forbidden");
      return { userId: "p1", profile: { full_name: "Pat Platform" }, isPlatformAdmin: true, memberships: [], organization: null, member: null, timezone: "America/Chicago" };
    },
  };
});

import { MODULES } from "@/lib/rights/modules";
import { ActionError } from "./action-error";
import { createRoom, enterRoom, setRoomArchived, updateRoom } from "./platform-rooms";

beforeEach(() => {
  writes.length = 0;
  afterRead = null;
  insertError = null;
  isPlatformAdmin = true;
  audit.mockClear();
  invite.mockReset();
  sendEmail.mockReset().mockResolvedValue({ sent: false, reason: "not_configured" });
  setCookie.mockClear();
  redirect.mockClear();
  tables.organizations = [{ ...room }];
});

const form = (entries: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) for (const one of Array.isArray(v) ? v : [v]) f.append(k, one);
  return f;
};
const newRoom = (extra: Record<string, string | string[]> = {}) => form({ name: "South Haul", timezone: "America/Denver", enabled_modules: ["loads", "admin", "trucks"], ...extra });
const SAVED_NOT_RECORDED = "The change was saved but could not be recorded in the history. The server log has the details.";
const outcome = { kind: "created", memberId: "m1", userId: "u9", inviteLink: "http://localhost:3200/auth/callback?token_hash=x&type=invite", voided: false, firstInvitedBy: null, otherRooms: [], existingMember: false, delivered: true };

describe("createRoom", () => {
  it("refuses everyone but a platform admin before reading the form", async () => {
    isPlatformAdmin = false;
    await expect(createRoom(undefined, newRoom())).rejects.toMatchObject({ code: "forbidden" });
    expect(writes).toEqual([]);
  });

  it("validates before writing", async () => {
    expect(await createRoom(undefined, newRoom({ name: " " }))).toMatchObject({ field: "name", error: "Enter the room name." });
    expect(await createRoom(undefined, newRoom({ owner_email: "nope", owner_name: "Dana" }))).toMatchObject({ field: "ownerEmail" });
    expect(await createRoom(undefined, newRoom({ owner_email: "dana@example.com" }))).toMatchObject({ field: "ownerName" });
    expect(writes).toEqual([]);
  });

  it("creates a room without an owner; admin is not stored", async () => {
    const res = await createRoom(undefined, newRoom());
    expect(res.roomId).toBeTruthy();
    expect(res.inviteLink).toBeUndefined();
    expect(writes).toEqual([{ table: "organizations", op: "insert", patch: { name: "South Haul", timezone: "America/Denver", enabled_modules: ["loads", "trucks"] } }]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ organizationId: res.roomId, action: "organization.created" }));
    expect(invite).not.toHaveBeenCalled();
  });

  it("invites the owner of the new room as the platform, with the box as posted", async () => {
    invite.mockResolvedValue(outcome);
    const res = await createRoom(undefined, newRoom({ owner_email: " Dana@Example.com ", owner_name: "Dana Kowal", add_existing: "on" }));
    expect(invite).toHaveBeenCalledWith({
      organizationId: res.roomId,
      email: "dana@example.com",
      fullName: "Dana Kowal",
      title: null,
      moduleAccess: {},
      isOwner: true,
      actor: { kind: "platform", userId: "p1" },
      addExisting: true,
      inviterName: expect.any(String),
    });
    expect(res).toMatchObject({ inviteLink: outcome.inviteLink, roomName: "South Haul" });
    const member = audit.mock.calls.map((c) => c[0]).find((e) => e.action === "member.invited")!;
    expect(JSON.stringify(member)).not.toContain("token_hash");
    expect(JSON.stringify(member)).not.toContain("dana@example.com");
  });

  it("an existing account without the box: an invitation (join email), the same result, and a note for the platform admin", async () => {
    invite.mockResolvedValue({ ...outcome, kind: "invited", userId: "" });
    sendEmail.mockResolvedValue({ sent: true });
    const res = await createRoom(undefined, newRoom({ owner_email: "dana@example.com", owner_name: "Dana Kowal" }));
    expect(res).toMatchObject({ ownerMemberId: "m1", emailSent: true, emailTo: "dana@example.com" });
    expect(res.notice).toMatch(/invitation/);
    expect((sendEmail.mock.calls[0][0] as { subject: string }).subject).toBe("You were invited to join South Haul on TMS");
    const member = audit.mock.calls.map((c) => c[0]).find((e) => e.action === "member.invited")!;
    expect(member.payload).toMatchObject({ outcome: "created", membership: "created" });
  });

  it("an invitation the database did not send: nothing goes out, the result reads as sent", async () => {
    invite.mockResolvedValue({ ...outcome, kind: "invited", userId: "", delivered: false });
    const res = await createRoom(undefined, newRoom({ owner_email: "dana@example.com", owner_name: "Dana Kowal" }));
    expect(sendEmail).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ownerMemberId: "m1", emailSent: true, emailTo: "dana@example.com" });
    expect(res.inviteLink).toBeUndefined();
  });

  it("emails the owner's link; the audit records only that it was sent", async () => {
    invite.mockResolvedValue(outcome);
    sendEmail.mockResolvedValue({ sent: true });
    const res = await createRoom(undefined, newRoom({ owner_email: "dana@example.com", owner_name: "Dana Kowal" }));
    expect(res).toMatchObject({ ownerMemberId: outcome.memberId, emailSent: true, emailTo: "dana@example.com" });
    // Emailed: the link never reaches the browser.
    expect(res.inviteLink).toBeUndefined();
    expect(JSON.stringify(res)).not.toContain("token_hash");
    const msg = sendEmail.mock.calls[0][0] as { to: string; subject: string; text: string };
    expect(msg).toMatchObject({ to: "dana@example.com", subject: "Pat Platform invited you to join South Haul on TMS" });
    expect(msg.text).toContain(outcome.inviteLink);
    const member = audit.mock.calls.map((c) => c[0]).find((e) => e.action === "member.invited")!;
    expect(member.payload).not.toHaveProperty("email_sent");
  });

  it("a failed email keeps the room and the owner; the link stays on the server", async () => {
    invite.mockResolvedValue(outcome);
    sendEmail.mockResolvedValue({ sent: false, reason: "refused" });
    const res = await createRoom(undefined, newRoom({ owner_email: "dana@example.com", owner_name: "Dana Kowal" }));
    expect(res).toMatchObject({ ownerMemberId: outcome.memberId, emailSent: false, emailFailed: true, emailTo: "dana@example.com" });
    expect(res.inviteLink).toBeUndefined();
    expect(JSON.stringify(res)).not.toContain("token_hash");
    expect(res.ownerError).toBeUndefined();
  });

  it("no owner, no email", async () => {
    await createRoom(undefined, newRoom());
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("keeps the room when the owner cannot be invited, and says why", async () => {
    invite.mockRejectedValue(new ActionError("invite_existing_account"));
    const res = await createRoom(undefined, newRoom({ owner_email: "dana@example.com", owner_name: "Dana Kowal" }));
    expect(res.roomId).toBeTruthy();
    expect(res.error).toBeUndefined();
    expect(res.ownerError).toBe("An account with this email already exists. Tick Add existing account and reset its password to take it over.");
    expect(tables.organizations).toHaveLength(2);
  });

  it("keeps the room when the invite fails unexpectedly", async () => {
    invite.mockRejectedValue(new Error("network down"));
    const res = await createRoom(undefined, newRoom({ owner_email: "dana@example.com", owner_name: "Dana Kowal" }));
    expect(res).toMatchObject({ roomId: expect.any(String), ownerError: "We could not create the invite. Try again." });
  });

  it("an audit failure after the room exists is reported, not thrown", async () => {
    audit.mockRejectedValueOnce(new ActionError("audit_failed"));
    const res = await createRoom(undefined, newRoom());
    expect(res).toMatchObject({ roomId: expect.any(String), auditError: SAVED_NOT_RECORDED });
    expect(res.auditError).not.toContain("Tell your admin");
  });

  it("a failed insert creates nothing and invites nobody", async () => {
    insertError = { code: "XX000", message: "boom" };
    invite.mockResolvedValue(outcome);
    const res = await createRoom(undefined, newRoom({ owner_email: "dana@example.com", owner_name: "Dana Kowal" }));
    expect(res).toEqual({ error: "We could not save that. Try again." });
    expect(invite).not.toHaveBeenCalled();
  });
});

const editForm = (version: string, extra: Record<string, string | string[]> = {}) =>
  form({ room_id: ROOM, updated_at: version, name: "North Freight LLC", timezone: "America/Chicago", enabled_modules: ["loads", "drivers"], ...extra });

describe("updateRoom", () => {
  it("saves the changed fields and records them as before/after", async () => {
    expect(await updateRoom(undefined, editForm(V1))).toEqual({ saved: true });
    expect(tables.organizations[0]).toMatchObject({ name: "North Freight LLC", enabled_modules: ["loads", "drivers"] });
    expect(audit).toHaveBeenCalledWith({
      organizationId: ROOM,
      entityType: "organization",
      entityId: ROOM,
      action: "organization.updated",
      payload: { before: { name: "North Freight", enabled_modules: ["loads"] }, after: { name: "North Freight LLC", enabled_modules: ["loads", "drivers"] } },
    });
  });

  it("a save with nothing changed writes nothing", async () => {
    expect(await updateRoom(undefined, form({ room_id: ROOM, updated_at: V1, name: "North Freight", timezone: "America/Chicago", enabled_modules: ["admin", "loads"] }))).toEqual({ saved: true });
    expect(writes).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses a stale form and writes nothing", async () => {
    tables.organizations[0].updated_at = V2;
    expect((await updateRoom(undefined, editForm(V1))).error).toBe("This was changed by someone else. Reload and try again.");
    expect(writes).toEqual([]);
  });

  it("the UPDATE filters on the posted version: a change committed after the read is not overwritten", async () => {
    afterRead = () => Object.assign(tables.organizations[0], { updated_at: V2, name: "Renamed meanwhile" });
    expect((await updateRoom(undefined, editForm(V1))).error).toBe("This was changed by someone else. Reload and try again.");
    expect(tables.organizations[0].name).toBe("Renamed meanwhile");
  });

  it("an audit failure after the save says the change was saved, without an error", async () => {
    audit.mockRejectedValueOnce(new ActionError("audit_failed"));
    const res = await updateRoom(undefined, editForm(V1));
    expect(res).toEqual({ saved: true, auditError: SAVED_NOT_RECORDED });
    expect(tables.organizations[0]).toMatchObject({ name: "North Freight LLC" });
  });

  it("refuses a malformed id or a missing version without reading", async () => {
    expect((await updateRoom(undefined, editForm(V1, { room_id: "x" }))).error).toBe("Some fields are not valid. Check them and try again.");
    expect((await updateRoom(undefined, editForm(""))).error).toBe("Some fields are not valid. Check them and try again.");
  });
});

describe("setRoomArchived", () => {
  it("archives once, records it, and a repeat changes nothing", async () => {
    await setRoomArchived(ROOM, true);
    expect(tables.organizations[0].archived_at).toEqual(expect.any(String));
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit.mock.calls[0][0]).toMatchObject({ action: "organization.archived", payload: { before: { archived_at: null } } });
    await setRoomArchived(ROOM, true);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(writes.filter((w) => w.op === "update")).toHaveLength(1);
  });

  it("restores an archived room", async () => {
    tables.organizations[0].archived_at = V1;
    await setRoomArchived(ROOM, false);
    expect(tables.organizations[0].archived_at).toBeNull();
    expect(audit.mock.calls[0][0]).toMatchObject({ action: "organization.restored", payload: { before: { archived_at: V1 }, after: { archived_at: null } } });
  });

  it("an audit failure after the archive is reported, not thrown; the room stays archived", async () => {
    audit.mockRejectedValueOnce(new ActionError("audit_failed"));
    expect(await setRoomArchived(ROOM, true)).toEqual({ auditError: SAVED_NOT_RECORDED });
    expect(tables.organizations[0].archived_at).toEqual(expect.any(String));
  });

  it("returns an empty result on success and on a repeat", async () => {
    expect(await setRoomArchived(ROOM, true)).toEqual({});
    expect(await setRoomArchived(ROOM, true)).toEqual({});
  });

  it("refuses bad input and unknown rooms", async () => {
    await expect(setRoomArchived("nope", true)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(setRoomArchived(ROOM, "yes" as unknown as boolean)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(setRoomArchived("00000000-0000-4000-8000-0000000000bb", true)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("enterRoom", () => {
  it("sets the active-room cookie and goes to the room's home", async () => {
    await expect(enterRoom(ROOM)).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(setCookie).toHaveBeenCalledWith(ROOM);
    // The room's home is the home screen when a built module with a group on it is switched on (the fixture
    // room has "loads" on), else the first built module with a page, else the settings page.
    const on = MODULES.filter((m) => m.built && room.enabled_modules.includes(m.key));
    const home = on.some((m) => ["loads", "accounting", "safety", "maintenance"].includes(m.key)) ? "/home" : (on.find((m) => m.href !== null)?.href ?? "/settings/profile");
    expect(redirect).toHaveBeenCalledWith(home);
  });

  it("refuses an archived or unknown room without touching the cookie", async () => {
    tables.organizations[0].archived_at = V1;
    await expect(enterRoom(ROOM)).rejects.toMatchObject({ code: "room_archived" });
    await expect(enterRoom("00000000-0000-4000-8000-0000000000bb")).rejects.toMatchObject({ code: "not_found" });
    await expect(enterRoom("nope")).rejects.toMatchObject({ code: "invalid_input" });
    expect(setCookie).not.toHaveBeenCalled();
  });

  it("refuses everyone but a platform admin", async () => {
    isPlatformAdmin = false;
    await expect(enterRoom(ROOM)).rejects.toMatchObject({ code: "forbidden" });
    expect(setCookie).not.toHaveBeenCalled();
  });
});

// Decision 9: no second live room of the same name from the platform side.
describe("room names (decision 9)", () => {
  const other = (extra: Record<string, unknown> = {}) => ({ ...room, id: "00000000-0000-4000-8000-0000000000bb", name: "South  haul ", ...extra });

  it("create refuses a live room's name (case and spaces ignored) under the name field, before writing", async () => {
    tables.organizations.push(other());
    expect(await createRoom(undefined, newRoom())).toEqual({ error: "A company with this name already exists.", field: "name" });
    expect(writes).toEqual([]);
  });

  it("an archived room's name is free", async () => {
    tables.organizations.push(other({ archived_at: V1 }));
    expect((await createRoom(undefined, newRoom())).roomId).toBeTruthy();
  });

  it("a rename to another live room's name is refused; a change of case of its own name is not", async () => {
    tables.organizations.push(other());
    const edit = (name: string) => form({ room_id: ROOM, updated_at: V1, name, timezone: "America/Chicago", enabled_modules: ["loads"] });
    expect(await updateRoom(undefined, edit("SOUTH HAUL"))).toEqual({ error: "A company with this name already exists.", field: "name" });
    expect(writes).toEqual([]);
    expect(await updateRoom(undefined, edit("NORTH freight"))).toEqual({ saved: true });
  });

  it("restoring a room whose name a live room now has is refused: rename first", async () => {
    tables.organizations = [{ ...room, archived_at: V1 }, other({ name: "north freight" })];
    await expect(setRoomArchived(ROOM, false)).rejects.toMatchObject({ code: "room_name_taken_restore" });
    expect(writes).toEqual([]);
    tables.organizations[1].archived_at = V1;
    expect(await setRoomArchived(ROOM, false)).toEqual({});
  });
});
