// Release notes: what changed for the people who use the app, newest first.
// The coordinator adds a release at the top of RELEASES with every update; the
// (app) layout shows the ones a person has not marked as read in a "What's new"
// dialog, and Settings › Profile lists them all. Pure: no React, no Next, so
// the seed (tsx) and client components import it too.
//
// profiles.release_seen keeps the id of the newest release the person marked
// as read (migration 0019). The same id shape is checked there.

export interface Release {
  /** Sortable: "YYYY-MM-DD.N", N counting the releases of that day from 1. */
  id: string;
  /** The day of the release, "YYYY-MM-DD". */
  date: string;
  title: string;
  /** One plain sentence per change, as a user would put it. */
  items: string[];
}

/** Newest first. Edit on each release; src/lib/releases/notes.test.ts checks the list. */
export const RELEASES: readonly Release[] = [
  {
    id: "2026-12-11.2",
    date: "2026-12-11",
    title: "Version 3.4.2",
    items: [
      "Request new photo now picks the photo up by its own request, so it is no longer missed.",
      "If Samsara has no photo to give, the truck card says why and the button is free right away.",
    ],
  },
  {
    id: "2026-12-11.1",
    date: "2026-12-11",
    title: "Version 3.4.1",
    items: [
      "Pages, record cards, windows and menus now open with a short, smooth motion.",
      "The side menu folds and unfolds smoothly.",
      "If your device is set to reduce motion, nothing moves.",
    ],
  },
  {
    id: "2026-12-10.2",
    date: "2026-12-10",
    title: "Version 3.4.0",
    items: [
      "Home is the new first page after sign-in: what needs attention today, in groups with counts.",
      "Each group lists its top items and opens the load, invoice or repair in one click.",
      "You see only the groups for the sections you can open.",
      "Camera photos on the truck card load again.",
    ],
  },
  {
    id: "2026-12-10.1",
    date: "2026-12-10",
    title: "Version 3.3.1",
    items: [
      "Hooking a trailer from a page that is out of date now asks again instead of taking the trailer from another truck.",
      "The history says which truck a trailer was taken from and which trailer was unhooked.",
      "The selected menu item stands out more.",
      "On a phone, the row handle and the tag button on the Fleet board are easier to tap.",
    ],
  },
  {
    id: "2026-12-08.1",
    date: "2026-12-08",
    title: "Version 3.3",
    items: [
      "On the Fleet board, give trucks tags with your own names and colours, and filter the board by tag.",
      "In edit mode on the Fleet board, drag a row to change the order.",
      "In edit mode, choose which columns the Fleet board shows, their order and width; only you see the change.",
      "On a truck, trailer or driver card, hide, collapse and reorder the sections; only you see the change.",
      "A trailer is now hooked to a truck, not to a driver; hook and unhook it on the truck or the trailer card.",
      "Assign a driver or a co-driver right on the truck card.",
      "A new load takes the trailer of the truck you pick.",
      "On the Live map, the camera photo in the truck card is larger.",
      "Changing a status right in a list row works again.",
      "A menu item shows at once that its page is loading.",
      "The Loads list opens a little faster.",
    ],
  },
  {
    id: "2026-12-04.2",
    date: "2026-12-04",
    title: "Version 3.2",
    items: [
      "A broker card shows credit and factoring approval, a rating from 1 to 5, and the average rate per mile.",
      "Picking a broker with declined credit, a low rating or an open balance over its limit shows a warning on the load.",
      "The bell in the top bar shows what needs attention: appointments, late risk, missing papers, pending charges and expiring files.",
      "Turn on push notices for this device in Settings and choose which kinds you get.",
      "The Planner shows each driver as available, out of service or at home, with one set of colours for every status.",
      "Add a driver's home time on the Planner; a load that lands on those days is marked as a conflict.",
      "On the Live map, click the camera photo to see it full size.",
      "The truck card opens Samsara and its video library, and can ask the truck's camera for a new photo.",
      "Paste your Samsara video library link in Settings › Telematics, and the truck card gets a button that opens it.",
    ],
  },
  {
    id: "2026-12-04.1",
    date: "2026-12-04",
    title: "Version 3.1",
    items: [
      "Files is a new section for company papers, sorted into folders.",
      "Safety and accounting rights decide which folders a person sees.",
      "Add your own categories to a folder and put folders and categories in your own order.",
      "Link a company file to a driver, truck, trailer or load, and it also shows on that card.",
      "Write comments on a load card.",
      "Load documents have two more kinds: permit and revised rate confirmation.",
      "Accounting has a new tab for loads with complete papers; the menu shows how many there are.",
    ],
  },
  {
    id: "2026-12-02.1",
    date: "2026-12-02",
    title: "Version 3.0",
    items: [
      "A stop suggests addresses as you type, and the picked address becomes a place.",
      "A load's miles follow the road, and its route is drawn on a map.",
      "Actual miles come from the truck's odometer after delivery, and you can correct them.",
      "RPM is shown for loaded miles and for all miles.",
      "Change a status right in the row; the list stays on the same tab.",
      "Change the status of several trucks or trailers at once.",
      "The Fleet board can hide units and keep your own order; loose trailers have their own tab.",
      "Choose how many rows a list shows on a page.",
      "In Settings › Fleet lists, hide built-in names and drag them into order.",
      "Fill a new load from a rate confirmation file, then check the fields and save.",
      "Duplicate a load, search loads by dispatcher, and mark a stop as FCFS.",
      "Put several partial loads into one trip with a shared order of stops and one RPM.",
      "A load takes more kinds of charges; an extra charge can wait for approval and stays out of the total until then.",
      "A cancelled load can be billed for its TONU with the rate confirmation alone.",
      "Invoices can be marked as factored, and a file for the factor can be exported from Accounting.",
      "Set a dispatcher's commission in Settings › Team; a load shows its estimated profit to people with Reports and Payroll rights.",
      "Reports have more rates and averages, monthly and yearly trends, and a page to print.",
    ],
  },
  {
    id: "2026-11-30.7",
    date: "2026-11-30",
    title: "Dates and times",
    items: [
      "Dates are typed and shown as month, day and year (11/30/2026) in every browser; a button next to each date opens a calendar.",
      "Times are typed and shown in 12-hour format with AM and PM, for example 9:30 PM.",
    ],
  },
  {
    id: "2026-11-30.6",
    date: "2026-11-30",
    title: "Import fuel card",
    items: [
      "Upload the Fleet One transaction report in Accounting › Expenses › Import fuel card, and its fuel and DEF lines become truck expenses.",
      "A line is matched to a truck by its unit number; a line already imported is skipped, so the same report can be uploaded again.",
      "Lines with an unknown unit wait on the import page until you choose a truck for that unit or dismiss it.",
    ],
  },
  {
    id: "2026-11-30.5",
    date: "2026-11-30",
    title: "Dispatchers and team drivers",
    items: [
      "Every driver can have a dispatcher; select several drivers to hand them to another dispatcher, with their open loads if you like.",
      "A truck has two seats now, so a team of two drivers can share it.",
      "A load can have a co-driver; picking a team truck or one of its drivers fills in the other driver and the dispatcher.",
      "Each driver of a team is paid at their own terms for all the load's miles.",
      "Planner filters by dispatcher and shows each dispatcher's drivers and loads.",
    ],
  },
  {
    id: "2026-11-30.4",
    date: "2026-11-30",
    title: "A truck's card on the Live map",
    items: [
      "Select a truck on the Live map to open its card: where it is, its driver with a phone to call, its trailer and its load.",
      "The card shows the fuel level and whether the engine is on, idling or off; fuel at 15% or less is marked as low.",
      "It also says whether the trailer Samsara sees is with the truck, or how far away it is.",
      "The last picture from the truck's road camera shows at the end of the card.",
      "Open the truck's exact position in Google Maps, or copy its coordinates.",
    ],
  },
  {
    id: "2026-11-30.3",
    date: "2026-11-30",
    title: "Zones and home yards",
    items: [
      "Any place with coordinates can be a yard, a shop or a restricted zone: open it in Places and pick its zone.",
      "The Live map draws each zone as a circle, and the truck list says when a truck is inside a zone.",
      "A trailer can have a home yard, and Fleet groups the trailers not on a truck by their home yard.",
    ],
  },
  {
    id: "2026-11-30.2",
    date: "2026-11-30",
    title: "Files and accident cases",
    items: [
      "Trucks, trailers and accident cases keep files now: upload a PDF or a photo up to 25 MB from their card.",
      "Company papers, such as the insurance certificate and operating authority, are in Settings › Company.",
      "An accident case moves from open through waiting on police report, waiting on insurance and in repair to closed.",
      "The case shows how long it has been open and how long it has been at its current step.",
      "The accidents list opens on open cases, with days open, time in status and a status filter.",
    ],
  },
  {
    id: "2026-11-30.1",
    date: "2026-11-30",
    title: "Fleet view and more fields for trucks and trailers",
    items: [
      "Fleet shows one row per truck with its driver, trailer, open repairs and papers due, like your fleet sheet.",
      "Assignment history lists every time a truck or trailer was given to or taken from a driver.",
      "Step deck is a trailer type now, and admins can add their own trailer types and ownership names in Settings › Fleet lists.",
      "A truck's or trailer's registration can be marked as having no expiration date.",
      "Trucks have an ELD MAC address, a toll device number and safety notes.",
    ],
  },
  {
    id: "2026-11-18.5",
    date: "2026-11-18",
    title: "Past loads from your old system",
    items: [
      "You can bring in your past loads from a spreadsheet: open import and choose loads history.",
      "Fill one row per load: the old load number, customer, pickup and delivery city, state and date, rate, miles, driver and truck.",
      "Bring in customers, drivers, trucks and trailers first, so each load finds them.",
      "Past loads count in reports and charts by their real dates, and show in the delivered list with an imported mark.",
      "Past loads never show up for billing, driver pay or the planner, and cannot be changed.",
      "If something went wrong, undo the upload from import history within 30 days.",
    ],
  },
  {
    id: "2026-11-18.4",
    date: "2026-11-18",
    title: "Safer assignments and invitations",
    items: [
      "An inactive truck or a trailer out of service can no longer be assigned to a load.",
      "A company always keeps at least one owner who has joined: the last one cannot be removed while another is only invited.",
      "A new invite link can be requested three times a day for one person.",
      "Invitation emails name the company you are invited to more clearly.",
    ],
  },
  {
    id: "2026-11-18.3",
    date: "2026-11-18",
    title: "TMS on your phone",
    items: [
      "Every screen now works on a phone: lists read as cards, forms and records open full screen.",
      "A bar at the bottom of the phone screen opens your main sections, and the menu has the rest.",
      "You can add TMS to the home screen of your phone: open the menu and choose Install app.",
      "The live map fills the phone screen, with the list of loads and trucks in a sheet you can pull up.",
      "On a phone the planner opens on one day, with the whole week one tap away.",
      "Drivers and the office can take a photo of a document straight from the upload button.",
    ],
  },
  {
    id: "2026-11-18.2",
    date: "2026-11-18",
    title: "Checks on assignments, clearer money figures and fixes",
    items: [
      "A truck out of service or for sale, or a trailer that is inactive or for sale, can no longer be assigned to a load.",
      "A truck on hold or in repair shows a warning when you assign it.",
      "A status step that comes sooner than the trip allows asks you to confirm the time.",
      "Dispatcher and sales rep lists on a load show only people who work with loads.",
      "Dispatchers can see the unconfirmed uploads list.",
      "Net by truck now subtracts every truck expense, with a new column for other expenses.",
      "Empty miles are counted over all delivered loads.",
      "Driver pay per mile accepts fractions of a cent, for example 0.625.",
      "Create invoice names the missing papers before you press it.",
      "An escrow refund can no longer be more than the escrow balance.",
      "Payroll shows the settlement number and status first.",
      "Import catches the same record entered twice in one file and asks for four-digit years.",
      "A record's history says when a change came from an import.",
      "A closed accident needs a closing note.",
    ],
  },
  {
    id: "2026-11-18.1",
    date: "2026-11-18",
    title: "Invoices for QuickBooks and smaller fixes",
    items: [
      "Export invoices for QuickBooks Online from Accounting, on the Billed and Paid tabs.",
      "Set the names of your QuickBooks items in Settings › Accounting.",
      "A link opened before it is ready now waits and continues by itself.",
      "A blocked driver, truck or trailer in the load form shows its reason once.",
    ],
  },
  {
    id: "2026-11-17.1",
    date: "2026-11-17",
    title: "Passwords, email links, live map, time zone and import",
    items: [
      "You can change your password in Settings › Profile.",
      "The sign-in page has \"Forgot password?\": it emails you a link to set a new password.",
      "Invitations and access resets now arrive by email.",
      "The live map shows trucks by license plate.",
      "When there are no active loads, the live map opens on All trucks.",
      "The live map has a Satellite view.",
      "New vehicles from Samsara can be added automatically: turn it on in Settings › Telematics.",
      "Choose the time zone your times are shown in from the top bar.",
      "Import trucks, trailers, drivers, customers and places from Excel or CSV: open Import in the menu.",
      "The menu no longer folds by itself when you open the live map.",
    ],
  },
];

/** The shape of a release id; the SQL check of profiles.release_seen uses the same pattern. */
export const RELEASE_ID_RE = /^\d{4}-\d{2}-\d{2}\.\d{1,3}$/;

/** Orders two release ids: negative when `a` is older. The day, then the number within the day (so "….10" is newer than "….9"). */
export function compareReleaseIds(a: string, b: string): number {
  const [dayA, nA] = a.split(".");
  const [dayB, nB] = b.split(".");
  if (dayA !== dayB) return dayA < dayB ? -1 : 1;
  return Number(nA) - Number(nB);
}

/** The id of the newest release. */
export function latestReleaseId(list: readonly Release[] = RELEASES): string {
  const first = list[0];
  if (!first) throw new Error("no releases");
  return first.id;
}

/**
 * Releases newer than `seenId`, newest first. A person who has never marked
 * any as read (null, or an id this list does not know the shape of) gets only
 * the latest one, never the whole history.
 */
export function unreadReleases(seenId: string | null, list: readonly Release[] = RELEASES): Release[] {
  if (list.length === 0) return [];
  if (seenId === null || !RELEASE_ID_RE.test(seenId)) return [list[0]];
  return list.filter((r) => compareReleaseIds(r.id, seenId) > 0);
}
