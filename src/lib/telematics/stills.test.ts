const eqCalls: [string, unknown][] = [];
let result: { data: unknown; error: unknown } = { data: null, error: null };
let selected = "";
let table = "";
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const b: Record<string, unknown> = {};
    b.select = (c: string) => ((selected = c), b);
    b.eq = (k: string, v: unknown) => (eqCalls.push([k, v]), b);
    b.maybeSingle = async () => result;
    return { from: (t: string) => ((table = t), b) };
  },
}));

import { readStillLink } from "./stills";

const ROOM = "11111111-1111-4111-8111-111111111111";
const TRUCK = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  eqCalls.length = 0;
  result = { data: { url: "https://media.test/a.jpg?sig=secret", url_expires_at: "2026-11-29T20:00:00Z" }, error: null };
});

describe("readStillLink", () => {
  it("reads the truck's row in the room with the service client", async () => {
    expect(await readStillLink(ROOM, TRUCK)).toEqual({ url: "https://media.test/a.jpg?sig=secret", expiresAt: "2026-11-29T20:00:00Z" });
    expect(table).toBe("truck_camera_stills");
    expect(selected).toBe("url, url_expires_at");
    expect(eqCalls).toEqual([["organization_id", ROOM], ["truck_id", TRUCK]]);
  });

  it("is null without a row, and on a failed read without logging the link", async () => {
    result = { data: null, error: null };
    expect(await readStillLink(ROOM, TRUCK)).toBeNull();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    result = { data: null, error: { code: "XX000", message: "row https://media.test/a.jpg?sig=secret" } };
    expect(await readStillLink(ROOM, TRUCK)).toBeNull();
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
    log.mockRestore();
  });
});
