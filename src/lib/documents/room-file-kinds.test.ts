import { isRoomFileKind, ROOM_FILE_KIND_LABELS, ROOM_FILE_KINDS, ROOM_FILE_MODULE } from "./room-file-kinds";

describe("ROOM_FILE_KINDS", () => {
  it("lists the kinds of each owner type in the spec's order", () => {
    expect(ROOM_FILE_KINDS.truck).toEqual(["registration", "insurance", "inspection", "title", "lease", "photo", "other"]);
    expect(ROOM_FILE_KINDS.trailer).toEqual(ROOM_FILE_KINDS.truck);
    expect(ROOM_FILE_KINDS.accident).toEqual(["police_report", "insurance_claim", "photo", "repair_estimate", "driver_statement", "citation", "other"]);
    expect(ROOM_FILE_KINDS.company).toEqual(["insurance_certificate", "operating_authority", "w9", "ifta_license", "other"]);
  });

  it("labels every kind", () => {
    for (const kinds of Object.values(ROOM_FILE_KINDS)) for (const k of kinds) expect(ROOM_FILE_KIND_LABELS[k]).toBeTruthy();
    expect(ROOM_FILE_KIND_LABELS.police_report).toBe("Police report");
    expect(ROOM_FILE_KIND_LABELS.w9).toBe("W-9");
    expect(ROOM_FILE_KIND_LABELS.ifta_license).toBe("IFTA license");
    expect(Object.keys(ROOM_FILE_KIND_LABELS)).toHaveLength(16);
  });
});

describe("isRoomFileKind", () => {
  it("accepts a kind of that owner only", () => {
    expect(isRoomFileKind("truck", "registration")).toBe(true);
    expect(isRoomFileKind("accident", "photo")).toBe(true);
    expect(isRoomFileKind("truck", "police_report")).toBe(false);
    expect(isRoomFileKind("company", "photo")).toBe(false);
  });

  it("is false for non-strings and inherited property names", () => {
    expect(isRoomFileKind("truck", "constructor")).toBe(false);
    expect(isRoomFileKind("truck", undefined)).toBe(false);
    expect(isRoomFileKind("truck", 5)).toBe(false);
    expect(isRoomFileKind("constructor" as never, "other")).toBe(false);
  });
});

describe("ROOM_FILE_MODULE", () => {
  it("maps owners to modules", () => {
    expect(ROOM_FILE_MODULE).toEqual({ truck: "trucks", trailer: "trailers", accident: "safety", company: "admin" });
  });
});
