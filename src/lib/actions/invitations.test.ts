// The person's answer to a room invitation (migration 0026): the session guard
// first, the database acts for the session's own account only, Join keeps the
// active room as it was, Decline says so on the page. The token goes only to
// the database call.
const TOKEN = "B".repeat(43);
const ROOM = "00000000-0000-4000-8000-0000000000aa";
const calls: string[] = [];
const join = vi.fn();
const decline = vi.fn();
const setCookie = vi.fn(async (id: string) => void calls.push(`cookie ${id}`));
const revalidatePath = vi.fn();
let session: Record<string, unknown> | null;

vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/lib/auth/guards", () => ({
  requireSession: async () => {
    calls.push("guard");
    if (!session) throw Object.assign(new Error("NEXT_REDIRECT"), { to: "/login" });
    return session;
  },
}));
vi.mock("@/lib/platform/room-invitations", () => ({
  joinWithInvitation: (...a: unknown[]) => (calls.push("join"), join(...a)),
  declineWithInvitation: (...a: unknown[]) => (calls.push("decline"), decline(...a)),
}));
vi.mock("@/lib/shell/cookie-options", () => ({ writeActiveRoomCookie: (id: string) => setCookie(id) }));

import { declineRoomInvitation, joinRoomInvitation } from "./invitations";

const form = (token = TOKEN) => {
  const f = new FormData();
  f.set("token_hash", token);
  return f;
};
const redirectOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { to?: string }).to;
  }
  throw new Error("no redirect");
};
const page = `/auth/callback?token_hash=${TOKEN}&type=invite&step=invitation`;

beforeEach(() => {
  calls.length = 0;
  session = { userId: "u-person", organization: { id: ROOM } };
  join.mockReset().mockResolvedValue({ status: "joined", organizationId: "room-new", memberId: "m-new" });
  decline.mockReset().mockResolvedValue("declined");
  setCookie.mockClear();
  revalidatePath.mockClear();
});

describe("joinRoomInvitation", () => {
  it("signed out: the guard answers first, nothing else runs", async () => {
    session = null;
    expect(await redirectOf(joinRoomInvitation(form()))).toBe("/login");
    expect(calls).toEqual(["guard"]);
  });

  it("joins as the session's own account, keeps this browser's room active, and goes home", async () => {
    expect(await redirectOf(joinRoomInvitation(form()))).toBe("/");
    expect(join).toHaveBeenCalledWith(TOKEN, "u-person");
    expect(calls).toEqual(["guard", "join", `cookie ${ROOM}`]);
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("a person in no room yet: no room is pinned", async () => {
    session = { userId: "u-person", organization: null };
    await redirectOf(joinRoomInvitation(form()));
    expect(setCookie).not.toHaveBeenCalled();
  });

  it.each(["wrong_account", "invalid", "expired"] as const)("%s: back to the link's page, which says why; nothing pinned", async (status) => {
    join.mockResolvedValue({ status });
    expect(await redirectOf(joinRoomInvitation(form()))).toBe(page);
    expect(setCookie).not.toHaveBeenCalled();
  });

  it("not ready (its own first invite unfinished): the page asks for the password first", async () => {
    join.mockResolvedValue({ status: "not_ready" });
    expect(await redirectOf(joinRoomInvitation(form()))).toBe(`${page}&answer=not_ready`);
  });

  it("a malformed token never reaches the database", async () => {
    expect(await redirectOf(joinRoomInvitation(form("short")))).toBe("/login?error=link_invalid");
    expect(join).not.toHaveBeenCalled();
  });
});

describe("declineRoomInvitation", () => {
  it("declines as the session's own account; the page says so", async () => {
    expect(await redirectOf(declineRoomInvitation(form()))).toBe(`${page}&answer=declined`);
    expect(decline).toHaveBeenCalledWith(TOKEN, "u-person");
    expect(calls).toEqual(["guard", "decline"]);
    expect(setCookie).not.toHaveBeenCalled();
  });

  it("refused (another account's link, used, expired): the page as it is", async () => {
    decline.mockResolvedValue("wrong_account");
    expect(await redirectOf(declineRoomInvitation(form()))).toBe(page);
  });

  it("signed out: the guard answers first", async () => {
    session = null;
    expect(await redirectOf(declineRoomInvitation(form()))).toBe("/login");
    expect(decline).not.toHaveBeenCalled();
  });
});
