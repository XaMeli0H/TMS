import { emptyFilters } from "@/lib/grid/url-state";
import type { GridState } from "@/lib/grid/types";
import { invitationRow, memberSignInAt, memberStatus, signInBeforeJoining, viewTeam, type TeamMember } from "./view";

const row = (id: string, extra: Partial<TeamMember>): TeamMember => ({
  id,
  userId: `u${id}`,
  name: "",
  email: `${id}@example.test`,
  title: null,
  isOwner: false,
  isActive: true,
  moduleAccess: {},
  status: "active",
  lastSignInAt: null,
  memberSince: "2020-01-01T00:00:00Z",
  updatedAt: "2026-11-14T12:00:00Z",
  account: { authUser: true, claim: null, enrolled: true, emailMismatch: false, halfFinished: false, isPlatformAdmin: false, rooms: ["r"] },
  ...extra,
});

const state = (patch: Partial<GridState> = {}): GridState => ({ tab: null, sort: null, filters: emptyFilters(), q: "", page: 1, id: null, ...patch });

const rows = [
  row("1", { name: "Dana Kowal", title: "Dispatcher", lastSignInAt: "2026-11-10T10:00:00Z" }),
  row("2", { name: "ben foster", status: "invited" }),
  row("3", { name: "Ray Banks", status: "deactivated", isActive: false, lastSignInAt: "2026-11-12T10:00:00Z" }),
];

describe("memberStatus", () => {
  it("deactivated wins, then invited", () => {
    expect(memberStatus(false, true)).toBe("deactivated");
    expect(memberStatus(true, true)).toBe("invited");
    expect(memberStatus(true, false)).toBe("active");
  });
});

describe("viewTeam", () => {
  it("sorts by name case-insensitively by default", () => {
    expect(viewTeam(rows, state()).map((r) => r.id)).toEqual(["2", "1", "3"]);
  });

  it("sorts by last sign-in, never-signed-in first when ascending", () => {
    expect(viewTeam(rows, state({ sort: { key: "last_sign_in", dir: "desc" } })).map((r) => r.id)).toEqual(["3", "1", "2"]);
  });

  it("filters by status and searches name, email and title", () => {
    expect(viewTeam(rows, state({ filters: { ...emptyFilters(), enums: { status: ["invited", "deactivated"] } } })).map((r) => r.id)).toEqual(["2", "3"]);
    expect(viewTeam(rows, state({ q: "dispatch" })).map((r) => r.id)).toEqual(["1"]);
    expect(viewTeam(rows, state({ q: "3@EXAMPLE" })).map((r) => r.id)).toEqual(["3"]);
  });

  it("does not reorder the input array", () => {
    const input = [...rows];
    viewTeam(input, state({ sort: { key: "email", dir: "desc" } }));
    expect(input.map((r) => r.id)).toEqual(["1", "2", "3"]);
  });
});

// R-10: a member who has not finished the invite has no sign-in to show, whatever Auth recorded
// (opening the invite link signs the account in once).
describe("memberSignInAt (R-10)", () => {
  it("null while invited; the recorded time once the invite is finished", () => {
    const at = "2026-11-14T15:00:00Z";
    expect(memberSignInAt(row("1", { status: "invited", lastSignInAt: at }))).toBeNull();
    expect(memberSignInAt(row("2", { status: "active", lastSignInAt: at }))).toBe(at);
    expect(memberSignInAt(row("3", { status: "deactivated", lastSignInAt: at }))).toBe(at);
  });
  it("the Last sign-in sort reads it the same way", () => {
    const invited = row("1", { status: "invited", lastSignInAt: "2026-11-14T15:00:00Z" });
    const active = row("2", { status: "active", lastSignInAt: "2026-11-01T15:00:00Z" });
    expect(viewTeam([invited, active], state({ sort: { key: "last_sign_in", dir: "desc" } })).map((m) => m.id)).toEqual(["2", "1"]);
  });
});

describe("invitationRow: a room invitation looks like a new account's invite (migration 0026)", () => {
  const ROOM = "room-a";
  const inv = { id: "i1", organization_id: ROOM, user_id: "u-existing", kind: "existing" as const, email: "lee@example.com", full_name: "Lee Typed", title: "Dispatcher", is_owner: false, is_active: true, module_access: { loads: "view" as const }, created_at: "2026-11-17T10:00:00+00:00", updated_at: "2026-11-17T10:00:00+00:00" };

  it("Invited, the typed name, no last sign-in, the invitation's id", () => {
    const row = invitationRow(inv, ROOM);
    expect(row).toMatchObject({ id: "i1", name: "Lee Typed", email: "lee@example.com", status: "invited", lastSignInAt: null, isActive: true });
    expect(memberSignInAt(row)).toBeNull();
  });

  it("deactivated reads Deactivated and still shows no sign-in", () => {
    const row = invitationRow({ ...inv, is_active: false }, ROOM);
    expect(row.status).toBe("deactivated");
    expect(memberSignInAt(row)).toBeNull();
  });

  it("bound to no account yet: still Invited, with a placeholder id that is no user's", () => {
    const row = invitationRow({ ...inv, user_id: null }, ROOM);
    expect(row.status).toBe("invited");
    expect(row.userId).toBe("i1");
  });
});

describe("H1: a new account's pending row and an existing account's look the same on the team screen", () => {
  const ROOM = "room-a";
  const base = { organization_id: ROOM, email: "x@example.com", full_name: "Typed", title: null, is_owner: false, is_active: true, module_access: { loads: "view" as const }, created_at: "2026-11-17T10:00:00+00:00", updated_at: "2026-11-17T10:00:00+00:00" };
  it("every field but the hidden account id is the same, whatever the kind, bound or not", () => {
    const strip = (m: ReturnType<typeof invitationRow>) => ({ ...m, userId: "-", account: { ...m.account, claim: m.account.claim && { ...m.account.claim, userId: "-" } } });
    const a = strip(invitationRow({ ...base, id: "i1", user_id: "u-new", kind: "new" }, ROOM));
    const b = strip(invitationRow({ ...base, id: "i1", user_id: "u-old", kind: "existing" }, ROOM));
    const c = strip(invitationRow({ ...base, id: "i1", user_id: null, kind: null }, ROOM));
    expect(a).toEqual(b);
    expect(c).toEqual(b);
    expect(a.status).toBe("invited");
  });
});

describe("L1: no sign-in older than the membership", () => {
  it("a sign-in before joining reads as none; the first one after joining shows", () => {
    const m = row("j", { memberSince: "2026-11-17T12:00:00Z", lastSignInAt: "2026-11-10T08:00:00Z" });
    expect(signInBeforeJoining(m)).toBe(true);
    expect(memberSignInAt(m)).toBeNull();
    const later = row("j", { memberSince: "2026-11-17T12:00:00Z", lastSignInAt: "2026-11-18T08:00:00Z" });
    expect(memberSignInAt(later)).toBe("2026-11-18T08:00:00Z");
  });
});
