import { ActionError } from "@/lib/actions/action-error";
import { errorMessage } from "@/lib/errors/messages";
import { assertRoom, isSessionRoom, ROOM_FIELD, roomChanged } from "./room";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const inA = { organization: { id: A } };

const form = (room?: string) => {
  const f = new FormData();
  if (room !== undefined) f.set(ROOM_FIELD, room);
  return f;
};

describe("the room a form was opened in", () => {
  it("is accepted only when it names the session's room", () => {
    expect(isSessionRoom(inA, A)).toBe(true);
    expect(isSessionRoom(inA, A.toUpperCase())).toBe(true);
    expect(isSessionRoom(inA, B)).toBe(false);
    expect(isSessionRoom(inA, "")).toBe(false);
    expect(isSessionRoom(inA, null)).toBe(false);
    expect(isSessionRoom(inA, undefined)).toBe(false);
    expect(isSessionRoom(inA, ` ${A}`)).toBe(false);
    expect(isSessionRoom({ organization: null }, A)).toBe(false);
  });

  it("a form without the field, or with another room, has changed room", () => {
    expect(roomChanged(inA, form(A))).toBe(false);
    expect(roomChanged(inA, form(B))).toBe(true);
    expect(roomChanged(inA, form())).toBe(true);
    const file = new FormData();
    file.set(ROOM_FIELD, new Blob([A]));
    expect(roomChanged(inA, file)).toBe(true);
  });

  it("assertRoom throws ActionError(room_changed) on a mismatch or absence", () => {
    expect(() => assertRoom(inA, A)).not.toThrow();
    for (const bad of [B, "", null, undefined, 42]) {
      try {
        assertRoom(inA, bad);
        throw new Error("did not throw");
      } catch (e) {
        expect(e).toBeInstanceOf(ActionError);
        expect((e as ActionError).code).toBe("room_changed");
      }
    }
  });

  it("room_changed has its sentence", () => {
    expect(errorMessage("room_changed")).toBe("You switched company in another tab. Reload this page.");
  });
});
