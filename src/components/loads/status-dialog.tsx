"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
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
  /** A booked load without its driver or truck: the dialog says so and links to the crew (`assign=1`) instead of offering "Mark assigned". */
  assignCrewHref: string | null;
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
const MINUTE_MS = 60_000;
const billingLabel = (b: string) => BILLING_STATUSES.find((x) => x.value === b)?.label ?? b;

/**
 * The browser's clock, to the minute, as an external store: it ticks every
 * 15 seconds and whenever the window regains focus, the page becomes visible
 * again or is restored from the back/forward cache. Nothing comes from the
 * server's render time (fix round 1, ruling 2). The server snapshot is null:
 * the server and the hydrating client both render an empty field, then the
 * client shows its own current time, so a restored or slow page never shows
 * an old time and never mismatches.
 */
function subscribeClock(onChange: () => void): () => void {
  const t = setInterval(onChange, TICK_MS);
  const onVisible = () => {
    if (document.visibilityState === "visible") onChange();
  };
  window.addEventListener("focus", onChange);
  window.addEventListener("pageshow", onChange);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearInterval(t);
    window.removeEventListener("focus", onChange);
    window.removeEventListener("pageshow", onChange);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
const clockMinute = () => Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
const noClock = () => null;

/** "Now", never before the latest stamp on the load. */
const notBefore = (t: number, latest: number | null) => (latest !== null && latest > t ? latest : t);

/** Which step a time was entered for: an entered time never carries over to another step (fix round 1, ruling 4). */
const stepKeyOf = (next: NonNullable<StatusDialogProps["next"]>) => `${next.label}|${next.zone}`;

/**
 * The step's time.
 *
 * Untouched, it shows the browser's current time in the stop's zone (live,
 * never before the latest stamp; held still while the field has focus, so a
 * native picker is never changed under the user's hands) and the form posts
 * `at`, an exact instant written from the clock at the moment of submit
 * (NextStepForm), so a time in the repeated hour of a fall-back night is never
 * re-read from a local string.
 *
 * Touched means a value different from the default it showed (fix round 1,
 * ruling 3): then only `at_local` is posted, read by the server in the same
 * zone. Typing the default, or clearing the field, returns to untouched.
 * Never both; never `at_tz`.
 */
function StepTime({ next, posted, error }: { next: NonNullable<StatusDialogProps["next"]>; posted: FormState["values"]; error?: string }) {
  const latest = next.latest === null ? null : Date.parse(next.latest);
  const live = useSyncExternalStore(subscribeClock, clockMinute, noClock);
  const [held, setHeld] = useState<number | null>(null);
  const [typed, setTyped] = useState<string | null>(() => (posted?.step === stepKeyOf(next) && posted.at_local ? posted.at_local : null));

  const now = held ?? live;
  const defaultInstant = now === null ? null : new Date(notBefore(now, latest)).toISOString();
  const defaultLocal = defaultInstant === null ? "" : utcToZonedLocal(defaultInstant, next.zone);
  const local = (iso: number) => utcToZonedLocal(new Date(iso).toISOString(), next.zone);

  return (
    <>
      {typed === null && defaultInstant !== null ? <input type="hidden" name="at" value={defaultInstant} /> : null}
      <Field label={`Time (${next.zoneLabel})`} name="step-at" error={error} hint="Change it when the step happened earlier.">
        <Input
          id="step-at"
          type="datetime-local"
          name={typed === null ? undefined : "at_local"}
          value={typed ?? defaultLocal}
          min={now === null ? undefined : local(Math.max(now - MAX_PAST_MS, latest ?? -Infinity))}
          max={now === null ? undefined : local(now + FUTURE_TOLERANCE_MS)}
          onFocus={() => setHeld(live)}
          onBlur={() => setHeld(null)}
          onChange={(e) => {
            const v = e.target.value;
            setTyped(v === "" || v === defaultLocal ? null : v);
          }}
        />
      </Field>
    </>
  );
}

function NextStepForm({ p }: { p: StatusDialogProps & { next: NonNullable<StatusDialogProps["next"]> } }) {
  const { state, formAction, version } = useLoadAction(advanceLoad, p.updatedAt);
  const latest = p.next.latest === null ? null : Date.parse(p.next.latest);
  const stepKey = stepKeyOf(p.next);
  // Every way of submitting (Enter, the button, requestSubmit) runs this: an
  // untouched time is the clock at this moment, not at the last render.
  const submit = (form: FormData) => {
    if (form.has("at")) form.set("at", new Date(notBefore(Date.now(), latest)).toISOString());
    return formAction(form);
  };
  const reasonId = "step-blocked";
  return (
    <form action={submit} noValidate className="flex flex-col gap-3">
      <LoadFormIds loadId={p.loadId} version={version} returnTo={p.returnTo} />
      <input type="hidden" name="step" value={stepKey} />
      <FormAlert state={state} fields={["at_local"]} />
      <div key={`${stepKey}|${JSON.stringify(state.values ?? null)}`}>
        <StepTime next={p.next} posted={state.values} error={fieldError(state, "at_local")} />
      </div>
      {p.next.blocked ? (
        <p id={reasonId} className="m-0 font-semibold text-bad">
          {errorMessage(p.next.blocked)} Reassign before the next step.
        </p>
      ) : null}
      <div className="flex justify-end">
        {p.next.blocked ? (
          <button type="submit" disabled aria-describedby={reasonId} className={buttonClass("primary")}>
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
    p.assignCrewHref ? (
      <div key="assign-crew" className="flex flex-col items-start gap-2">
        <p className="m-0 text-text2">{errorMessage("crew_required")}</p>
        <Link href={p.assignCrewHref} scroll={false} className={buttonClass("primary")}>
          Assign crew
        </Link>
      </div>
    ) : null,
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
