// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
const saveTableSettings = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/actions/table-prefs", () => ({ saveTableSettings: (...a: unknown[]) => saveTableSettings(...a) }));

import { TrailersToggle } from "./trailers-toggle";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("TrailersToggle", () => {
  it("hides the trailers, then refreshes", async () => {
    saveTableSettings.mockResolvedValue({ ok: true });
    render(<TrailersToggle shown />);
    const button = screen.getByRole("button", { name: "Hide trailers" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(saveTableSettings).toHaveBeenCalledWith("fleet", { showTrailers: false });
  });

  it("shows the trailers again", async () => {
    saveTableSettings.mockResolvedValue({ ok: true });
    render(<TrailersToggle shown={false} />);
    const button = screen.getByRole("button", { name: "Show trailers" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(saveTableSettings).toHaveBeenCalledWith("fleet", { showTrailers: true });
  });
});
