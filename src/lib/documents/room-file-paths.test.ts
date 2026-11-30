import { isRoomFilePathFor, parseRoomFilePath, roomFilePath, type RoomFileOwner } from "./room-file-paths";

const ORG = "6f1c1f9e-2b7a-4c55-9a1e-3d2b8c4e5f60";
const OWNER_ID = "0b5e7d3a-91c4-4f2e-8a6b-7c9d1e2f3a4b";
const FILE = "c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f";
const truck: RoomFileOwner = { type: "truck", id: OWNER_ID };

describe("roomFilePath", () => {
  it("builds <org>/<owner_type>/<owner id>/<uuid>.<ext>", () => {
    expect(roomFilePath(ORG, truck, FILE, "pdf")).toBe(`${ORG}/truck/${OWNER_ID}/${FILE}.pdf`);
    expect(roomFilePath(ORG, { type: "company", id: ORG }, FILE, "tif")).toBe(`${ORG}/company/${ORG}/${FILE}.tif`);
  });

  it("throws on upper-case uuids, a foreign extension or a foreign owner type", () => {
    expect(() => roomFilePath(ORG.toUpperCase(), truck, FILE, "pdf")).toThrow();
    expect(() => roomFilePath(ORG, { type: "truck", id: OWNER_ID.toUpperCase() }, FILE, "pdf")).toThrow();
    expect(() => roomFilePath(ORG, truck, "x", "pdf")).toThrow();
    expect(() => roomFilePath(ORG, truck, FILE, "exe" as never)).toThrow();
    expect(() => roomFilePath(ORG, { type: "load", id: OWNER_ID } as never, FILE, "pdf")).toThrow();
  });

  it("throws when a company owner id is not the room id", () => {
    expect(() => roomFilePath(ORG, { type: "company", id: OWNER_ID }, FILE, "pdf")).toThrow();
  });
});

describe("parseRoomFilePath", () => {
  it("round-trips every owner type and extension", () => {
    for (const type of ["truck", "trailer", "accident", "company"] as const) {
      for (const ext of ["pdf", "jpg", "png", "heic", "tif"] as const) {
        const owner = { type, id: type === "company" ? ORG : OWNER_ID };
        expect(parseRoomFilePath(roomFilePath(ORG, owner, FILE, ext))).toEqual({ org: ORG, owner, file: FILE, ext });
      }
    }
  });

  it("returns null for anything malformed", () => {
    for (const p of [
      "",
      `${ORG}/load/${OWNER_ID}/${FILE}.pdf`,
      `${ORG}/truck/${OWNER_ID}/${FILE}.exe`,
      `${ORG}/truck/${OWNER_ID}/${FILE}.jpeg`,
      `${ORG}/truck/${OWNER_ID}/${FILE}.pdf/`,
      `${ORG}/truck/${OWNER_ID}/${FILE}`,
      `${ORG}/${OWNER_ID}/${FILE}.pdf`,
      `${ORG.toUpperCase()}/truck/${OWNER_ID}/${FILE}.pdf`,
      `${ORG}/company/${OWNER_ID}/${FILE}.pdf`,
      `../${ORG}/truck/${OWNER_ID}/${FILE}.pdf`,
      `${ORG}/truck/../${OWNER_ID}/${FILE}.pdf`,
    ]) expect(parseRoomFilePath(p), p).toBeNull();
  });
});

describe("isRoomFilePathFor", () => {
  const good = `${ORG}/truck/${OWNER_ID}/${FILE}.pdf`;
  const other = "11111111-1111-4111-8111-111111111111";
  it("is true for the same room and owner", () => {
    expect(isRoomFilePathFor(good, ORG, truck)).toBe(true);
  });
  it("is false for another room, owner type or owner id", () => {
    expect(isRoomFilePathFor(good, other, truck)).toBe(false);
    expect(isRoomFilePathFor(good, ORG, { type: "trailer", id: OWNER_ID })).toBe(false);
    expect(isRoomFilePathFor(good, ORG, { type: "truck", id: other })).toBe(false);
  });
  it("is false for a company path whose owner id is not the room id", () => {
    const foreign = `${ORG}/company/${OWNER_ID}/${FILE}.pdf`;
    expect(isRoomFilePathFor(foreign, ORG, { type: "company", id: OWNER_ID })).toBe(false);
    expect(isRoomFilePathFor(`${ORG}/company/${ORG}/${FILE}.pdf`, ORG, { type: "company", id: ORG })).toBe(true);
  });
  it("is false for upper-case uuids, traversal and a foreign extension", () => {
    expect(isRoomFilePathFor(good.toUpperCase(), ORG, truck)).toBe(false);
    expect(isRoomFilePathFor(`../${good}`, ORG, truck)).toBe(false);
    expect(isRoomFilePathFor(`${ORG}/truck/${OWNER_ID}/${FILE}.exe`, ORG, truck)).toBe(false);
  });
});
