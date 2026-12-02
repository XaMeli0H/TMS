import { summarizeRateConReads } from "./rate-con-usage-core";

describe("summarizeRateConReads", () => {
  it("sums reads and tokens per room, most reads first", () => {
    const rows = [
      { organization_id: "A", input_tokens: 100, output_tokens: 10 },
      { organization_id: "B", input_tokens: 5, output_tokens: 1 },
      { organization_id: "A", input_tokens: 200, output_tokens: 20 },
    ];
    expect(summarizeRateConReads(rows, new Map([["A", "Acme"]]))).toEqual([
      { organizationId: "A", roomName: "Acme", reads: 2, inputTokens: 300, outputTokens: 30 },
      { organizationId: "B", roomName: "B", reads: 1, inputTokens: 5, outputTokens: 1 },
    ]);
    expect(summarizeRateConReads([], new Map())).toEqual([]);
  });
});
