import "@testing-library/jest-dom/vitest";
import { act, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { fileSizeText, mergeFiles, PhoneFilePicker } from "./phone-file-picker";
import { PHONE_QUERY } from "./phone-sheet";

const realMatch = window.matchMedia;
/** A screen of `phone` width as far as matchMedia goes. */
function screenIs(phone: boolean) {
  window.matchMedia = ((q: string) => ({ matches: q === PHONE_QUERY ? phone : false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
}
beforeEach(() => screenIs(true));
afterEach(() => {
  window.matchMedia = realMatch;
});

function Harness({ multiple = false }: { multiple?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <form>
      <label htmlFor="f">File</label>
      <input ref={ref} id="f" type="file" multiple={multiple} className="max-md:hidden" />
      <PhoneFilePicker target={ref} accept="application/pdf,image/png" multiple={multiple} />
    </form>
  );
}

const file = (name: string, size = 1200) => new File([new Uint8Array(size)], name, { type: "image/png" });

describe("PhoneFilePicker", () => {
  it("adds after the chosen files for a multiple input, replaces for a single one", () => {
    const a = file("a.png");
    const b = file("b.png");
    const c = file("c.png");
    expect(mergeFiles([a], [b, c], true)).toEqual([a, b, c]);
    expect(mergeFiles([a], [b, c], false)).toEqual([c]);
  });

  it("says a file's size in KB or MB", () => {
    expect(fileSizeText(200)).toBe("1 KB");
    expect(fileSizeText(340_000)).toBe("340 KB");
    expect(fileSizeText(1_250_000)).toBe("1.3 MB");
  });

  it("offers the camera and the phone's own picker, as labelled file inputs, on a phone only", () => {
    render(<Harness />);
    const photo = screen.getByLabelText("Take photo") as HTMLInputElement;
    expect(photo).toHaveAttribute("type", "file");
    expect(photo).toHaveAttribute("capture", "environment");
    expect(photo).toHaveAttribute("accept", "image/*");
    const choose = screen.getByLabelText("Choose file") as HTMLInputElement;
    expect(choose).toHaveAttribute("accept", "application/pdf,image/png");
    expect(choose).not.toHaveAttribute("capture");
    expect(photo.closest(".md\\:hidden")).not.toBeNull();
    // The form's own input keeps its label.
    expect(screen.getByLabelText("File")).toHaveAttribute("id", "f");
  });

  it("is not there at all on a desktop: one file input, one File label", () => {
    screenIs(false);
    render(<Harness />);
    expect(screen.queryByLabelText("Take photo")).toBeNull();
    expect(screen.queryByLabelText(/file/i)).toHaveAttribute("id", "f");
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(1);
  });

  it("lists what the form's input holds, by name and size", () => {
    render(<Harness multiple />);
    expect(screen.getByLabelText("Choose files")).toHaveAttribute("multiple");
    expect(screen.queryByRole("list", { name: "Ready to send" })).toBeNull();
    const target = screen.getByLabelText("File") as HTMLInputElement;
    Object.defineProperty(target, "files", { configurable: true, value: [file("IMG_2041.png", 2_400_000), file("bol.png")] });
    act(() => {
      target.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const items = screen.getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual(["IMG_2041.png2.4 MB", "bol.png1 KB"]);
  });
});
