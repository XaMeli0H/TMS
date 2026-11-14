"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { buttonClass } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { advanceLoad, setLoadBillingStatus, stepBackLoad } from "@/lib/actions/loads";
import { errorMessage } from "@/lib/errors/messages";
import { utcToZonedLocal } from "@/lib/format/datetime";
import { billingNoteRequired } from "@/lib/loads/billing";
import { BILLING_STATUSES } from "@/lib/loads/model";
import { FUTURE_TOLERANCE_MS, MAX_PAST_MS } from "@/lib/loads/status-machine";
import type { FormState } from "@/lib/masterdata/form";
import type { BillingStatus } from "@/types/database";
import { fieldError, FormAlert, LoadFormIds, useLoadAction } from "./form-state";

/** Plain data from the server (LoadDialogs): what the dialog offers on this load. */
export interface StatusDialogProps {
  loadId: string;
  updatedAt: string;
  closeHref: string;
  returnTo: string;
  /** The server's clock when the dialog was rendered (ISO). */
  now: string;
  /** The next step, its time zone (the stop it acts on) and the latest stamp on the load; null when there is none. */
  next: { label: string; zone: string; zoneLabel: string; latest: string | null; blocked: string | null } | null;
  /** The route cannot be travelled: one plain line instead of a step. */
  routeBroken: boolean;
  /** "Step back to …": the label of the status it leads to; null when there is none. */
  back: string | null;
  /** Why a step back is refused (billing has started). */
  backRefusal: string | null;
  /** Billing (accounting edit on a delivered load): the current status and its BILLING_TRANSITIONS. */
  billing: { current: BillingStatus; options: readonly BillingStatus[] } | null;
}

const TICK_MS = 15_000;
const billingLabel = (b: string) => BILLING_STATUSES.find((x) => x.value === b)?.label ?? b;

/**
 * The step's time. Untouched, it shows "now" in the stop's zone (never before
 * the latest stamp, kept current while the dialog is open, corrected for the
 * browser's clock skew) and posts that instant as `at` (ISO with Z), so a time
 * in the repeated hour of a fall-back night is never re-read from a local
 * string. Once edited it posts only `at_local`, which the server reads in the
 * same zone. Never both; never `at_tz`.
 */
function StepTime({ next, serverNow, posted, error }: { next: NonNullable<StatusDialogProps["next"]>; serverNow: string; posted: FormState["values"]; error?: string }) {
  const latest = next.latest === null ? null : Date.parse(next.latest);
  const [now, setNow] = useState(() => Date.parse(serverNow));
  const [touched, setTouched] = useState(posted?.at_local !== undefined);
  const [local, setLocal] = useState(posted?.at_local ?? "");

  useEffect(() => {
    if (touched) return;
    const skew = Date.parse(serverNow) - Date.now();
    const tick = () => setNow(Date.now() + skew);
    tick();
    const t = setInterval(tick, TICK_MS);
    return () => clearInterval(t);
  }, [touched, serverNow]);

  const instant = new Date(latest !== null && latest > now ? latest : now).toISOString();
  const shown = touched ? local : utcToZonedLocal(instant, next.zone);
  const max = utcToZonedLocal(new Date(now + FUTURE_TOLERANCE_MS).toISOString(), next.zone);
  const floor = Math.max(now - MAX_PAST_MS, latest ?? -Infinity);
  const min = utcToZonedLocal(new Date(floor).toISOString(), next.zone);

  return (
    <>
      {touched ? null : <input type="hidden" name="at" value={instant} />}
      <Field label={`Time (${next.zoneLabel})`} name="step-at" error={error} hint="Change it when the step happened earlier.">
        <Input
          id="step-at"
          type="datetime-local"
          name={touched ? "at_local" : undefined}
          value={shown}
          min={min}
          max={max}
          onChange={(e) => {
            setTouched(true);
            setLocal(e.target.value);
          }}
        />
      </Field>
    </>
  );
}

function NextStepForm({ p }: { p: StatusDialogProps & { next: NonNullable<StatusDialogProps["next"]> } }) {
  const { state, formAction, version } = useLoadAction(advanceLoad, p.updatedAt);
  return (
    <form action={formAction} noValidate className="flex flex-col gap-3">
      <LoadFormIds loadId={p.loadId} version={version} returnTo={p.returnTo} />
      <FormAlert state={state} fields={["at_local"]} />
      <div key={JSON.stringify(state.values ?? null)}>
        <StepTime next={p.next} serverNow={p.now} posted={state.values} error={fieldError(state, "at_local")} />
      </div>
      {p.next.blocked ? <p className="m-0 font-semibold text-bad">{errorMessage(p.next.blocked)} Reassign before the next step.</p> : null}
      <div className="flex justify-end">
        {p.next.blocked ? (
          <button type="submit" disabled className={buttonClass("primary")}>
            {p.next.label}
          </button>
        ) : (
          <SubmitButton>{p.next.label}</SubmitButton>
        )}
      </div>
    </form>
  );
}

