"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { errorCode } from "@/lib/actions/action-error";
import { saveComplianceItem } from "@/lib/actions/safety";
import { errorMessage } from "@/lib/errors/messages";
import { ownerValue, parseOwnerValue } from "@/lib/safety/form";
import { COMPLIANCE_FIELDS, itemKindsFor, ownerLabel, paperName } from "@/lib/safety/model";
import type { ComplianceItem, ComplianceOwnerType } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

type Option = { value: string; label: string };
export type OwnerChoices = { drivers: Option[]; trucks: Option[]; trailers: Option[] };

/** Archive in the edit dialog's footer: runs the bound action, then closes the dialog. */
function ArchivePaper({ action, closeHref }: { action: () => Promise<void>; closeHref: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = () => {
    setError(null);
    start(async () => {
      try {
        await action();
        router.replace(closeHref, { scroll: false });
      } catch (e) {
        unstable_rethrow(e);
        setError(errorMessage(errorCode(e)));
      }
    });
  };
  return (
    <div className="flex items-center gap-2">
      <Button variant="danger" onClick={run} disabled={pending} aria-busy={pending || undefined}>
        {pending ? <Spinner label="Archiving" /> : null}
        Archive
      </Button>
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Add or edit a dated paper (a compliance item). From an owner's card the
 * owner is fixed (`owner`); on the Safety page the form offers the room's
 * drivers, trucks and trailers (`choices`) and the paper kinds of the chosen
 * one. An edit keeps the item's owner and may archive it (`archive`). The
 * server validates everything again (saveComplianceItem).
 */
export function ComplianceForm({
  item,
  owner,
  choices,
  closeHref,
  archive,
}: {
  item: ComplianceItem | null;
  owner: { type: ComplianceOwnerType; id: string; name: string } | null;
  choices?: OwnerChoices;
  closeHref: string;
  archive?: () => Promise<void>;
}) {
  const fixed = owner ? ownerValue(owner.type, owner.id) : "";
  const [chosen, setChosen] = useState(fixed);
  return (
    <EntityForm
      action={saveComplianceItem}
      title={item ? `Edit ${paperName(item.kind, item.title)}${owner ? ` · ${ownerLabel(owner.type, owner.name)}` : ""}` : owner ? `Add paper · ${ownerLabel(owner.type, owner.name)}` : "Add paper"}
      closeHref={closeHref}
      returnTo={closeHref}
      id={item?.id}
      updatedAt={item?.updated_at}
      secondaryAction={item && archive ? <ArchivePaper action={archive} closeHref={closeHref} /> : undefined}
    >
      {(s) => {
        const f = formHelpers(s, item);
        const ownerNow = owner ? fixed : chosen;
        const type = parseOwnerValue(ownerNow)?.type ?? null;
        const kinds = type ? itemKindsFor(type) : [];
        return (
          <>
            {owner ? (
              <input type="hidden" name="owner" value={fixed} />
            ) : (
              <div className="col-span-2">
                <Field label="Driver or unit" name="owner" error={f.error("owner")}>
                  <Select name="owner" defaultValue={ownerNow} onChange={(e) => setChosen(e.target.value)}>
                    <option value="">—</option>
                    {(
                      [
                        ["Drivers", "driver", choices?.drivers ?? []],
                        ["Trucks", "truck", choices?.trucks ?? []],
                        ["Trailers", "trailer", choices?.trailers ?? []],
                      ] as const
                    ).map(([label, t, list]) =>
                      list.length ? (
                        <optgroup key={t} label={label}>
                          {list.map((o) => (
                            <option key={o.value} value={ownerValue(t, o.value)}>
                              {t === "driver" ? o.label : ownerLabel(t, o.label)}
                            </option>
                          ))}
                        </optgroup>
                      ) : null,
                    )}
                  </Select>
                </Field>
              </div>
            )}
            <Field label={COMPLIANCE_FIELDS.kind.label} name="kind" error={f.error("kind")} hint={type ? undefined : "Choose the driver or unit first."}>
              <Select key={type ?? "none"} name="kind" defaultValue={f.value("kind")} disabled={!type}>
                <option value="">—</option>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {paperName(k)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={COMPLIANCE_FIELDS.expires_on.label} name="expires_on" error={f.error("expires_on")}>
              <DateField name="expires_on" defaultValue={f.value("expires_on")} required />
            </Field>
            <Field label={COMPLIANCE_FIELDS.title.label} name="title" error={f.error("title")} hint="For Other: what the paper is.">
              <Input name="title" defaultValue={f.value("title")} maxLength={60} autoComplete="off" />
            </Field>
            <div className="col-span-2">
              <Field label={COMPLIANCE_FIELDS.note.label} name="note" error={f.error("note")}>
                <Textarea name="note" defaultValue={f.value("note")} maxLength={500} />
              </Field>
            </div>
          </>
        );
      }}
    </EntityForm>
  );
}
