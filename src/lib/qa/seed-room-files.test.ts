// Room files (migration 0035): the seed's files are ones the app could have saved
// (a kind of the owner's list, a named unit of the demo master data).
import { DEMO_ROOM_FILES, buildPdf } from "../../../scripts/seed-data/documents";
import { DEMO_MASTER_DATA } from "../../../scripts/seed-data/master-data";
import { isRoomFileKind } from "@/lib/documents/room-file-kinds";
import { roomFilePath } from "@/lib/documents/room-file-paths";

const ORG = "11111111-1111-4111-8111-111111111111";
const FILE = "22222222-2222-4222-8222-222222222222";

describe("seed: room files", () => {
  it("every file has a kind its owner takes, a pdf name, and a live demo truck when it sits on one", () => {
    expect(DEMO_ROOM_FILES.some((f) => f.owner.type === "truck")).toBe(true);
    expect(DEMO_ROOM_FILES.some((f) => f.owner.type === "company")).toBe(true);
    for (const f of DEMO_ROOM_FILES) {
      expect(isRoomFileKind(f.owner.type, f.kind)).toBe(true);
      expect(f.name).toMatch(/\.pdf$/);
      if (f.owner.type === "truck") expect(DEMO_MASTER_DATA.trucks.map((t) => t.unit_number)).toContain(f.owner.unit);
    }
    expect(new Set(DEMO_ROOM_FILES.map((f) => f.name)).size).toBe(DEMO_ROOM_FILES.length);
  });

  it("the object names the seed builds are well-formed and the bytes are a small pdf", () => {
    expect(roomFilePath(ORG, { type: "company", id: ORG }, FILE, "pdf")).toBe(`${ORG}/company/${ORG}/${FILE}.pdf`);
    const bytes = buildPdf("Demo file: x");
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect(bytes.length).toBeLessThan(2000);
  });
});
