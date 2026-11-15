import { itemKindsFor, ownerHref, ownerLabel, paperInSentence, paperName } from "./model";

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
});
