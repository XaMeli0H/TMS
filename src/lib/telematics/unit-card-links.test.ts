import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("tests pass their own client");
  },
}));

import { fakeAdmin } from "./testing/fake-admin";
import { samsaraWebUrl, unitCardTelematics } from "./unit-card-links";

const A = "00000000-0000-4000-8000-0000000000aa";
const B = "00000000-0000-4000-8000-0000000000bb";
type Row = Record<string, unknown>;
const LINK = "https://cloud.samsara.com/o/1/fleet/video_library";

function db(conn: Row | null, truck: Row = {}) {
  return fakeAdmin({
    tables: {
      telematics_connections: [
        ...(conn ? [{ organization_id: A, provider: "samsara", config: {}, is_enabled: true, video_library_url: null, ...conn }] : []),
        { organization_id: B, provider: "samsara", config: {}, is_enabled: true, video_library_url: LINK },
      ],
      trucks: [{ id: "t1", organization_id: A, external_vehicle_id: "v1", archived_at: null, ...truck }],
    },
  }).client;
}

describe("samsaraWebUrl", () => {
  it("maps the saved region to Samsara's web app; a custom base URL has none", () => {
    expect(samsaraWebUrl(undefined)).toBe("https://cloud.samsara.com");
    expect(samsaraWebUrl("https://api.samsara.com")).toBe("https://cloud.samsara.com");
    expect(samsaraWebUrl("https://api.eu.samsara.com")).toBe("https://cloud.eu.samsara.com");
    expect(samsaraWebUrl("https://api.ca.samsara.com")).toBe("https://cloud.ca.samsara.com");
    expect(samsaraWebUrl("https://evil.example")).toBeNull();
  });
});

describe("unitCardTelematics", () => {
  it("gives Samsara's links and allows a photo for a linked truck of an enabled Samsara room", async () => {
    expect(await unitCardTelematics(A, "t1", { admin: db({ config: { baseUrl: "https://api.eu.samsara.com" }, video_library_url: LINK }) })).toEqual({
      samsara: { webUrl: "https://cloud.eu.samsara.com", videoLibraryUrl: LINK },
      canRequestPhoto: true,
    });
  });
  it("the simulator has no Samsara links but may request a photo", async () => {
    expect(await unitCardTelematics(A, "t1", { admin: db({ provider: "simulator" }) })).toEqual({ samsara: null, canRequestPhoto: true });
  });
  it("on the simulator every truck of the room is linked (its vehicle is sim-<truck id>), with or without a stored id; an archived one is not", async () => {
    expect(await unitCardTelematics(A, "t1", { admin: db({ provider: "simulator" }, { external_vehicle_id: null }) })).toEqual({ samsara: null, canRequestPhoto: true });
    expect(await unitCardTelematics(A, "t1", { admin: db({ provider: "simulator" }, { external_vehicle_id: null, archived_at: "2026-12-01T00:00:00Z" }) })).toMatchObject({ canRequestPhoto: false });
    expect(await unitCardTelematics(A, "t9", { admin: db({ provider: "simulator" }) })).toMatchObject({ canRequestPhoto: false });
  });
  it("no photo for an unlinked or archived truck, a switched-off connection, or a room without one; never another room's link", async () => {
    expect(await unitCardTelematics(A, "t1", { admin: db({}, { external_vehicle_id: null }) })).toMatchObject({ canRequestPhoto: false });
    expect(await unitCardTelematics(A, "t1", { admin: db({}, { archived_at: "2026-12-01T00:00:00Z" }) })).toMatchObject({ canRequestPhoto: false });
    expect(await unitCardTelematics(A, "t1", { admin: db({ is_enabled: false }) })).toMatchObject({ samsara: { videoLibraryUrl: null }, canRequestPhoto: false });
    expect(await unitCardTelematics(A, "t1", { admin: db(null) })).toEqual({ samsara: null, canRequestPhoto: false });
  });
  it("a failed read hides the extras instead of breaking the card", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { from: () => { throw new Error("down"); } } as unknown as SupabaseClient;
    expect(await unitCardTelematics(A, "t1", { admin: broken })).toEqual({ samsara: null, canRequestPhoto: false });
    err.mockRestore();
  });
});
