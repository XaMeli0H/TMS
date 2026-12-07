import { describe, expect, it } from "vitest";
import { GONE_PATH, openTarget } from "./open";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const session = (active: string | null, rooms: string[] = [A, B], admin = false) => ({
  organization: active ? { id: active } : null,
  isPlatformAdmin: admin,
  memberships: rooms.map((id) => ({ organization: { id, archived_at: null }, member: { is_active: true } })),
});

describe("openTarget", () => {
  it("a notice of the active room opens its page", () => {
    expect(openTarget(session(A), { organization_id: A, href: "/loads?id=L1" })).toEqual({ to: "/loads?id=L1", switchTo: null });
  });
  it("a notice of another room of the user switches the room first", () => {
    expect(openTarget(session(A), { organization_id: B, href: "/loads?id=L1" })).toEqual({ to: "/loads?id=L1", switchTo: B });
  });
  it("a missing row, a room the user left, or an outside address goes to the list", () => {
    expect(openTarget(session(A), null)).toEqual({ to: GONE_PATH, switchTo: null });
    expect(openTarget(session(A, [A]), { organization_id: B, href: "/loads" })).toEqual({ to: GONE_PATH, switchTo: null });
    expect(openTarget(session(A), { organization_id: A, href: "//evil.test/x" })).toEqual({ to: GONE_PATH, switchTo: null });
    expect(openTarget(session(A), { organization_id: A, href: "https://evil.test" })).toEqual({ to: GONE_PATH, switchTo: null });
  });
});
