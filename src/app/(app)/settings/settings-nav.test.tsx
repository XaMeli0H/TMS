// The Settings strip: Profile for everyone; Company for every member of a room
// (it is the room's page, so without a room it is not offered); the admin
// sections for a room admin.
import { cleanup, render, screen, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({ usePathname: () => "/settings/profile", useSearchParams: () => new URLSearchParams() }));

import { SETTINGS_SECTIONS } from "./sections";
import { SettingsNav } from "./settings-nav";

afterEach(cleanup);

const tabs = () =>
  within(screen.getByRole("navigation", { name: "Settings sections" }))
    .getAllByRole("link")
    .map((a) => a.textContent);

describe("the Settings strip", () => {
  it("without a room offers Profile only (a platform admin outside every room)", () => {
    render(<SettingsNav showAdmin={false} inRoom={false} />);
    expect(tabs()).toEqual(["Profile"]);
  });

  it("a member of a room has Profile and Company", () => {
    render(<SettingsNav showAdmin={false} inRoom />);
    expect(tabs()).toEqual(["Profile", "Company"]);
  });

  it("a room admin has every section, in strip order", () => {
    render(<SettingsNav showAdmin inRoom />);
    expect(tabs()).toEqual(SETTINGS_SECTIONS.map((s) => s.label));
  });
});
