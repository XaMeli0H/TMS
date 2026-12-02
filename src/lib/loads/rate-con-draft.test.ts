import { describe, expect, it } from "vitest";
import { normalizeAddress, rateConDraft, type RateConContext } from "./rate-con-draft";
import { CLEAN, FCFS_LUMPER, JUNK } from "./rate-con-fixtures";

const place = (id: string, address_line1: string, city: string, state: string, zip: string) => ({
  id,
  name: id,
  address_line1,
  city,
  state,
  zip,
  timezone: "America/Chicago",
  lat: null,
  lng: null,
  is_banned: false,
});

const ctx: RateConContext = {
  customers: [
    { id: "C-1", name: "Northwind Freight", mc_number: "123456" },
    { id: "C-2", name: "Blue Lake Brokerage", mc_number: null },
  ],
  places: [place("P-FTW", "4500  amon carter BLVD ", "fort worth", "tx", "76155-1234"), place("P-ATL", "12 Industrial Pkwy", "Atlanta", "GA", "30318")],
};

describe("normalizeAddress", () => {
  it("follows place_address_key: lower case, single spaces, trimmed, ZIP first 5", () => {
    expect(normalizeAddress("  4500  amon carter BLVD ", "fort  worth", "tx", "76155-1234")).toBe(normalizeAddress("4500 Amon Carter Blvd", "Fort Worth", "TX", "76155"));
    expect(normalizeAddress("4500 Amon Carter Blvd", "Fort Worth", "TX", "76155")).toBe("4500 amon carter blvd|fort worth|tx|76155");
  });
});

describe("rateConDraft", () => {
  it("fills a clean document: customer by MC, reference, charges, stops and places", () => {
    const f = rateConDraft(CLEAN, "nw-55012.pdf", ctx);
    expect(f.brokerName).toBe("Northwind Freight LLC");
    expect(f.brokerMc).toBe("123456");
    expect(f.problems).toEqual([]);
    const d = f.draft;
    expect(d.source).toEqual({ kind: "rate_con", fileName: "nw-55012.pdf", problems: [] });
    expect(d.customer).toEqual({ id: "C-1", name: "Northwind Freight" });
    expect(d.values).toEqual({ customer_ref: "NW-55012", commodity: "Paper rolls", weight_lb: "41000" });
    expect(d.charges).toEqual([
      { kind: "linehaul", amount: "2,450.00", description: "" },
      { kind: "fuel_surcharge", amount: "310.00", description: "" },
    ]);
    expect(d.stops.map((s) => [s.stop_type, s.place?.id ?? null, s.start_local, s.end_local, s.fcfs, s.reference, s.notes])).toEqual([
      ["pickup", "P-FTW", "2026-12-08T08:00", "2026-12-08T10:00", false, "PU-881", ""],
      ["delivery", "P-ATL", "2026-12-10T13:30", "", false, "", "Dock 4"],
    ]);
  });

  it("matches the customer by name when there is no MC, ignoring case, punctuation and a trailing Inc or LLC", () => {
    const f = rateConDraft({ broker_name: "blue lake brokerage, inc." }, "a.pdf", ctx);
    expect(f.draft.customer).toEqual({ id: "C-2", name: "Blue Lake Brokerage" });
  });

  it("lets an MC match win over a name match", () => {
    const f = rateConDraft({ broker_name: "Blue Lake Brokerage", broker_mc: "MC-123456" }, "a.pdf", ctx);
    expect(f.draft.customer?.id).toBe("C-1");
  });

  it("keeps FCFS and maps an other line named Lumper to a lumper charge", () => {
    const f = rateConDraft(FCFS_LUMPER, "a.pdf", ctx);
    expect(f.draft.stops[0].fcfs).toBe(true);
    expect(f.draft.charges).toEqual([
      { kind: "linehaul", amount: "1,650.00", description: "" },
      { kind: "lumper", amount: "150.00", description: "Lumper" },
    ]);
  });

  it.each([
    ["TONU", "tonu"], ["Truck ordered not used", "tonu"], ["Layover", "layover"], ["Lay over 1 day", "layover"], ["Tarp fee", "tarping"],
    ["Extra stop", "extra_stop"], ["Additional stop charge", "extra_stop"], ["Extra mileage", "extra_mileage"], ["Out of route miles", "extra_mileage"],
    ["Driver assist", "driver_assist"], ["Oversize permit", "permit"], ["Detention", "detention"], ["Fuel card fee", "misc"],
  ])("maps an other line %s to %s", (description, kind) => {
    const f = rateConDraft({ rate_lines: [{ kind: "other", description, amount: 100 }] }, "a.pdf", ctx);
    expect(f.draft.charges).toEqual([{ kind, amount: "100.00", description }]);
  });

  it("uses the total as the linehaul when no lines are printed", () => {
    expect(rateConDraft({ total_rate: 900 }, "a.pdf", ctx).draft.charges).toEqual([{ kind: "linehaul", amount: "900.00", description: "" }]);
  });

  it("drops bad values and lists them", () => {
    const f = rateConDraft(JUNK, "a.pdf", ctx);
    const [s1, s2] = f.draft.stops;
    expect(f.draft.values.weight_lb).toBeUndefined();
    expect(f.draft.charges).toEqual([{ kind: "linehaul", amount: "1,200.00", description: "" }]);
    expect(s1.start_local).toBe("");
    expect(s1.address_query).toBe("5 Elm St, Tyler");
    expect(s2.start_local).toBe("");
    expect(f.problems).toEqual(
      expect.arrayContaining([
        "Weight not read",
        "Amount on rate line 2 not read",
        "State on stop 1 not read",
        "ZIP on stop 1 not read",
        "Date on stop 1 not read",
        "Time on stop 2 not read",
      ]),
    );
    expect(f.draft.source).toEqual({ kind: "rate_con", fileName: "a.pdf", problems: f.problems });
  });

  it("names an unmatched broker", () => {
    const f = rateConDraft({ broker_name: "Acme Logistics", broker_mc: "998877" }, "a.pdf", ctx);
    expect(f.draft.customer).toBeNull();
    expect(f.problems).toContain("Broker on the document: Acme Logistics, MC 998877. Not found in customers");
  });

  it("pre-types the address of an unmatched place", () => {
    const f = rateConDraft(FCFS_LUMPER, "a.pdf", ctx);
    expect(f.draft.stops[0].place).toBeNull();
    expect(f.draft.stops[0].address_query).toBe("100 Main St, Dallas, TX 75201");
    expect(f.problems).toContain("Place of stop 1 not found. Pick it from the address search");
  });

  it("keeps a date printed without a time as a problem, not a guessed time", () => {
    const f = rateConDraft(FCFS_LUMPER, "a.pdf", ctx);
    expect(f.draft.stops[1].start_local).toBe("");
    expect(f.problems).toContain("Stop 2 is on 12/10/2026 with no time printed");
  });

  it("returns an empty draft for an answer that is not a document", () => {
    for (const bad of [null, "text", 3, [], { stops: "x" }]) {
      const f = rateConDraft(bad, "a.pdf", ctx);
      expect(f.problems).toEqual(["The document could not be read"]);
      expect(f.draft.stops).toEqual([]);
      expect(f.draft.customer).toBeNull();
    }
  });
});
