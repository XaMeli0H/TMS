// Fictional demo data of the foundation: one platform admin, two rooms, their
// people and rights (Task 8). Every name and address here is invented; the
// addresses use the reserved-for-local `.tms.local` domain. Nothing here is real.
//
// The end-to-end checks and later phases are written against these exact
// accounts and rights: change them only together with those.
import { DEFAULT_ENABLED_MODULES, type ModuleAccess, type ModuleKey } from "@/lib/rights/modules";

/** The one password of every demo account. Local only: the seed refuses any non-local database. */
export const DEMO_PASSWORD = "tms-demo-2026";

export type RoomKey = "demo" | "other";

export type DemoRoom = { key: RoomKey; name: string; timezone: string; enabledModules: ModuleKey[] };

export const DEMO_ROOMS: readonly DemoRoom[] = [
  { key: "demo", name: "Demo Carrier", timezone: "America/Chicago", enabledModules: [...DEFAULT_ENABLED_MODULES] },
  { key: "other", name: "Other Carrier", timezone: "America/Chicago", enabledModules: [...DEFAULT_ENABLED_MODULES] },
];

export type DemoAccount = {
  email: string;
  fullName: string;
  /** A platform_admins row; such an account is in no room. */
  platformAdmin?: true;
  membership?: { room: RoomKey; isOwner: boolean; title: string | null; moduleAccess: ModuleAccess };
};

const EDIT = "edit" as const;
const VIEW = "view" as const;

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  { email: "admin@tms.local", fullName: "Morgan Platt", platformAdmin: true },
  { email: "owner@demo.tms.local", fullName: "Dana Whitfield", membership: { room: "demo", isOwner: true, title: "Owner", moduleAccess: {} } },
  {
    email: "dispatch@demo.tms.local",
    fullName: "Luis Ortega",
    membership: {
      room: "demo",
      isOwner: false,
      title: "Dispatcher",
      // Safety (Phase 7): view on Safety (the expirations and accidents; changes are the owner's).
      // Maintenance (Phase 8): edit on Maintenance (the dispatcher reports and moves repair orders).
      moduleAccess: { loads: EDIT, dispatch: EDIT, customers: EDIT, places: EDIT, drivers: EDIT, trucks: EDIT, trailers: EDIT, safety: VIEW, maintenance: EDIT },
    },
  },
  // Phase 5: view on Accounting too (the screen and invoices, no actions). Phase 6: view on Reports (the back office reads the period's money).
  // Maintenance (Phase 8): view on Maintenance too (the repair costs).
  // Payroll (Phase 10): edit on Payroll (the back office builds and pays the weekly settlements).
  { email: "accounting@demo.tms.local", fullName: "Priya Nair", membership: { room: "demo", isOwner: false, title: "Accounting", moduleAccess: { loads: VIEW, customers: VIEW, accounting: VIEW, reports: VIEW, maintenance: VIEW, payroll: EDIT } } },
  // Billing clerk (Phase 2): sees loads and moves their billing status, nothing else (no Reports: the e2e's person without the right).
  { email: "billing@demo.tms.local", fullName: "Elena Marsh", membership: { room: "demo", isOwner: false, title: "Billing", moduleAccess: { loads: VIEW, accounting: EDIT } } },
  { email: "nomodules@demo.tms.local", fullName: "Sam Brennan", membership: { room: "demo", isOwner: false, title: null, moduleAccess: {} } },
  { email: "owner@other.tms.local", fullName: "Jordan Reyes", membership: { room: "other", isOwner: true, title: "Owner", moduleAccess: {} } },
];
