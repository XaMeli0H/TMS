import { describe, expect, it } from "vitest";
import { errorMessage } from "@/lib/errors/messages";
import { accountingErrorCode } from "./db-errors";
import { INVOICE_PAPERS, missingFromRow, paperMissingCode, papersMissing, papersMissingText, TONU_PAPERS } from "./papers";

const doc = (kind: string, review_status: "pending" | "accepted" | "rejected" = "accepted", archived_at: string | null = null) => ({ kind, review_status, archived_at });

describe("papersMissing: invoice_papers_missing's rule", () => {
  it("all three without documents, in the database's order", () => {
    expect(papersMissing([])).toEqual(["rate_confirmation", "bol", "pod"]);
  });
  it("an accepted or pending live file counts; a rejected or archived one does not", () => {
    expect(papersMissing([doc("rate_confirmation", "pending"), doc("bol", "accepted"), doc("pod", "accepted")])).toEqual([]);
    expect(papersMissing([doc("rate_confirmation"), doc("bol", "rejected"), doc("pod", "accepted", "2026-11-10T00:00:00Z")])).toEqual(["bol", "pod"]);
  });
  it("a TONU invoice needs only the rate confirmation", () => {
    expect(papersMissing([], TONU_PAPERS)).toEqual(["rate_confirmation"]);
    expect(papersMissing([doc("rate_confirmation")], TONU_PAPERS)).toEqual([]);
  });
  it("other kinds do not stand in for a paper", () => {
    expect(papersMissing([doc("lumper_receipt"), doc("other")])).toEqual([...INVOICE_PAPERS]);
  });
});

describe("the view's column and the words", () => {
  it("reads documents_missing defensively, in order", () => {
    expect(missingFromRow(["pod", "bol"])).toEqual(["bol", "pod"]);
    expect(missingFromRow(["passport"])).toEqual([]);
    expect(missingFromRow(null)).toEqual([]);
  });
  it("one sentence for what is missing", () => {
    expect(papersMissingText([])).toBeNull();
    expect(papersMissingText(["bol"])).toBe("Add the BOL before invoicing.");
    expect(papersMissingText(["rate_confirmation", "bol", "pod"])).toBe("Add the rate confirmation, BOL and POD before invoicing.");
  });
  it("each paper's code is an accounting code with its own sentence", () => {
    for (const p of INVOICE_PAPERS) {
      const code = paperMissingCode(p);
      expect(accountingErrorCode({ code: "P0001", message: code })).toBe(code);
      expect(errorMessage(code)).toBe(papersMissingText([p]));
    }
  });
});

describe("a revised rate confirmation (0048)", () => {
  const doc = (kind: string, review_status: "pending" | "accepted" | "rejected", archived_at: string | null = null) => ({ kind, review_status, archived_at });
  it("counts as the rate confirmation while accepted or pending", () => {
    expect(papersMissing([doc("revised_rate_confirmation", "pending")])).toEqual(["bol", "pod"]);
    expect(papersMissing([doc("revised_rate_confirmation", "accepted")], ["rate_confirmation"])).toEqual([]);
  });
  it("revised rejected or archived does not count, the first one still does", () => {
    expect(papersMissing([doc("revised_rate_confirmation", "rejected")], ["rate_confirmation"])).toEqual(["rate_confirmation"]);
    expect(papersMissing([doc("revised_rate_confirmation", "accepted", "2026-12-01T00:00:00Z")], ["rate_confirmation"])).toEqual(["rate_confirmation"]);
    expect(papersMissing([doc("revised_rate_confirmation", "rejected"), doc("rate_confirmation", "accepted")], ["rate_confirmation"])).toEqual([]);
  });
});