function StepBackForm({ p, label }: { p: StatusDialogProps; label: string }) {
  const { state, formAction, version } = useLoadAction(stepBackLoad, p.updatedAt);
  return (
    <form action={formAction} noValidate className="flex flex-col gap-3">
      <LoadFormIds loadId={p.loadId} version={version} returnTo={p.returnTo} />
      <FormAlert state={state} fields={["note"]} />
      <Field label="Note" name="back-note" error={fieldError(state, "note")} hint="Say why the step is undone.">
        <Textarea key={JSON.stringify(state.values ?? null)} id="back-note" name="note" rows={2} maxLength={2000} required defaultValue={state.values?.note ?? ""} />
      </Field>
      <div className="flex justify-end">
        <SubmitButton variant="secondary">{`Step back to ${label}`}</SubmitButton>
      </div>
    </form>
  );
}

function BillingForm({ p, billing }: { p: StatusDialogProps; billing: NonNullable<StatusDialogProps["billing"]> }) {
  const { state, formAction, version } = useLoadAction(setLoadBillingStatus, p.updatedAt);
  return (
    <form action={formAction} noValidate className="flex flex-col gap-3">
      <LoadFormIds loadId={p.loadId} version={version} returnTo={p.returnTo} />
      <FormAlert state={state} fields={["to", "note"]} />
      <BillingFields key={JSON.stringify(state.values ?? null)} billing={billing} state={state} />
      <div className="flex justify-end">
        <SubmitButton variant="secondary">Change billing</SubmitButton>
      </div>
    </form>
  );
}

/**
 * The target and the note; the note is required as soon as a correction
 * backwards is chosen. Uncontrolled and remounted with the posted values after
 * a failed submit: React resets the form after its action, and a reset returns
 * an uncontrolled field to its default (here: what was posted).
 */
function BillingFields({ billing, state }: { billing: NonNullable<StatusDialogProps["billing"]>; state: FormState }) {
  const [to, setTo] = useState(state.values?.to ?? "");
  const required = (billing.options as readonly string[]).includes(to) && billingNoteRequired(billing.current, to as BillingStatus);
  return (
    <>
      <Field label="Billing" name="billing-to" error={fieldError(state, "to")} hint={`Now: ${billingLabel(billing.current)}`}>
        <Select id="billing-to" name="to" defaultValue={to} onChange={(e) => setTo(e.target.value)} required>
          <option value="">Choose a billing status</option>
          {billing.options.map((b) => (
            <option key={b} value={b}>
              {billingNoteRequired(billing.current, b) ? `Back to ${billingLabel(b)}` : billingLabel(b)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={required ? "Note (required)" : "Note"} name="billing-note" error={fieldError(state, "note")} hint={required ? "Say why billing goes back." : undefined}>
        <Textarea id="billing-note" name="note" rows={2} maxLength={2000} required={required} defaultValue={state.values?.note ?? ""} />
      </Field>
    </>
  );
}

/**
 * "Update status" (`?status=1`): the next step with its time, the step back
 * with a note, and for accounting the billing status. Each is its own form
 * with its own answer; whichever succeeds closes the dialog.
 */
export function StatusDialog(p: StatusDialogProps) {
  const sections = [
    p.next ? <NextStepForm key="next" p={{ ...p, next: p.next }} /> : null,
    p.routeBroken ? (
      <p key="route" className="m-0 text-bad">
        The stops need fixing before this load can move: a pickup first, a delivery last.
      </p>
    ) : null,
    p.back ? <StepBackForm key="back" p={p} label={p.back} /> : null,
    p.backRefusal ? (
      <p key="back-refusal" className="m-0 text-text2">
        {errorMessage(p.backRefusal)}
      </p>
    ) : null,
    p.billing && p.billing.options.length > 0 ? <BillingForm key="billing" p={p} billing={p.billing} /> : null,
  ].filter(Boolean);
  return (
    <Dialog open title="Update status" closeHref={p.closeHref}>
      <div className="flex flex-col gap-4 [&>*+*]:border-t [&>*+*]:border-line [&>*+*]:pt-4">
        {sections.length ? sections : <p className="m-0 text-text2">Nothing to change on this load.</p>}
      </div>
      <div className="mt-4 flex justify-end border-t border-line pt-3">
        <Link href={p.closeHref} scroll={false} className={buttonClass("ghost")}>
          Close
        </Link>
      </div>
    </Dialog>
  );
}
