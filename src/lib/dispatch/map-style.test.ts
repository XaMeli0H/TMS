// Stream R (R-6, fix round 2): an image the base style asks for but its sprite lacks
// ("Image "circle-11" could not be loaded" on /live, dark theme) is resolved to an empty,
// transparent image by the map's missing-image resolver (setMissingStyleImageResolver, awaited
// before MapLibre treats the image as missing); the style itself is not changed.
import { answerMissingImage } from "./map-style";

function fakeMap(has: string[] = []) {
  const images = new Map<string, { width: number; height: number; data: Uint8Array }>(has.map((id) => [id, { width: 9, height: 9, data: new Uint8Array(324).fill(255) }]));
  return {
    images,
    hasImage: (id: string) => images.has(id),
    addImage: vi.fn((id: string, img: { width: number; height: number; data: Uint8Array }) => {
      images.set(id, img);
    }),
  };
}

describe("answerMissingImage", () => {
  it("adds a 1×1 fully transparent image under the requested id", () => {
    const map = fakeMap();
    answerMissingImage(map, "circle-11");
    expect(map.addImage).toHaveBeenCalledTimes(1);
    const img = map.images.get("circle-11")!;
    expect([img.width, img.height]).toEqual([1, 1]);
    expect(Array.from(img.data)).toEqual([0, 0, 0, 0]);
  });

  it("leaves an image the map has alone, and adds each missing id once", () => {
    const map = fakeMap(["star-11"]);
    answerMissingImage(map, "star-11");
    expect(map.addImage).not.toHaveBeenCalled();
    answerMissingImage(map, "circle-11");
    answerMissingImage(map, "circle-11");
    expect(map.addImage).toHaveBeenCalledTimes(1);
    expect(map.images.get("star-11")!.width).toBe(9);
  });

  it("ignores an id that is not usable", () => {
    const map = fakeMap();
    for (const id of ["", undefined as unknown as string, 7 as unknown as string]) answerMissingImage(map, id);
    expect(map.addImage).not.toHaveBeenCalled();
  });
});
