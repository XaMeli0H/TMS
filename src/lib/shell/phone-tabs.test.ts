import { activePhoneTab, MENU_HREF, PHONE_TAB_COUNT, phoneTabs, type NavGroup, type NavItem } from "./nav";

const item = (key: NavItem["key"], label: string, href: string): NavItem => ({ key, label, href, icon: "box" });
const LOADS = item("loads", "Loads", "/loads");
const DOCS = item("documents", "Unconfirmed uploads", "/loads/documents");
const LIVE = item("dispatch", "Live map", "/live");
const PLANNER = item("planner", "Planner", "/planner");
const DRIVERS = item("drivers", "Drivers", "/drivers");
const TRUCKS = item("trucks", "Trucks", "/trucks");
const CUSTOMERS = item("customers", "Customers", "/customers");
const ACCOUNTING = item("accounting", "Accounting", "/accounting");
const SETTINGS = item("settings", "Settings", "/settings/profile");

const groups = (...items: NavItem[]): NavGroup[] => [{ key: "g", label: "G", items }, { key: "settings", label: "Settings", items: [SETTINGS] }];

describe("phoneTabs (docs/mobile.md: the phone's tab bar)", () => {
  it("takes the first four permitted destinations in the agreed order, whatever the menu order", () => {
    const all = groups(CUSTOMERS, TRUCKS, DRIVERS, ACCOUNTING, PLANNER, LIVE, DOCS, LOADS);
    expect(phoneTabs(all).map((t) => t.key)).toEqual(["loads", "dispatch", "planner", "accounting"]);
    expect(PHONE_TAB_COUNT).toBe(4);
  });

  it("skips what the session may not open and fills from further down the order", () => {
    // A dispatcher without accounting: Drivers comes in.
    expect(phoneTabs(groups(LOADS, LIVE, PLANNER, DRIVERS, TRUCKS)).map((t) => t.label)).toEqual(["Loads", "Live map", "Planner", "Drivers"]);
    // Accounting only, with loads: two tabs.
    expect(phoneTabs(groups(LOADS, DOCS, ACCOUNTING)).map((t) => t.label)).toEqual(["Loads", "Accounting"]);
  });

  it("never offers a page outside the order (Settings, Customers, Unconfirmed uploads stay in Menu)", () => {
    expect(phoneTabs(groups(CUSTOMERS, DOCS))).toEqual([]);
  });
});

describe("activePhoneTab", () => {
  const g = groups(LOADS, DOCS, LIVE, CUSTOMERS);
  it("marks the tab of the page, also below it", () => {
    expect(activePhoneTab(g, "/loads")).toBe("loads");
    expect(activePhoneTab(g, "/live")).toBe("dispatch");
  });
  it("marks Menu for the menu itself and for a page that has no tab (the longest match decides: /loads/documents is not Loads)", () => {
    expect(activePhoneTab(g, MENU_HREF)).toBe("menu");
    expect(activePhoneTab(g, "/customers")).toBe("menu");
    expect(activePhoneTab(g, "/loads/documents")).toBe("menu");
    expect(activePhoneTab(g, "/settings/team")).toBe("menu");
  });
});
