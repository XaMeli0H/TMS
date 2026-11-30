import { matchTrailers } from "./trailer-match";

const T = (id: string, unit_number: string) => ({ id, unit_number });
const P = (externalId: string, name: string) => ({ externalId, name });

describe("matchTrailers", () => {
  it("links a bare number to the same unit", () => {
    expect(matchTrailers([T("t1", "27730")], [P("s1", "27730")])).toEqual({ matched: [{ trailerId: "t1", externalId: "s1" }], unlinked: [] });
  });

  it("links 'Trailer T-27730' to unit T-27730", () => {
    expect(matchTrailers([T("t1", "T-27730")], [P("s1", "Trailer T-27730")]).matched).toEqual([{ trailerId: "t1", externalId: "s1" }]);
  });

  it("links 'Trailer T-27730' to unit 27730", () => {
    expect(matchTrailers([T("t1", "27730")], [P("s1", "Trailer T-27730")]).matched).toEqual([{ trailerId: "t1", externalId: "s1" }]);
  });

  it("with both units present the name fits both: several_trailers, nothing linked", () => {
    const r = matchTrailers([T("t1", "27730"), T("t2", "T-27730")], [P("s1", "Trailer T-27730")]);
    expect(r.matched).toEqual([]);
    expect(r.unlinked).toEqual([{ externalId: "s1", name: "Trailer T-27730", reason: "several_trailers", trailerIds: ["t1", "t2"] }]);
  });

  it("never links a unit without a digit", () => {
    const r = matchTrailers([T("t1", "DRY")], [P("s1", "Dry van DRY")]);
    expect(r.matched).toEqual([]);
    expect(r.unlinked[0]).toMatchObject({ reason: "no_trailer", trailerIds: [] });
  });

  it("'53 Reefer 27730' with units 53 and 27730 links nothing", () => {
    const r = matchTrailers([T("t53", "53"), T("t27", "27730")], [P("s1", "53 Reefer 27730")]);
    expect(r.matched).toEqual([]);
    expect(r.unlinked).toEqual([{ externalId: "s1", name: "53 Reefer 27730", reason: "several_trailers", trailerIds: ["t53", "t27"] }]);
  });

  it("two names for one unit are both shared_trailer, naming the contested trailer", () => {
    const r = matchTrailers([T("t27", "27730"), T("t9", "9001")], [P("s1", "27730 A"), P("s2", "27730 B")]);
    expect(r.matched).toEqual([]);
    expect(r.unlinked).toEqual([
      { externalId: "s1", name: "27730 A", reason: "shared_trailer", trailerIds: ["t27"] },
      { externalId: "s2", name: "27730 B", reason: "shared_trailer", trailerIds: ["t27"] },
    ]);
  });

  it("a name that fits no unit is no_trailer", () => {
    expect(matchTrailers([T("t1", "27730")], [P("s1", "Spare 555")]).unlinked).toEqual([
      { externalId: "s1", name: "Spare 555", reason: "no_trailer", trailerIds: [] },
    ]);
  });

  it("ignores case and punctuation, and needs whole runs, in a row", () => {
    expect(matchTrailers([T("t1", "t 27730")], [P("s1", "trailer-t/27730")]).matched).toHaveLength(1);
    expect(matchTrailers([T("t1", "277")], [P("s1", "Trailer 27730")]).matched).toEqual([]);
    expect(matchTrailers([T("t1", "T-27730")], [P("s1", "27730 T")]).matched).toEqual([]);
  });

  it("an empty name or unit links nothing", () => {
    expect(matchTrailers([T("t1", "")], [P("s1", "")]).matched).toEqual([]);
  });

  it("a name fitting several units stays several_trailers; another name fitting one of them is shared_trailer", () => {
    const r = matchTrailers([T("t53", "53"), T("t27", "27730")], [P("s1", "53 Reefer 27730"), P("s2", "27730 B")]);
    expect(r.matched).toEqual([]);
    expect(r.unlinked).toEqual([
      { externalId: "s1", name: "53 Reefer 27730", reason: "several_trailers", trailerIds: ["t53", "t27"] },
      { externalId: "s2", name: "27730 B", reason: "shared_trailer", trailerIds: ["t27"] },
    ]);
  });
});
