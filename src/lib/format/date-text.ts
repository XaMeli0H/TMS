/**
 * Text helpers for the US date and time fields (docs/superpowers/specs/2026-11-30-date-field-design.md).
 * Forms still send ISO: "YYYY-MM-DD" and 24-hour "HH:mm". People see and type "MM/DD/YYYY" and "9:30 PM".
 */

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** ISO "YYYY-MM-DD" → "MM/DD/YYYY"; anything else → "". */
export function isoToDateText(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  return m ? `${m[2]}/${m[3]}/${m[1]}` : "";
}

/** Text → ISO. Empty → ""; a real date → ISO; half-typed or 02/31 → null. */
export function dateTextToIso(text: string): string | null {
  const s = text.trim();
  if (s === "") return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (!iso && !mdy) return null;
  const [y, m, d] = iso ? [+iso[1], +iso[2], +iso[3]] : [+mdy![3], +mdy![1], +mdy![2]];
  const date = new Date(Date.UTC(y, m - 1, d));
  // A year below 1000 means the person is still typing (Date.UTC would also move 0–99 into the 1900s).
  if (y < 1000 || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

/** Mask: digits fall into "MM/DD/YYYY" on their own; no separator is added at the end, or it could not be erased. */
export function maskDateText(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isoToDateText(s);
  const clean = s.replace(/[^\d/]/g, "");
  const parts = clean.split("/");
  if (parts.length > 1 && parts.length <= 3 && parts[0].length <= 2 && (parts[1] ?? "").length <= 2 && (parts[2] ?? "").length <= 4) return clean;
  const d = clean.replace(/\//g, "").slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join("/");
}

/** 24-hour "HH:mm" → "9:30 PM"; anything else → "". */
export function hmToTimeText(hm: string | null | undefined): string {
  const m = /^(\d{2}):(\d{2})$/.exec(hm ?? "");
  if (!m) return "";
  const h = +m[1];
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/**
 * What a person typed → 24-hour "HH:mm". Empty → ""; half-typed or impossible → null.
 * "9:30 PM", "9:30p", "930pm", "9 pm" are 12-hour; without AM/PM the time is read as 24-hour ("21:30", "0705").
 */
export function timeTextToHm(text: string): string | null {
  const s = text.trim().toLowerCase();
  if (s === "") return "";
  const m = /^(\d{1,2})(?::?(\d{2}))?\s*(a|am|p|pm)?$/.exec(s);
  if (!m) return null;
  let h = +m[1];
  const min = m[2] === undefined ? 0 : +m[2];
  if (min > 59) return null;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3].startsWith("p") ? 12 : 0);
  } else if (h > 23) {
    return null;
  }
  return `${pad(h)}:${pad(min)}`;
}
