export type IconName =
  | "box" | "cal" | "pin" | "user" | "truck" | "trailer" | "building" | "flag" | "dollar" | "wallet" | "shield" | "wrench" | "chart" | "search" | "doc"
  | "chevron-left" | "chevron-right" | "chevron-down" | "x" | "plus" | "check" | "sun" | "moon" | "more" | "settings" | "users" | "logout" | "sidebar" | "upload"
  | "menu" | "arrow-left" | "filter" | "download" | "camera" | "bell" | "expand" | "home";

// The first 16 are the paths of the approved mockup's <symbol> set (16x16 grid).
const PATHS: Record<IconName, React.ReactNode> = {
  box: <path d="M2 5l6-3 6 3v6l-6 3-6-3zM2 5l6 3 6-3M8 8v6" />,
  cal: (
    <>
      <rect x="2" y="3" width="12" height="11" rx="2" />
      <path d="M2 6.5h12M5 1.5v3M11 1.5v3" />
    </>
  ),
  pin: (
    <>
      <path d="M8 14s4.5-4.2 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.8 8 14 8 14z" />
      <circle cx="8" cy="6.5" r="1.6" />
    </>
  ),
  user: (
    <>
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M3 14c.6-2.6 2.6-4 5-4s4.4 1.4 5 4" />
    </>
  ),
  truck: (
    <>
      <path d="M1.5 4h8v7h-8zM9.5 6.5h3l2 2.5v2h-5z" />
      <circle cx="4.5" cy="12" r="1.3" />
      <circle cx="11.5" cy="12" r="1.3" />
    </>
  ),
  trailer: (
    <>
      <path d="M1.5 4h11v7h-11zM12.5 9.5h2" />
      <circle cx="5" cy="12" r="1.3" />
      <circle cx="9" cy="12" r="1.3" />
    </>
  ),
  building: <path d="M3 14V3h7v11M10 7h3v7M2 14h12M5.5 5.5h2M5.5 8h2M5.5 10.5h2" />,
  flag: <path d="M3.5 14V2.5M3.5 3h8L10 5.5 11.5 8h-8" />,
  dollar: <path d="M8 1.5v13M11 4.7C10.4 3.6 9.3 3 8 3 6.3 3 5 3.9 5 5.3c0 3.2 6 1.6 6 4.9 0 1.4-1.3 2.3-3 2.3-1.5 0-2.7-.6-3.3-1.7" />,
  wallet: <path d="M2 5h10.5A1.5 1.5 0 0 1 14 6.5v5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5zM2 5a1.5 1.5 0 0 1 1.5-1.5H11M10.5 9h1" />,
  shield: <path d="M8 1.5l5 2v4c0 3.2-2.1 5.6-5 7-2.9-1.4-5-3.8-5-7v-4z" />,
  wrench: <path d="M9.5 2.5a3.5 3.5 0 0 0-2.3 4.7L2.5 12 4 13.5l4.8-4.7a3.5 3.5 0 0 0 4.7-3.3l-2 1-1.5-1.5 1-2a3.5 3.5 0 0 0-1.5-.5z" />,
  chart: <path d="M2 14h12M4.5 11V7M8 11V3.5M11.5 11V8.5" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14" />
    </>
  ),
  doc: <path d="M4 1.5h5l3 3v10H4zM9 1.5v3h3" />,
  "chevron-left": <path d="M10 3.5L5.5 8l4.5 4.5" />,
  "chevron-right": <path d="M6 3.5L10.5 8 6 12.5" />,
  "chevron-down": <path d="M3.5 6L8 10.5 12.5 6" />,
  x: <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />,
  plus: <path d="M8 3v10M3 8h10" />,
  check: <path d="M3 8.5l3.2 3.2L13 4.8" />,
  sun: (
    <>
      <circle cx="8" cy="8" r="2.8" />
      <path d="M8 1.5v1.8M8 12.7v1.8M1.5 8h1.8M12.7 8h1.8M3.4 3.4l1.3 1.3M11.3 11.3l1.3 1.3M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3" />
    </>
  ),
  moon: <path d="M13.5 9.6A5.8 5.8 0 0 1 6.4 2.5a5.8 5.8 0 1 0 7.1 7.1z" />,
  more: (
    <>
      <circle cx="3.5" cy="8" r=".6" />
      <circle cx="8" cy="8" r=".6" />
      <circle cx="12.5" cy="8" r=".6" />
    </>
  ),
  settings: (
    <>
      <path d="M2 4.5h7M12 4.5h2M2 11.5h2M7 11.5h7" />
      <circle cx="10.5" cy="4.5" r="1.5" />
      <circle cx="5.5" cy="11.5" r="1.5" />
    </>
  ),
  users: (
    <>
      <circle cx="6" cy="5.5" r="2.3" />
      <path d="M1.5 14c.5-2.4 2.3-3.7 4.5-3.7s4 1.3 4.5 3.7M10.5 3.4a2.3 2.3 0 0 1 0 4.2M12 10.5c1.2.5 2.1 1.6 2.5 3.5" />
    </>
  ),
  sidebar: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M6 2.5v11" />
    </>
  ),
  logout: <path d="M6.5 2.5h-3v11h3M10 5.5L12.5 8 10 10.5M12.5 8h-7" />,
  upload: <path d="M8 10.5V2.5M5 5.5l3-3 3 3M2.5 10v3.5h11V10" />,
  camera: (
    <>
      <path d="M2 5h2.6l1.2-1.8h4.4L11.4 5H14v8H2z" />
      <circle cx="8" cy="9" r="2.4" />
    </>
  ),
  // Phone (docs/mobile.md): the tab bar's Menu, the full-screen record's Back, the list's Filters, Install app.
  menu: <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />,
  "arrow-left": <path d="M13 8H3M7 3.5L2.5 8 7 12.5" />,
  filter: <path d="M2 4h12M4.5 8h7M7 12h2" />,
  download: <path d="M8 2.5v8M5 7.5l3 3 3-3M2.5 10v3.5h11V10" />,
  bell: <path d="M4 11V7a4 4 0 0 1 8 0v4l1.5 1.5h-11zM6.5 14h3" />,
  // The corner mark of a picture that opens full size (the Live map's camera still).
  expand: <path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" />,
  // The home screen "What needs attention today".
  home: <path d="M2.5 7.5L8 2.5l5.5 5v6H10v-4H6v4H2.5z" />,
};

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg className={className ? `i ${className}` : "i"} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}
