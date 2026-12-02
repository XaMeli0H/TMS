import { describe, expect, it } from "vitest";
import { RATE_CON_DAILY_LIMIT, readRateCon, type ModelCall, type RateConLogRow, type RateConStore } from "./rate-con";

const ORG = "11111111-1111-4111-8111-111111111111";
const FILE = { bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]), type: "pdf" as const };
const NOW = new Date("2026-12-08T15:30:00Z");

function store(o: { key?: string | null; today?: number } = {}) {
  const logged: RateConLogRow[] = [];
  const since: string[] = [];
  const s: RateConStore = {
    readKey: async () => (o.key === undefined ? "sk-ant-test" : o.key),
    countSince: async (org, iso) => {
      expect(org).toBe(ORG);
      since.push(iso);
      return o.today ?? 0;
    },
    log: async (row) => {
      logged.push(row);
    },
  };
  return { s, logged, since };
}

function fakeCall(answer: Awaited<ReturnType<ModelCall>>) {
  const seen: string[] = [];
  const call: ModelCall = async (key) => {
    seen.push(key);
    return answer;
  };
  return { call, seen };
}

const input = { organizationId: ORG, memberId: "M-1", file: FILE };

describe("readRateCon", () => {
  it("refuses without a key and calls nothing", async () => {
    const st = store({ key: null });
    const c = fakeCall({ outcome: "ok", output: {}, inputTokens: 1, outputTokens: 1 });
    expect(await readRateCon(input, { store: st.s, call: c.call, now: () => NOW })).toEqual({ ok: false, code: "rate_con_no_key" });
    expect(c.seen).toEqual([]);
    expect(st.logged).toEqual([]);
  });

  it("stops at the daily limit (UTC day), logs it and calls nothing", async () => {
    const st = store({ today: RATE_CON_DAILY_LIMIT });
    const c = fakeCall({ outcome: "ok", output: {}, inputTokens: 1, outputTokens: 1 });
    expect(await readRateCon(input, { store: st.s, call: c.call, now: () => NOW })).toEqual({ ok: false, code: "rate_con_limit" });
    expect(st.since).toEqual(["2026-12-08T00:00:00.000Z"]);
    expect(c.seen).toEqual([]);
    expect(st.logged).toEqual([{ organization_id: ORG, member_id: "M-1", file_bytes: 4, outcome: "limit", input_tokens: 0, output_tokens: 0 }]);
  });

  it("reports a refusal and logs its tokens", async () => {
    const st = store({ today: 3 });
    const c = fakeCall({ outcome: "refused", inputTokens: 900, outputTokens: 5 });
    expect(await readRateCon(input, { store: st.s, call: c.call, now: () => NOW })).toEqual({ ok: false, code: "rate_con_refused" });
    expect(st.logged).toEqual([{ organization_id: ORG, member_id: "M-1", file_bytes: 4, outcome: "refused", input_tokens: 900, output_tokens: 5 }]);
  });

  it("reports a failure", async () => {
    const st = store();
    const c = fakeCall({ outcome: "failed", inputTokens: 0, outputTokens: 0 });
    expect(await readRateCon(input, { store: st.s, call: c.call, now: () => NOW })).toEqual({ ok: false, code: "rate_con_failed" });
    expect(st.logged[0].outcome).toBe("failed");
  });

  it("returns the answer with the key passed to the call and an ok row", async () => {
    const st = store();
    const c = fakeCall({ outcome: "ok", output: { load_number: "A-1" }, inputTokens: 1200, outputTokens: 300 });
    expect(await readRateCon(input, { store: st.s, call: c.call, now: () => NOW })).toEqual({ ok: true, output: { load_number: "A-1" } });
    expect(c.seen).toEqual(["sk-ant-test"]);
    expect(st.logged).toEqual([{ organization_id: ORG, member_id: "M-1", file_bytes: 4, outcome: "ok", input_tokens: 1200, output_tokens: 300 }]);
  });

  it("still answers when the log row cannot be written", async () => {
    const st = store();
    st.s.log = async () => {
      throw new Error("insert failed");
    };
    const c = fakeCall({ outcome: "ok", output: {}, inputTokens: 1, outputTokens: 1 });
    expect(await readRateCon(input, { store: st.s, call: c.call, now: () => NOW })).toEqual({ ok: true, output: {} });
  });
});
