import { cleanup, render } from "@testing-library/react";
import { PageMotion } from "./page-motion";

let pathname = "/loads";
let search = "";
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useSearchParams: () => new URLSearchParams(search) }));

const animate = vi.fn();
let reduce = false;

function Page() {
  return (
    <main id="main">
      <PageMotion />
    </main>
  );
}

beforeEach(() => {
  pathname = "/loads";
  search = "";
  reduce = false;
  animate.mockClear();
  // jsdom has neither: the component must also work without them (the last test).
  HTMLElement.prototype.animate = animate as unknown as HTMLElement["animate"];
  window.matchMedia = ((query: string) => ({ matches: reduce && query.includes("reduce") })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe("PageMotion", () => {
  it("does not fade the first page of a visit", () => {
    render(<Page />);
    expect(animate).not.toHaveBeenCalled();
  });

  it("fades <main> in, opacity only, when the path changes", () => {
    const { rerender } = render(<Page />);
    pathname = "/trucks";
    rerender(<Page />);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.contexts[0]).toBe(document.getElementById("main"));
    const [frames, options] = animate.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions];
    expect(frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(options.duration).toBeLessThanOrEqual(200);
    // The same page rendered again stays still.
    rerender(<Page />);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("fades when the page's tab changes, and stays still for a filter, a search or an opened card", () => {
    const { rerender } = render(<Page />);
    for (const still of ["q=acme", "id=1", "sort=name&page=2"]) {
      search = still;
      rerender(<Page />);
    }
    expect(animate).not.toHaveBeenCalled();
    search = "tab=billed&q=acme";
    rerender(<Page />);
    expect(animate).toHaveBeenCalledTimes(1);
    search = "tab=billed&id=1";
    rerender(<Page />);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("stays still when the system asks for reduced motion", () => {
    reduce = true;
    const { rerender } = render(<Page />);
    pathname = "/trucks";
    rerender(<Page />);
    expect(animate).not.toHaveBeenCalled();
  });

  it("does nothing, and does not throw, where the browser cannot animate", () => {
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
    delete (window as { matchMedia?: unknown }).matchMedia;
    const { rerender } = render(<Page />);
    pathname = "/trucks";
    expect(() => rerender(<Page />)).not.toThrow();
  });
});
