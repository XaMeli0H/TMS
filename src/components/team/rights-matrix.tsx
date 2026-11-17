"use client";

import { useEffect, useId, useRef } from "react";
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
 *
 * Phone (docs/mobile.md): the same radios, drawn by classes as one row per module with a three-part
 * segmented control (None, View, Edit; 44px targets, the chosen part filled); the full-access
 * warning shows right under the "Settings" row that sets it, not at the foot of the list.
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
  // Phone: the warning under the Settings row comes into view when Edit there turns full access on
  // (a no-op on a desktop, where that copy is not displayed).
  const phoneWarning = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (full) phoneWarning.current?.scrollIntoView?.({ block: "nearest" });
  }, [full]);
  return (
    <div className="flex flex-col gap-2">
      <table className="w-full border-collapse max-md:block">
        <thead className="max-md:hidden">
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
        <tbody className="max-md:block">
          {rows.flatMap((r) => {
            const current: LevelChoice = value[r.key] ?? "none";
            const covered = full && r.key !== "admin";
            return [
              <tr key={r.key} className={cx(covered ? "opacity-60" : undefined, "max-md:flex max-md:items-center max-md:gap-2 max-md:border-b max-md:border-line2 max-md:py-1.5")}>
                <th scope="row" className="border-b border-line2 py-1.5 pr-2 text-left font-normal max-md:block max-md:min-w-0 max-md:flex-1 max-md:border-0 max-md:p-0">
                  <span className="text-text">{r.label}</span>
                  {covered ? (
                    <span className="ml-2 text-secondary text-text2 max-md:ml-0 max-md:block">Edit (full access)</span>
                  ) : r.hint ? (
                    <span className="ml-2 text-secondary text-muted max-md:ml-0 max-md:block">{r.hint}</span>
                  ) : null}
                </th>
                {CHOICES.map((c) => {
                  const off = disabled || r.off || !allowed[r.key][c.value];
                  return (
                    <td key={c.value} className="border-b border-line2 py-1.5 text-center max-md:block max-md:border-0 max-md:p-0">
                      {/* The phone's segment: the label is the 44px target and shows the choice's word; no box of its own on a desktop. */}
                      <label
                        className={cx(
                          "contents max-md:relative max-md:flex max-md:min-h-11 max-md:w-14 max-md:items-center max-md:justify-center max-md:border max-md:border-line max-md:text-secondary max-md:text-text2",
                          "max-md:has-checked:border-btn-bg max-md:has-checked:bg-btn-bg max-md:has-checked:font-semibold max-md:has-checked:text-btn-fg max-md:has-focus-visible:outline-2 max-md:has-focus-visible:outline-selbar",
                          c.value === "none" ? "max-md:rounded-l-control" : "max-md:-ml-px",
                          c.value === "edit" && "max-md:rounded-r-control",
                          off ? "max-md:cursor-not-allowed max-md:opacity-50" : "max-md:cursor-pointer",
                        )}
                      >
                      <input
                        type="radio"
                        name={`rights-${r.key}`}
                        aria-label={`${r.label}: ${c.label}`}
                        checked={current === c.value}
                        disabled={off}
                        aria-describedby={covered ? warningId : undefined}
                        onChange={() => pick(r.key, c.value)}
                        className={cx("size-3.5 accent-[var(--btn-bg)] max-md:sr-only", off ? "cursor-not-allowed opacity-50" : "cursor-pointer")}
                      />
                      <span aria-hidden="true" className="md:hidden">
                        {c.label}
                      </span>
                      </label>
                    </td>
                  );
                })}
              </tr>,
              // Phone only: the warning right under the row that gave full access (the desktop's is under the matrix).
              ...(full && r.key === "admin"
                ? [
                    <tr key="full-warning" className="hidden max-md:block max-md:py-1.5">
                      <td className="max-md:block">
                        <p ref={phoneWarning} aria-live="polite" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
                          {FULL_ACCESS_WARNING}
                        </p>
                      </td>
                    </tr>,
                  ]
                : []),
            ];
          })}
        </tbody>
      </table>
      {full ? (
        <p id={warningId} role="status" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg max-md:hidden">
          {FULL_ACCESS_WARNING}
        </p>
      ) : null}
    </div>
  );
}
