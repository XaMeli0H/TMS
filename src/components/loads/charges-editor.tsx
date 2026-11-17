"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { errorMessage } from "@/lib/errors/messages";
import { formatCents } from "@/lib/format/money";
import { addCharge, canAddCharge, chargeAmounts, removeCharge, setCharge, type LoadFormModel } from "@/lib/loads/form-model";
import { CHARGE_KINDS, MAX_CHARGES } from "@/lib/loads/model";
import type { ChargeKind } from "@/types/database";
import { IconButton } from "./row-button";

type Update = (fn: (m: LoadFormModel) => LoadFormModel) => void;

/**
 * The charges of a load: Kind, Amount ($, as typed), Description, and what the
 * server will read from the amount (a dash when it does not parse), with a
 * running total of the rows the server takes (its parser and range). An amount
 * the server would refuse is marked under the field once the user has left it
 * (and while typing from then on), and is not in the total. A row with neither amount nor
 * description is dropped by the server; a description without an amount is
 * refused there ("Required." on the amount).
 */
export function ChargesEditor({
  model,
  update,
  listError,
  rowError,
}: {
  model: LoadFormModel;
  update: Update;
  /** The message of a list-level error ("charges"). */
  listError: string | undefined;
  /** The message of a row's field error, by the row's stable key (errors follow their row). */
  rowError: (key: string, field: string) => string | undefined;
}) {
  const root = useRef<HTMLDivElement>(null);
  const focus = useRef<{ key: string | null } | null>(null);
  useLayoutEffect(() => {
    const f = focus.current;
    if (!f || !root.current) return;
    focus.current = null;
    const el =
      f.key === null
        ? root.current.querySelector<HTMLElement>("[data-add-charge]")
        : root.current.querySelector<HTMLElement>(`[data-charge-key="${CSS.escape(f.key)}"] select`);
    el?.focus();
  });

  const byKey = (key: string, fn: (m: LoadFormModel, i: number) => LoadFormModel) =>
    update((m) => {
      const i = m.charges.findIndex((c) => c.key === key);
      return i === -1 ? m : fn(m, i);
    });
  const { rows, errors, totalCents } = chargeAmounts(model);
  // Amounts the user has left once (blur): their own error shows from then on (OPS-3).
  const [left, setLeft] = useState<ReadonlySet<string>>(() => new Set());
  const amountError = (key: string, i: number) => {
    const server = rowError(key, "amount");
    if (server) return server;
    const code = errors[i];
    return code && left.has(key) ? errorMessage(code) : undefined;
  };
  const canAdd = canAddCharge(model);

  return (
    <div ref={root} className="col-span-2 flex flex-col gap-2">
      <h3 className="m-0 text-sm font-semibold">Charges</h3>
      {listError ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {listError}
        </p>
      ) : null}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {model.charges.map((c, i) => {
          const n = `charges.${i}`;
          const cents = rows[i];
          return (
            <li key={c.key} data-charge-key={c.key} className="flex items-start gap-2 max-md:flex-wrap max-md:border-b max-md:border-line2 max-md:pb-3">
              {c.id ? <input type="hidden" name={`${n}.id`} value={c.id} /> : null}
              <div className="w-36 shrink-0 max-md:w-auto max-md:min-w-0 max-md:flex-1">
                <Field label="Kind" name={`${n}.kind`} error={rowError(c.key, "kind")}>
                  <Select name={`${n}.kind`} defaultValue={c.kind} onChange={(e) => byKey(c.key, (m, j) => setCharge(m, j, { kind: e.target.value as ChargeKind }))}>
                    {CHARGE_KINDS.map((k) => (
                      <option key={k.value} value={k.value}>
                        {k.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <div className="w-32 shrink-0 max-md:w-28">
                <Field label="Amount ($)" name={`${n}.amount`} error={amountError(c.key, i)}>
                  <Input
                    name={`${n}.amount`}
                    value={c.amount}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    className="text-right num"
                    onChange={(e) => byKey(c.key, (m, j) => setCharge(m, j, { amount: e.target.value }))}
                    onBlur={() => setLeft((s) => (s.has(c.key) ? s : new Set(s).add(c.key)))}
                  />
                </Field>
              </div>
              <div className="min-w-0 flex-1 max-md:order-last max-md:basis-full">
                <Field label="Description" name={`${n}.description`} error={rowError(c.key, "description")}>
                  <Input
                    name={`${n}.description`}
                    value={c.description}
                    maxLength={200}
                    autoComplete="off"
                    onChange={(e) => byKey(c.key, (m, j) => setCharge(m, j, { description: e.target.value }))}
                  />
                </Field>
              </div>
              <p className="m-0 mt-[26px] w-24 shrink-0 text-right text-muted num max-md:hidden">
                <span className="sr-only">Reads as </span>
                {cents === null ? "—" : formatCents(cents)}
              </p>
              <IconButton
                label={`Remove charge ${i + 1}`}
                icon="x"
                className="mt-[22px] shrink-0 max-md:mt-[21px]"
                onClick={() =>
                  byKey(c.key, (m, j) => {
                    const next = removeCharge(m, j);
                    const neighbour = next.charges[j] ?? next.charges[j - 1];
                    focus.current = { key: neighbour?.key ?? null };
                    return next;
                  })
                }
              />
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          data-add-charge
          disabled={!canAdd}
          onClick={() =>
            update((m) => {
              const next = addCharge(m);
              if (next !== m) focus.current = { key: next.charges[next.charges.length - 1].key };
              return next;
            })
          }
        >
          <Icon name="plus" />
          Add charge
        </Button>
        {canAdd ? null : <p className="m-0 text-secondary text-muted">A load can have up to {MAX_CHARGES} charges.</p>}
        <p className="m-0 ml-auto font-semibold num" aria-live="polite">
          Total <span className="ml-2">{totalCents === null ? "—" : formatCents(totalCents)}</span>
        </p>
      </div>
    </div>
  );
}
