import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { readAnthropicKey } from "@/lib/platform/secrets";
import { createAdminClient } from "@/lib/supabase/admin";
import { RATE_CON_INSTRUCTION, RATE_CON_SCHEMA } from "./rate-con-prompt";

// Reading a rate confirmation through the model (group 3, point 3). The caller
// guards first (loads edit in the room). One call per read, no retries; every
// read — or a read stopped by the daily limit — leaves a row in rate_con_reads.
// The key and the document never reach a log line.

export const RATE_CON_MODEL = "claude-haiku-5-5";
/** Reads per room per UTC day. */
export const RATE_CON_DAILY_LIMIT = 100;
export const RATE_CON_MAX_BYTES = 4 * 1024 * 1024;
export const RATE_CON_TIMEOUT_MS = 30_000;

export type RateConFile = { bytes: Uint8Array; type: "pdf" | "jpeg" | "png" };
type Tokens = { inputTokens: number; outputTokens: number };
export type ModelCall = (key: string, file: RateConFile) => Promise<({ outcome: "ok"; output: unknown } | { outcome: "refused" | "failed" }) & Tokens>;
export type RateConCode = "rate_con_no_key" | "rate_con_limit" | "rate_con_refused" | "rate_con_failed";

export type RateConLogRow = {
  organization_id: string;
  member_id: string | null;
  file_bytes: number;
  outcome: "ok" | "refused" | "failed" | "limit";
  input_tokens: number;
  output_tokens: number;
};

/** Where the key comes from and the reads are counted and logged. */
export interface RateConStore {
  readKey(): Promise<string | null>;
  /** Rows of the room since `sinceIso`, limit rows left out. */
  countSince(organizationId: string, sinceIso: string): Promise<number>;
  log(row: RateConLogRow): Promise<void>;
}

const adminStore: RateConStore = {
  readKey: readAnthropicKey,
  async countSince(organizationId, sinceIso) {
    const { count, error } = await createAdminClient()
      .from("rate_con_reads")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .gte("created_at", sinceIso)
      .neq("outcome", "limit");
    if (error) throw new Error(`rate con reads: count: ${error.message}`);
    return count ?? 0;
  },
  async log(row) {
    const { error } = await createAdminClient().from("rate_con_reads").insert(row);
    if (error) throw new Error(`rate con reads: insert: ${error.message}`);
  },
};

/** The one model call: the document, the instruction, the answer's schema. */
export const anthropicCall: ModelCall = async (key, file) => {
  const data = Buffer.from(file.bytes).toString("base64");
  const block: Anthropic.ContentBlockParam =
    file.type === "pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
      : { type: "image", source: { type: "base64", media_type: file.type === "png" ? "image/png" : "image/jpeg", data } };
  try {
    const client = new Anthropic({ apiKey: key, timeout: RATE_CON_TIMEOUT_MS, maxRetries: 0 });
    const r = await client.messages.create({
      model: RATE_CON_MODEL,
      max_tokens: 4096,
      messages: [{ role: "user", content: [block, { type: "text", text: RATE_CON_INSTRUCTION }] }],
      output_config: { format: { type: "json_schema", schema: RATE_CON_SCHEMA } },
    });
    const tokens = { inputTokens: r.usage.input_tokens, outputTokens: r.usage.output_tokens };
    if (r.stop_reason === "refusal") return { outcome: "refused", ...tokens };
    const text = r.content.find((b) => b.type === "text");
    if (r.stop_reason !== "end_turn" || !text || text.type !== "text") return { outcome: "failed", ...tokens };
    try {
      return { outcome: "ok", output: JSON.parse(text.text) as unknown, ...tokens };
    } catch {
      return { outcome: "failed", ...tokens };
    }
  } catch (e) {
    // The class name only: an SDK error's message may quote the request.
    console.error("[rate-con] model call failed", { error: e instanceof Error ? e.constructor.name : typeof e });
    return { outcome: "failed", inputTokens: 0, outputTokens: 0 };
  }
};

/** Start of the UTC day of `now`, as ISO. */
function utcDayStart(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
}

/** Reads `file` for the room: the key, the daily limit, one call, one log row. */
export async function readRateCon(
  i: { organizationId: string; memberId: string | null; file: RateConFile },
  deps: { call?: ModelCall; now?: () => Date; store?: RateConStore } = {},
): Promise<{ ok: true; output: unknown } | { ok: false; code: RateConCode }> {
  const store = deps.store ?? adminStore;
  const now = (deps.now ?? (() => new Date()))();
  const key = await store.readKey();
  if (!key) return { ok: false, code: "rate_con_no_key" };
  const base = { organization_id: i.organizationId, member_id: i.memberId, file_bytes: i.file.bytes.byteLength };
  const log = async (row: RateConLogRow) => {
    try {
      await store.log(row);
    } catch (e) {
      console.error("[rate-con] log row not written", { error: e instanceof Error ? e.message : String(e) });
    }
  };
  if ((await store.countSince(i.organizationId, utcDayStart(now))) >= RATE_CON_DAILY_LIMIT) {
    await log({ ...base, outcome: "limit", input_tokens: 0, output_tokens: 0 });
    return { ok: false, code: "rate_con_limit" };
  }
  const r = await (deps.call ?? anthropicCall)(key, i.file);
  await log({ ...base, outcome: r.outcome, input_tokens: r.inputTokens, output_tokens: r.outputTokens });
  if (r.outcome === "ok") return { ok: true, output: r.output };
  return { ok: false, code: r.outcome === "refused" ? "rate_con_refused" : "rate_con_failed" };
}
