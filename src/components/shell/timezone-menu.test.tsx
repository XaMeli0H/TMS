import { act, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/shell", () => ({ setTimezone: vi.fn(async () => undefined) }));
vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn() }));

import { setTimezone } from "@/lib/actions/shell";
import { timezoneMenuModel } from "@/lib/shell/timezone";
import { TimezoneMenu } from "./timezone-menu";

const NOW = new Date("2026-11-16T12:00:00Z");

function setup(personal: string | null = null) {
  render(<TimezoneMenu model={timezoneMenuModel(personal, "America/Chicago", NOW)} />);
  return screen.getByLabelText("Time zone", { selector: "summary" });
}

beforeEach(() => vi.mocked(setTimezone).mockClear());

describe("TimezoneMenu", () => {
  it("shows the short name of the zone times are shown in, with the accessible name 'Time zone'", () => {
    const trigger = setup();
    expect(trigger).toHaveTextContent("CT");
    expect(trigger.querySelector("[title]")).toHaveAttribute("title", "Times are shown in Central time (CT), the company's zone");
  });

  it("two clicks: open, choose a zone; the choice is saved", async () => {
    const trigger = setup();
    fireEvent.click(trigger);
    const panel = screen.getByRole("group", { name: "Time zone" });
    expect(screen.getByRole("button", { name: "Same as company (Central)" })).toHaveAttribute("aria-current", "true");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Pacific (PT)" }));
    });
    expect(setTimezone).toHaveBeenCalledWith("America/Los_Angeles");
    expect(panel.closest("details")!.open).toBe(false);
  });

  it("'Same as company' saves null; choosing the zone already chosen saves nothing", async () => {
    const trigger = setup("America/Los_Angeles");
    expect(trigger).toHaveTextContent("PT");
    fireEvent.click(trigger);
    expect(screen.getByRole("button", { name: "Pacific (PT)" })).toHaveAttribute("aria-current", "true");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Pacific (PT)" }));
    });
    expect(setTimezone).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Same as company (Central)" }));
    });
    expect(setTimezone).toHaveBeenCalledWith(null);
  });

  it("is reachable from the keyboard: ArrowDown opens it on the first choice", () => {
    const trigger = setup();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: "Same as company (Central)" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("button", { name: "Same as company (Central)" }), { key: "End" });
    expect(screen.getByRole("button", { name: "Hawaii (HST)" })).toHaveFocus();
  });

  it("a refused save says so next to the control", async () => {
    vi.mocked(setTimezone).mockRejectedValueOnce(Object.assign(new Error("x"), { digest: "save_failed" }));
    const trigger = setup();
    fireEvent.click(trigger);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Eastern (ET)" }));
    });
    expect(screen.getByRole("alert")).not.toBeEmptyDOMElement();
  });
});
