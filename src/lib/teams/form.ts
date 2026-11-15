// The team form's server-side schema. Pure.
import { parseForm, type FieldSpec, type ParseResult } from "@/lib/masterdata/form";

/** The manager is a member id; the action checks it was offered. */
export const TEAM_FORM_SCHEMA = {
  name: { kind: "text", required: true, max: 100 },
  manager_member_id: { kind: "uuid" },
} satisfies Record<string, FieldSpec>;

export function parseTeamForm(input: FormData | Record<string, string>): ParseResult {
  return parseForm(input, TEAM_FORM_SCHEMA);
}
