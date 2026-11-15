import { documentPath, isDocumentPathFor, parseDocumentPath } from "./paths";

const ORG = "6f1c1f9e-2b7a-4c55-9a1e-3d2b8c4e5f60";
const LOAD = "0b5e7d3a-91c4-4f2e-8a6b-7c9d1e2f3a4b";
const FILE = "c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f";

describe("documentPath", () => {
  it("builds <org>/<load>/<uuid>.<ext>", () => {
    expect(documentPath(ORG, LOAD, FILE, "pdf")).toBe(`${ORG}/${LOAD}/${FILE}.pdf`);
    expect(documentPath(ORG, LOAD, FILE, "tif")).toBe(`${ORG}/${LOAD}/${FILE}.tif`);
  });

  it("refuses anything that is not a lowercase uuid or a stored extension", () => {
    expect(() => documentPath(ORG.toUpperCase(), LOAD, FILE, "pdf")).toThrow();
    expect(() => documentPath("..", LOAD, FILE, "pdf")).toThrow();
    expect(() => documentPath(ORG, `${LOAD}/..`, FILE, "pdf")).toThrow();
    expect(() => documentPath(ORG, LOAD, "evil", "pdf")).toThrow();
    // @ts-expect-error not a stored extension
    expect(() => documentPath(ORG, LOAD, FILE, "jpeg")).toThrow();
    // @ts-expect-error not a stored extension
    expect(() => documentPath(ORG, LOAD, FILE, "exe")).toThrow();
  });
});

describe("parseDocumentPath", () => {
  it("reads back what documentPath builds", () => {
    expect(parseDocumentPath(documentPath(ORG, LOAD, FILE, "heic"))).toEqual({ org: ORG, load: LOAD, file: FILE, ext: "heic" });
  });

  it.each([
    ["no extension", `${ORG}/${LOAD}/${FILE}`],
    ["an unknown extension", `${ORG}/${LOAD}/${FILE}.exe`],
    ["a spelled-out extension", `${ORG}/${LOAD}/${FILE}.jpeg`],
    ["an extra folder", `${ORG}/${LOAD}/x/${FILE}.pdf`],
    ["a missing folder", `${ORG}/${FILE}.pdf`],
    ["traversal", `${ORG}/../${LOAD}/${FILE}.pdf`],
    ["a leading slash", `/${ORG}/${LOAD}/${FILE}.pdf`],
    ["upper case", `${ORG}/${LOAD}/${FILE.toUpperCase()}.pdf`],
    ["a file name", `${ORG}/${LOAD}/rate-con.pdf`],
    ["empty", ""],
  ])("refuses %s", (_label, path) => {
    expect(parseDocumentPath(path)).toBeNull();
  });
});

describe("isDocumentPathFor", () => {
  const path = documentPath(ORG, LOAD, FILE, "pdf");
  it("is true only for the room and load the path names", () => {
    expect(isDocumentPathFor(path, ORG, LOAD)).toBe(true);
    expect(isDocumentPathFor(path, LOAD, ORG)).toBe(false);
    expect(isDocumentPathFor(path, ORG, FILE)).toBe(false);
    expect(isDocumentPathFor("nonsense", ORG, LOAD)).toBe(false);
  });
});
