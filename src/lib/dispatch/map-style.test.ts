// Stream R (R-6, fix round 1 ruling 2): an image the base style asks for but its sprite lacks
// ("Image "circle-11" could not be loaded" on /live, dark theme) is answered with an empty,
// transparent image through the map's own image-missing event; the style itself is not changed.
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
    answerMissingImage(map, { id: "circle-11" });
    expect(map.addImage).toHaveBeenCalledTimes(1);
    const img = map.images.get("circle-11")!;
    expect([img.width, img.height]).toEqual([1, 1]);
    expect(Array.from(img.data)).toEqual([0, 0, 0, 0]);
  });

  it("leaves an image the map has alone, and adds each missing id once", () => {
    const map = fakeMap(["star-11"]);
    answerMissingImage(map, { id: "star-11" });
    expect(map.addImage).not.toHaveBeenCalled();
    answerMissingImage(map, { id: "circle-11" });
    answerMissingImage(map, { id: "circle-11" });
    expect(map.addImage).toHaveBeenCalledTimes(1);
    expect(map.images.get("star-11")!.width).toBe(9);
  });

  it("ignores an event without a usable id", () => {
    const map = fakeMap();
    for (const e of [{ id: "" }, {} as { id: string }, { id: 7 as unknown as string }]) answerMissingImage(map, e);
    expect(map.addImage).not.toHaveBeenCalled();
  });
});
