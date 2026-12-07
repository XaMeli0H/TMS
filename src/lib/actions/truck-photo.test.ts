// "Request new photo" actions (0052): the guard first, the room, the truck id checked,
// one audit row for a request; refresh is not audited; codes become the card's messages.
import { ActionError } from "./action-error";
import { errorMessage } from "@/lib/errors/messages";

const ROOM = "11111111-1111-4111-8111-111111111111";
const T1 = "22222222-2222-4222-8222-222222222222";

const order: string[] = [];
const audit = vi.fn();
let guardFails: ActionError | null = null;
let requestAnswer: { ok: true } | { ok: false; code: string } = { ok: true };
let refreshAnswer = "pending";
const request = vi.fn();
const refreshFn = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (m: string, level: string) => {
    order.push(`guard:${m}:${level}`);
    if (guardFails) throw guardFails;
    return { userId: "u1", organization: { id: ROOM } };
  },
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async (e: unknown) => audit(e) }));
vi.mock("@/lib/telematics/photo-request", () => ({
  requestTruckPhoto: async (...args: unknown[]) => {
    order.push("request");
    request(...args);
    return requestAnswer;
  },
  refreshTruckPhoto: async (...args: unknown[]) => {
    order.push("refresh");
    refreshFn(...args);
    return refreshAnswer;
  },
}));

import { refreshTruckPhotoAction, requestTruckPhotoAction } from "./truck-photo";

beforeEach(() => {
  order.length = 0;
  audit.mockClear();
  request.mockClear();
  refreshFn.mockClear();
  guardFails = null;
  requestAnswer = { ok: true };
  refreshAnswer = "pending";
});

describe("requestTruckPhotoAction", () => {
  it("runs the guard first, at dispatch edit", async () => {
    guardFails = new ActionError("forbidden");
    await expect(requestTruckPhotoAction(ROOM, T1)).rejects.toThrow("forbidden");
    expect(order).toEqual(["guard:dispatch:edit"]);
  });

  it("refuses another room and a bad truck id before asking", async () => {
    await expect(requestTruckPhotoAction("99999999-9999-4999-8999-999999999999", T1)).rejects.toThrow("room_changed");
    await expect(requestTruckPhotoAction(ROOM, "not-a-uuid")).rejects.toThrow("not_found");
    expect(request).not.toHaveBeenCalled();
  });

  it("asks for the session's room and user, and audits truck.photo_requested", async () => {
    expect(await requestTruckPhotoAction(ROOM, T1)).toEqual({ ok: true });
    expect(request).toHaveBeenCalledWith(ROOM, T1, "u1");
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "truck", entityId: T1, action: "truck.photo_requested", payload: {} });
  });

  it("a refusal is the card's message and is not audited", async () => {
    requestAnswer = { ok: false, code: "no_permission" };
    const r = await requestTruckPhotoAction(ROOM, T1);
    expect(r).toEqual({ ok: false, error: "photo_no_permission" });
    if (!r.ok) expect(errorMessage(r.error)).toBe("Your Samsara token can't request photos. Add the Write Media Retrieval permission in Samsara.");
    for (const code of ["already_requested", "not_linked", "unavailable", "rate_limited"]) {
      requestAnswer = { ok: false, code };
      const x = await requestTruckPhotoAction(ROOM, T1);
      expect(x).toEqual({ ok: false, error: `photo_${code}` });
      if (!x.ok) expect(errorMessage(x.error)).not.toBe(errorMessage("an_unknown_code_for_this_test"));
    }
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("refreshTruckPhotoAction", () => {
  it("runs the guard first, at dispatch edit, then the room", async () => {
    guardFails = new ActionError("forbidden");
    await expect(refreshTruckPhotoAction(ROOM, T1)).rejects.toThrow("forbidden");
    expect(order).toEqual(["guard:dispatch:edit"]);
    guardFails = null;
    await expect(refreshTruckPhotoAction("99999999-9999-4999-8999-999999999999", T1)).rejects.toThrow("room_changed");
  });

  it("answers the state for the session's room and writes no audit row", async () => {
    refreshAnswer = "fulfilled";
    expect(await refreshTruckPhotoAction(ROOM, T1)).toEqual({ state: "fulfilled" });
    expect(refreshFn).toHaveBeenCalledWith(ROOM, T1);
    expect(audit).not.toHaveBeenCalled();
  });
});
