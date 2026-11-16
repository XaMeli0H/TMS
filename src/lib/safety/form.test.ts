import { ownerValue, parseAccidentForm, parseClosingNote, parseComplianceForm, parseOwnerValue } from "./form";

const D = "0b6c5d1e-6a1f-4c55-9d1e-2f0c8a3b4d5e";
const TZ = "America/Chicago";
const NOW = new Date("2026-11-15T18:00:00Z");
const TODAY = "2026-11-15";
const compliance = (input: Record<string, string>) => parseComplianceForm(input, TODAY);

describe("parseComplianceForm", () => {
  it("reads the owner, kind, date and note; drops a title of a named kind", () => {
    expect(compliance({ owner: ownerValue("driver", D), kind: "mvr", title: "x", expires_on: "2027-01-31", note: " yearly " })).toEqual({
      ok: true,
      value: { owner_type: "driver", owner_id: D, kind: "mvr", title: null, expires_on: "2027-01-31", note: "yearly" },
    });
  });

  it("an other paper needs its name", () => {
    expect(compliance({ owner: ownerValue("truck", D), kind: "other", expires_on: "2027-01-31" })).toEqual({ ok: false, fieldErrors: { title: "required" } });
    const ok = compliance({ owner: ownerValue("truck", D), kind: "other", title: "Oversize permit", expires_on: "2027-01-31" });
    expect(ok.ok && ok.value.title).toBe("Oversize permit");
  });

  it("refuses a kind of another owner type, a bad owner and a missing date", () => {
    expect(compliance({ owner: ownerValue("driver", D), kind: "insurance", expires_on: "2027-01-31" })).toEqual({ ok: false, fieldErrors: { kind: "invalid_choice" } });
    expect(compliance({ owner: "load:" + D, kind: "mvr", expires_on: "" })).toEqual({ ok: false, fieldErrors: { owner: "invalid_choice", expires_on: "required" } });
    expect(compliance({ kind: "", expires_on: "2027-02-30" })).toEqual({ ok: false, fieldErrors: { owner: "required", kind: "required", expires_on: "invalid_date" } });
  });

  it("refuses an expiry outside 1990 … today + 30 years (ACC-6)", () => {
    expect(compliance({ owner: ownerValue("driver", D), kind: "mvr", expires_on: "1900-01-01" })).toEqual({ ok: false, fieldErrors: { expires_on: "date_out_of_range:1990-01-01:2056-11-15" } });
    expect(compliance({ owner: ownerValue("driver", D), kind: "mvr", expires_on: "2060-01-01" })).toEqual({ ok: false, fieldErrors: { expires_on: "date_out_of_range:1990-01-01:2056-11-15" } });
    expect(compliance({ owner: ownerValue("driver", D), kind: "mvr", expires_on: "2020-01-01" }).ok).toBe(true);
  });

  it("owner values round-trip", () => {
    expect(parseOwnerValue(ownerValue("trailer", D))).toEqual({ type: "trailer", id: D });
    expect(parseOwnerValue("trailer")).toBeNull();
    expect(parseOwnerValue("driver:not-a-uuid")).toBeNull();
  });
});

describe("parseAccidentForm", () => {
  const base = { occurred_at: "2026-11-14T06:30", description: "Backed into a dock post", severity: "minor", preventable: "undetermined" };

  it("reads the time in the room's zone, defaults and money", () => {
    const r = parseAccidentForm({ ...base, damage_estimate: "1,250.50", dot_recordable: "on", load_number: "2611-00016", state: "il", city: "Joliet" }, TZ, NOW);
    expect(r).toMatchObject({
      ok: true,
      value: {
        occurred_at: "2026-11-14T12:30:00.000Z",
        injuries: 0,
        fatalities: 0,
        dot_recordable: true,
        tow_away: false,
        damage_estimate_cents: 125050,
        load_number: "2611-00016",
        state: "IL",
        city: "Joliet",
        driver_id: null,
      },
    });
  });

  it("refuses a missing or future time, a bad amount, a missing description", () => {
    expect(parseAccidentForm({ ...base, occurred_at: "" }, TZ, NOW)).toEqual({ ok: false, fieldErrors: { occurred_at: "required" } });
    expect(parseAccidentForm({ ...base, occurred_at: "2026-11-16T06:30" }, TZ, NOW)).toEqual({ ok: false, fieldErrors: { occurred_at: "time_in_future" } });
    expect(parseAccidentForm({ ...base, occurred_at: "2027-03-14T02:30" }, TZ, new Date("2028-01-01T00:00:00Z"))).toEqual({ ok: false, fieldErrors: { occurred_at: "nonexistent_time" } });
    expect(parseAccidentForm({ ...base, occurred_at: "1900-11-14T06:30" }, TZ, NOW)).toEqual({ ok: false, fieldErrors: { occurred_at: "date_out_of_range:1950-01-01:2026-11-15" } });
    expect(parseAccidentForm({ ...base, damage_estimate: "12.345" }, TZ, NOW)).toEqual({ ok: false, fieldErrors: { damage_estimate: "invalid_money" } });
    expect(parseAccidentForm({ ...base, description: " ", injuries: "-1" }, TZ, NOW)).toEqual({ ok: false, fieldErrors: { description: "required", injuries: "out_of_range" } });
  });
});

describe("parseClosingNote", () => {
  it("required (ACC-4), trimmed, at most 2,000 characters", () => {
    expect(parseClosingNote({ closing_note: "  " })).toEqual({ ok: false, fieldErrors: { closing_note: "closing_note_required" } });
    expect(parseClosingNote({})).toEqual({ ok: false, fieldErrors: { closing_note: "closing_note_required" } });
    expect(parseClosingNote({ closing_note: " Claim paid " })).toEqual({ ok: true, note: "Claim paid" });
    expect(parseClosingNote({ closing_note: "x".repeat(2001) })).toEqual({ ok: false, fieldErrors: { closing_note: "too_long" } });
  });
});
