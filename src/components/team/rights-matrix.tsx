"use client";

import { useId } from "react";
import { cx } from "@/components/ui/cx";
import type { AccessLevel, ModuleAccess, ModuleKey } from "@/lib/rights/modules";
import { FULL_ACCESS_WARNING, type LevelChoice } from "@/lib/team/rules";

/** `off`: the module is switched off for the room ("Off for this company"): the row shows what is held, disabled. */
export type MatrixRow = { key: ModuleKey; label: string; hint?: string; off?: boolean };

const CHOICES: { value: LevelChoice; label: string }[] = [
  { value: "none", label: "None" },
  { value: "view", label: "View" },
  { value: "edit", label: "Edit" },
];

/**
 * One row per module (built or future), three choices: None, View, Edit.
 * Choices the actor may not give are disabled (allowedLevels), and so is
 * every choice of a module switched off for the room (`off`); the server
 * checks again (keepOffModules, the grant rules). Edit on the "Settings
 * and team" row (key admin) is full access: a warning under the matrix says
 * so, and every other row reads "Edit (full access)", dimmed. Controlled: the form posts `value` as one JSON field.
 */
export function RightsMatrix({
  rows,
  value,
  onChange,
  allowed,
  disabled,
}: {
  rows: MatrixRow[];
  value: ModuleAccess;
  onChange: (next: ModuleAccess) => void;
  allowed: Record<ModuleKey, Record<LevelChoice, boolean>>;
  disabled?: boolean;
}) {
  const pick = (key: ModuleKey, choice: LevelChoice) => {
    const next: ModuleAccess = { ...value };
    if (choice === "none") delete next[key];
    else next[key] = choice as AccessLevel;
    onChange(next);
  };

  // Decision 10: Edit on "Settings and team" (key admin) is full access; the other rows then say so and are dimmed.
  const full = value.admin === "edit";
  const warningId = useId();
  return (
    <div className="flex flex-col gap-2">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th scope="col" className="border-b border-line py-1.5 pr-2 text-left text-label font-normal uppercase tracking-[.06em] text-muted">
              Module
            </th>
            {CHOICES.map((c) => (
              <th key={c.value} scope="col" className="w-[64px] border-b border-line py-1.5 text-center text-label font-normal uppercase tracking-[.06em] text-muted">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const current: LevelChoice = value[r.key] ?? "none";
            const covered = full && r.key !== "admin";
            return (
              <tr key={r.key} className={covered ? "opacity-60" : undefined}>
                <th scope="row" className="border-b border-line2 py-1.5 pr-2 text-left font-normal">
                  <span className="text-text">{r.label}</span>
                  {covered ? <span className="ml-2 text-secondary text-text2">Edit (full access)</span> : r.hint ? <span className="ml-2 text-secondary text-muted">{r.hint}</span> : null}
                </th>
                {CHOICES.map((c) => {
                  const off = disabled || r.off || !allowed[r.key][c.value];
                  return (
                    <td key={c.value} className="border-b border-line2 py-1.5 text-center">
                      <input
                        type="radio"
                        name={`rights-${r.key}`}
                        aria-label={`${r.label}: ${c.label}`}
                        checked={current === c.value}
                        disabled={off}
                        aria-describedby={covered ? warningId : undefined}
                        onChange={() => pick(r.key, c.value)}
                        className={cx("size-3.5 accent-[var(--btn-bg)]", off ? "cursor-not-allowed opacity-50" : "cursor-pointer")}
                      />
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {full ? (
        <p id={warningId} role="status" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
          {FULL_ACCESS_WARNING}
        </p>
      ) : null}
    </div>
  );
}
