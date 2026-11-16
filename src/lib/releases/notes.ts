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
