import {
  DOCUMENT_KINDS,
  DRIVER_DOCUMENT_KINDS,
  REVIEW_STATUS_LABELS,
  SOURCE_LABELS,
  isDocumentKind,
  isDriverDocumentKind,
  kindLabel,
} from "./kinds";

describe("document kinds", () => {
  it("lists the five kinds of the database check, in upload-menu order", () => {
    expect(DOCUMENT_KINDS).toEqual(["rate_confirmation", "bol", "pod", "lumper_receipt", "other"]);
  });

  it("labels each kind in English, sentence case", () => {
    expect(DOCUMENT_KINDS.map(kindLabel)).toEqual(["Rate confirmation", "BOL", "POD", "Lumper receipt", "Other"]);
  });

  it("lets the driver pick BOL, POD, Lumper receipt or Other, never a rate confirmation", () => {
    expect(DRIVER_DOCUMENT_KINDS).toEqual(["bol", "pod", "lumper_receipt", "other"]);
    expect(isDriverDocumentKind("rate_confirmation")).toBe(false);
    expect(isDriverDocumentKind("pod")).toBe(true);
  });

  it("recognises only known kinds", () => {
    expect(isDocumentKind("bol")).toBe(true);
    expect(isDocumentKind("BOL")).toBe(false);
    expect(isDocumentKind("invoice")).toBe(false);
    expect(isDocumentKind(undefined)).toBe(false);
  });

  it("labels review states and sources", () => {
    expect(REVIEW_STATUS_LABELS).toEqual({ pending: "Pending", accepted: "Accepted", rejected: "Rejected" });
    expect(SOURCE_LABELS).toEqual({ office: "Office", driver_link: "Driver link" });
  });
});
