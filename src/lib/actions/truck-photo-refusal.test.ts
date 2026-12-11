// refreshTruckPhotoAction when the provider refused the request: the reason goes to the card
// as the state, the live page is re-read (the request is closed), and nothing is audited.
// Beside truck-photo.test.ts.
import { errorMessage } from "@/lib/errors/messages";

const ROOM = "11111111-1111-4111-8111-111111111111";
const T1 = "22222222-2222-4222-8222-222222222222";

const audit = vi.fn();
const revalidate = vi.fn();
let refreshAnswer = "pending";

vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidate(...a) }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async () => ({ userId: "u1", organization: { id: ROOM } }),
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async (e: unknown) => audit(e) }));
vi.mock("@/lib/telematics/photo-request", () => ({
  requestTruckPhoto: async () => ({ ok: true }),
  refreshTruckPhoto: async () => refreshAnswer,
}));

import { refreshTruckPhotoAction } from "./truck-photo";

beforeEach(() => {
  audit.mockClear();
  revalidate.mockClear();
});

describe("refreshTruckPhotoAction: the provider's refusal", () => {
  it("answers the reason and re-reads the live page, with no audit row", async () => {
    for (const state of ["no_footage", "upload_failed", "no_newer"]) {
      revalidate.mockClear();
      refreshAnswer = state;
      expect(await refreshTruckPhotoAction(ROOM, T1)).toEqual({ state });
      expect(revalidate).toHaveBeenCalledTimes(1);
      expect(revalidate).toHaveBeenCalledWith("/live");
    }
    expect(audit).not.toHaveBeenCalled();
  });

  it("the photo coming in re-reads the page too; a waiting request does not", async () => {
    refreshAnswer = "fulfilled";
    await refreshTruckPhotoAction(ROOM, T1);
    expect(revalidate).toHaveBeenCalledTimes(1);
    revalidate.mockClear();
    for (const state of ["pending", "stale"]) {
      refreshAnswer = state;
      expect(await refreshTruckPhotoAction(ROOM, T1)).toEqual({ state });
    }
    expect(revalidate).not.toHaveBeenCalled();
  });

  it("each reason has its own message for the card", () => {
    const unknown = errorMessage("an_unknown_code_for_this_test");
    expect(errorMessage("photo_no_footage")).toBe("Samsara has no camera footage for that moment. The camera may have been off. Try again when the truck is running.");
    expect(errorMessage("photo_upload_failed")).toBe("Samsara could not get the photo from the camera. Try again.");
    expect(errorMessage("photo_no_newer")).toBe("Samsara has no newer photo than this one. The camera may be off.");
    expect(errorMessage("photo_no_newer")).not.toBe(unknown);
    expect(errorMessage("photo_no_footage")).not.toBe(unknown);
    expect(errorMessage("photo_upload_failed")).not.toBe(unknown);
  });
});
