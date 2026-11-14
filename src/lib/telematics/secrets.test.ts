// The server-only wrapper: a yes/no question about the token never decrypts it.
import { fakeAdmin } from "./testing/fake-admin";

const fake = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import("./testing/fake-admin").fakeAdmin> }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fake.current!.client }));

import { hasRoomToken } from "./secrets";

const ORG = "00000000-0000-4000-8000-0000000000aa";

describe("secrets.hasRoomToken", () => {
  it("asks has_room_secret and never get_room_secret (fix round 1)", async () => {
    fake.current = fakeAdmin({ rpc: (fn) => (fn === "has_room_secret" ? { data: true, error: null } : { data: "fake-token-never-read", error: null }) });
    expect(await hasRoomToken(ORG)).toBe(true);
    expect(fake.current.rpcs).toEqual([{ fn: "has_room_secret", args: { p_org: ORG, p_name: "samsara_token" } }]);
  });
});
