/** Settings sections in strip order: Profile for everyone; Team, Fleet lists, Accounting and Telematics for room admins (the pages guard themselves too); Company is open to every member (its form is read-only without admin edit). */
export const SETTINGS_SECTIONS = [
  { key: "profile", label: "Profile", href: "/settings/profile", admin: false },
  { key: "team", label: "Team", href: "/settings/team", admin: true },
  { key: "company", label: "Company", href: "/settings/company", admin: false },
  { key: "fleet", label: "Fleet lists", href: "/settings/fleet", admin: true },
  { key: "accounting", label: "Accounting", href: "/settings/accounting", admin: true },
  { key: "telematics", label: "Telematics", href: "/settings/telematics", admin: true },
] as const;
