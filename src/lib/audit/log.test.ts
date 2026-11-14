import { ActionError } from "@/lib/actions/action-error";
import { recordAuditEvent } from "./log";

const rpc = vi.fn();
const from = vi.fn();
let session: { userId: string } | null = { userId: "u-1" };

vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => session }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc, from }) }));

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: null, error: null });
  from.mockReset();
  session = { userId: "u-1" };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("recordAuditEvent", () => {
  it("writes through record_audit_event, never a direct insert, and passes no actor", async () => {
    await recordAuditEvent({ organizationId: "org-1", entityType: "truck", entityId: "t-1", action: "update", payload: { changes: {} } });
    expect(from).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("record_audit_event", {
      p_org: "org-1",
      p_entity_type: "truck",
      p_entity_id: "t-1",
      p_action: "update",
      p_payload: { changes: {} },
    });
  });

  it("sends an empty object when there is no payload", async () => {
    await recordAuditEvent({ organizationId: "org-1", entityType: "truck", entityId: "t-1", action: "create" });
    expect(rpc.mock.calls[0][1].p_payload).toEqual({});
  });

  it("turns a refusal into audit_failed (the caller says: saved but not recorded)", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "forbidden" } });
    await expect(recordAuditEvent({ organizationId: "org-1", entityType: "truck", entityId: "t-1", action: "update" })).rejects.toEqual(new ActionError("audit_failed"));
  });

  it("refuses without a session before calling the database", async () => {
    session = null;
    await expect(recordAuditEvent({ organizationId: "org-1", entityType: "truck", entityId: "t-1", action: "update" })).rejects.toEqual(new ActionError("unauthenticated"));
    expect(rpc).not.toHaveBeenCalled();
  });
});
