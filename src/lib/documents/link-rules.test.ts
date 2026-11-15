import {
  LINK_MAX_FILES,
  LINK_TTL_DAYS,
  LINK_OPEN_BILLING_STATUSES,
  UPLOAD_LINK_COLUMNS,
  linkExpiresAt,
  linkIssueProblem,
  linkUsability,
} from "./link-rules";

const now = new Date("2026-11-15T18:00:00Z");
const live = { expires_at: "2026-11-29T18:00:00Z", revoked_at: null, archived_at: null, uploads_count: 0 };
const load = { status: "delivered", billing_status: "not_ready", archived_at: null } as const;

describe("link constants", () => {
  it("lives 14 days and takes 30 files", () => {
    expect(LINK_TTL_DAYS).toBe(14);
    expect(LINK_MAX_FILES).toBe(30);
    expect(linkExpiresAt(new Date("2026-11-15T18:00:00.000Z")).toISOString()).toBe("2026-11-29T18:00:00.000Z");
  });

  it("keeps billing open up to ready_to_bill", () => {
    expect(LINK_OPEN_BILLING_STATUSES).toEqual(["not_ready", "missing_paperwork", "ready_to_bill"]);
  });

  it("lists every client-readable column of load_upload_links and never token_hash", () => {
    expect(UPLOAD_LINK_COLUMNS).not.toContain("token_hash");
    expect([...UPLOAD_LINK_COLUMNS].sort()).toEqual(
      ["archived_at", "created_at", "created_by", "expires_at", "id", "load_id", "organization_id", "revoked_at", "updated_at", "uploads_count"],
    );
  });
});

describe("linkUsability (mirrors upload_link_resolve)", () => {
  it("is usable with the files left", () => {
    expect(linkUsability(live, load, now)).toEqual({ usable: true, left: 30 });
    expect(linkUsability({ ...live, uploads_count: 29 }, { ...load, status: "at_receiver" }, now)).toEqual({ usable: true, left: 1 });
  });

  it("refuses a revoked or archived link", () => {
    expect(linkUsability({ ...live, revoked_at: "2026-11-15T17:00:00Z" }, load, now)).toEqual({ usable: false, reason: "revoked" });
    expect(linkUsability({ ...live, archived_at: "2026-11-15T17:00:00Z" }, load, now)).toEqual({ usable: false, reason: "revoked" });
  });

  it("refuses at the expiry instant and after it", () => {
    expect(linkUsability(live, load, new Date("2026-11-29T17:59:59.999Z")).usable).toBe(true);
    expect(linkUsability(live, load, new Date("2026-11-29T18:00:00Z"))).toEqual({ usable: false, reason: "expired" });
  });

  it("refuses a full link", () => {
    expect(linkUsability({ ...live, uploads_count: 30 }, load, now)).toEqual({ usable: false, reason: "full" });
  });

  it("refuses when the load is cancelled, archived or billing went past ready_to_bill", () => {
    expect(linkUsability(live, { ...load, status: "cancelled" }, now)).toEqual({ usable: false, reason: "load_closed" });
    expect(linkUsability(live, { ...load, archived_at: "2026-11-15T00:00:00Z" }, now)).toEqual({ usable: false, reason: "load_closed" });
    expect(linkUsability(live, { ...load, billing_status: "ready_to_bill" }, now).usable).toBe(true);
    expect(linkUsability(live, { ...load, billing_status: "billed" }, now)).toEqual({ usable: false, reason: "load_closed" });
    expect(linkUsability(live, { ...load, billing_status: "paid" }, now)).toEqual({ usable: false, reason: "load_closed" });
  });

  it("names the closed load before the link's own state, as one answer anyway", () => {
    expect(linkUsability({ ...live, revoked_at: "2026-11-15T17:00:00Z" }, { ...load, status: "cancelled" }, now)).toEqual({ usable: false, reason: "load_closed" });
  });
});

describe("linkIssueProblem (mirrors upload_link_issue)", () => {
  it("allows a live load whose billing is open", () => {
    expect(linkIssueProblem({ status: "booked", billing_status: "not_ready", archived_at: null })).toBeNull();
    expect(linkIssueProblem({ ...load, billing_status: "ready_to_bill" })).toBeNull();
  });
  it("refuses an archived, cancelled or billed load with the database's codes", () => {
    expect(linkIssueProblem({ ...load, archived_at: "2026-11-15T00:00:00Z" })).toBe("not_found");
    expect(linkIssueProblem({ ...load, status: "cancelled" })).toBe("load_cancelled");
    expect(linkIssueProblem({ ...load, billing_status: "billed" })).toBe("billing_started");
  });
});
