import type { SessionContext } from "@/lib/auth/session";
import type { Organization, OrganizationMember } from "@/types/database";
import { cleanName, isThemeChoice, isUuid, parseNavMode, parseTimezoneChoice, roomVerdict } from "./choices";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

function org(id: string, archived_at: string | null = null): Organization {
  return { id, name: id, timezone: "America/Chicago", enabled_modules: [], settings: {}, archived_at, created_at: "", updated_at: "" };
}
function member(orgId: string, is_active = true): OrganizationMember {
  return { id: `m-${orgId}`, organization_id: orgId, user_id: "u", is_owner: false, is_active, title: null, module_access: {}, created_at: "", updated_at: "" };
}
function s(over: Partial<Pick<SessionContext, "memberships" | "isPlatformAdmin">> = {}) {
  return { memberships: [{ organization: org(A), member: member(A) }], isPlatformAdmin: false, ...over };
}

describe("roomVerdict", () => {
  it("own active membership in a live room: ok without a lookup", () => {
    expect(roomVerdict(s(), A)).toBe("ok");
  });
  it("inactive membership: forbidden", () => {
    expect(roomVerdict(s({ memberships: [{ organization: org(A), member: member(A, false) }] }), A)).toBe("forbidden");
  });
  it("archived room of a membership: forbidden", () => {
    expect(roomVerdict(s({ memberships: [{ organization: org(A, "2026-11-01T00:00:00Z"), member: member(A) }] }), A)).toBe("forbidden");
  });
  it("foreign room: forbidden for a member, without a lookup", () => {
    expect(roomVerdict(s(), B)).toBe("forbidden");
    expect(roomVerdict(s(), B, { id: B, archived_at: null })).toBe("forbidden");
  });
  it("platform admin: foreign room needs a lookup, then ok only for a live room with that id", () => {
    const admin = s({ isPlatformAdmin: true });
    expect(roomVerdict(admin, B)).toBe("lookup");
    expect(roomVerdict(admin, B, { id: B, archived_at: null })).toBe("ok");
    expect(roomVerdict(admin, B, { id: B, archived_at: "2026-11-01T00:00:00Z" })).toBe("forbidden");
    expect(roomVerdict(admin, B, null)).toBe("forbidden");
    expect(roomVerdict(admin, B, { id: A, archived_at: null })).toBe("forbidden");
  });
  it("malformed id: invalid", () => {
    for (const id of ["", "x", `${A} `, "00000000-0000-4000-8000-00000000000g", 42, null, undefined, { id: A }]) {
      expect(roomVerdict(s({ isPlatformAdmin: true }), id)).toBe("invalid");
    }
  });
});

describe("enums", () => {
  it("parseNavMode accepts only full and rail", () => {
    expect(parseNavMode("full")).toBe("full");
    expect(parseNavMode("rail")).toBe("rail");
    for (const v of ["Rail", "", null, undefined, 1, ["rail"]]) expect(parseNavMode(v)).toBeNull();
  });
  it("isThemeChoice accepts only the three choices", () => {
    for (const v of ["system", "light", "dark"]) expect(isThemeChoice(v)).toBe(true);
    for (const v of ["Dark", "neon", "", null, undefined, 0]) expect(isThemeChoice(v)).toBe(false);
  });
  it("isUuid", () => {
    expect(isUuid(A)).toBe(true);
    expect(isUuid(A.toUpperCase())).toBe(true);
    expect(isUuid(A.slice(1))).toBe(false);
  });
});

describe("cleanName", () => {
  it("trims and collapses whitespace", () => {
    expect(cleanName("  Bob   Carter\tJr ")).toBe("Bob Carter Jr");
  });
  it("strips control and bidirectional-override characters", () => {
    expect(cleanName("Bob\u0000\u0007 Carter\u007f\u0085")).toBe("Bob Carter");
    expect(cleanName("‮evil‬ ⁦Name⁩‏؜")).toBe("evil Name");
    expect(cleanName("\n\r")).toBe("");
  });
  it("keeps ordinary letters, accents and emoji joiners", () => {
    expect(cleanName("José Ñúñez")).toBe("José Ñúñez");
    expect(cleanName("Ann 👩‍🔧")).toBe("Ann 👩‍🔧");
  });
  it("is not fooled by non-strings", () => {
    expect(cleanName(null)).toBe("");
    expect(cleanName(42)).toBe("");
  });
});

describe("parseTimezoneChoice", () => {
  it("an allowed zone, or null for 'Same as company'; anything else is refused (undefined)", () => {
    expect(parseTimezoneChoice("America/Anchorage")).toBe("America/Anchorage");
    expect(parseTimezoneChoice(null)).toBeNull();
    expect(parseTimezoneChoice("")).toBeNull();
    for (const bad of ["Europe/Paris", "america/chicago", " America/Chicago", undefined, 1, ["America/Chicago"]]) expect(parseTimezoneChoice(bad), String(bad)).toBeUndefined();
  });
});
