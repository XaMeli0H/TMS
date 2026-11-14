// Types of the master-data layer that pure modules (model, form, list) need.
// No server-only import here or below: client forms and the seed script import these.
import type { FormState } from "./form";

/** A table of master data: its name, the audit entity type and the constraint → field map for fieldErrorFromPg. */
export interface EntityTable {
  table: string;
  entityType: string;
  constraints: Record<string, string>;
}

/** Outcome of a write: the row id, or the form state to show (codes, never database text). */
export type MutationResult = { ok: true; id: string } | { ok: false; state: FormState };
