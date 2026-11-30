import { compareReleaseIds, latestReleaseId, RELEASE_ID_RE, RELEASES, unreadReleases, type Release } from "./notes";

const r = (id: string): Release => ({ id, date: id.slice(0, 10), title: `Release ${id}`, items: ["Something changed."] });
const LIST = [r("2026-12-02.10"), r("2026-12-02.9"), r("2026-12-01.1"), r("2026-11-17.1")];

/** Words after the first that may start with a capital: names of screens and products the notes quote. */
const PROPER = new Set(["Settings", "Profile", "Team", "Company", "Accounting", "Telematics", "Loads", "Live", "Planner", "Payroll", "Reports", "Stats", "Safety", "Maintenance", "Expenses", "Samsara", "What's", "Forgot", "All", "Satellite", "Import", "Excel", "QuickBooks", "Online", "Billed", "Paid", "Install", "Fleet", "Places", "Google", "Maps", "One"]);

/** Sentence case: the first letter a capital, any later capitalised word a quoted name or an acronym. */
function sentenceCaseProblems(text: string): string[] {
  const problems: string[] = [];
  if (!/^[A-Z0-9]/.test(text)) problems.push("starts without a capital");
  const words = text.split(/\s+/).slice(1);
  for (const raw of words) {
    const w = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}']+$/gu, "");
    if (!/^\p{Lu}/u.test(w)) continue;
    if (PROPER.has(w) || /^[A-Z0-9]{2,}s?$/.test(w)) continue;
    problems.push(`capitalised word "${w}"`);
  }
  return problems;
}

describe("helpers", () => {
  it("orders ids by day, then by number within the day (10 after 9)", () => {
    expect(compareReleaseIds("2026-12-02.10", "2026-12-02.9")).toBeGreaterThan(0);
    expect(compareReleaseIds("2026-12-01.9", "2026-12-02.1")).toBeLessThan(0);
    expect(compareReleaseIds("2026-12-01.1", "2026-12-01.1")).toBe(0);
  });

  it("latestReleaseId is the first entry", () => {
    expect(latestReleaseId(LIST)).toBe("2026-12-02.10");
    expect(latestReleaseId()).toBe(RELEASES[0].id);
    expect(() => latestReleaseId([])).toThrow();
  });

  it("someone who never read any gets only the latest release", () => {
    expect(unreadReleases(null, LIST).map((x) => x.id)).toEqual(["2026-12-02.10"]);
    expect(unreadReleases("garbage", LIST).map((x) => x.id)).toEqual(["2026-12-02.10"]);
  });

  it("returns the releases newer than the one seen, newest first", () => {
    expect(unreadReleases("2026-11-17.1", LIST).map((x) => x.id)).toEqual(["2026-12-02.10", "2026-12-02.9", "2026-12-01.1"]);
    expect(unreadReleases("2026-12-02.9", LIST).map((x) => x.id)).toEqual(["2026-12-02.10"]);
  });

  it("nothing once the latest is seen, or a newer one (a rollback)", () => {
    expect(unreadReleases("2026-12-02.10", LIST)).toEqual([]);
    expect(unreadReleases("2027-01-01.1", LIST)).toEqual([]);
    expect(unreadReleases(null, [])).toEqual([]);
  });

  it("the sentence-case check itself (non-vacuity)", () => {
    expect(sentenceCaseProblems("Change your password in Settings › Profile.")).toEqual([]);
    expect(sentenceCaseProblems("Export to PDF and CSVs")).toEqual([]);
    expect(sentenceCaseProblems("New Live Map Menu")).toEqual(['capitalised word "Map"', 'capitalised word "Menu"']);
    expect(sentenceCaseProblems("lowercase start")).toEqual(["starts without a capital"]);
  });
});

describe("the release list", () => {
  it("has at least one release", () => {
    expect(RELEASES.length).toBeGreaterThan(0);
  });

  it("ids are well-formed, unique and strictly descending; the date is the id's day and a real one", () => {
    const ids = RELEASES.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const x of RELEASES) {
      expect(x.id).toMatch(RELEASE_ID_RE);
      expect(x.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(x.id.startsWith(`${x.date}.`), x.id).toBe(true);
      const [y, m, d] = x.date.split("-").map(Number);
      const day = new Date(Date.UTC(y, m - 1, d));
      expect([day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()], x.date).toEqual([y, m, d]);
      expect(Number(x.id.split(".")[1])).toBeGreaterThan(0);
    }
    for (let i = 1; i < ids.length; i++) expect(compareReleaseIds(ids[i - 1], ids[i]), `${ids[i - 1]} before ${ids[i]}`).toBeGreaterThan(0);
  });

  it("every release has a title and at least one item; every text is short, sentence case, without exclamation marks", () => {
    for (const x of RELEASES) {
      expect(x.title.trim(), x.id).not.toBe("");
      expect(x.items.length, x.id).toBeGreaterThan(0);
      for (const text of [x.title, ...x.items]) {
        expect(text.trim(), x.id).not.toBe("");
        expect(text.length, text).toBeLessThanOrEqual(140);
        expect(text, text).not.toContain("!");
        expect(sentenceCaseProblems(text), text).toEqual([]);
      }
    }
  });
});
