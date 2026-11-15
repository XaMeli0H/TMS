import { crewOptionsFrom, itemKindsFor, ownerHref, ownerLabel, paperInSentence, paperName } from "./model";

describe("Safety model", () => {
  it("names papers, an other paper by its title", () => {
    expect(paperName("cdl")).toBe("CDL");
    expect(paperName("ifta_decal")).toBe("IFTA decal");
    expect(paperName("other", "Hazmat permit")).toBe("Hazmat permit");
    expect(paperName("other")).toBe("Other");
    expect(paperName("odd_kind")).toBe("odd kind");
  });

  it("inside a sentence: acronyms stay, the rest is lower case, a title as typed", () => {
    expect(paperInSentence("mvr")).toBe("MVR");
    expect(paperInSentence("drug_test")).toBe("drug test");
    expect(paperInSentence("irp_cab_card")).toBe("IRP cab card");
    expect(paperInSentence("other", "Port access permit")).toBe("Port access permit");
  });

  it("kinds per owner type, owners in words and their cards", () => {
    expect(itemKindsFor("driver")).toContain("mvr");
    expect(itemKindsFor("driver")).not.toContain("insurance");
    expect(itemKindsFor("trailer")).toEqual(["insurance", "ifta_decal", "irp_cab_card", "permit", "other"]);
    expect(ownerLabel("driver", "Ray Okafor")).toBe("Ray Okafor");
    expect(ownerLabel("truck", "1031")).toBe("Truck 1031");
    expect(ownerHref("trailer", "abc")).toBe("/trailers?id=abc");
  });

  it("splits safety_crew_options' rows into the three pickers, keeping their order and only id and label", () => {
    const got = crewOptionsFrom([
      { owner_type: "driver", id: "d2", label: "Andre Whitlock · D-102", sort_key: "Whitlock Andre" },
      { owner_type: "driver", id: "d1", label: "Maria Yates · D-101", sort_key: "Yates Maria" },
      { owner_type: "trailer", id: "r1", label: "TR-501", sort_key: "TR-501" },
      { owner_type: "truck", id: "t1", label: "T-101", sort_key: "T-101" },
    ]);
    expect(got).toEqual({
      drivers: [
        { value: "d2", label: "Andre Whitlock · D-102" },
        { value: "d1", label: "Maria Yates · D-101" },
      ],
      trucks: [{ value: "t1", label: "T-101" }],
      trailers: [{ value: "r1", label: "TR-501" }],
    });
    expect(crewOptionsFrom([])).toEqual({ drivers: [], trucks: [], trailers: [] });
  });
});
