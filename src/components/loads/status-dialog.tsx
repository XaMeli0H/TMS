"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DIALOG_FOOTER_PHONE } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { advanceLoad, setLoadBillingStatus, stepBackLoad } from "@/lib/actions/loads";
import { errorMessage } from "@/lib/errors/messages";
import { utcToZonedLocal } from "@/lib/format/datetime";
import { billingNoteRequired } from "@/lib/loads/billing";
import { backRefusalMessage, stepTimeMessage } from "@/lib/loads/card";
import { BILLING_STATUSES } from "@/lib/loads/model";
import { FUTURE_TOLERANCE_MS, MAX_PAST_MS } from "@/lib/loads/status-machine";
import type { FormState } from "@/lib/masterdata/form";
import type { BillingStatus } from "@/types/database";
import { fieldError, FormAlert, LoadFormIds, useLoadAction } from "./form-state";
import { asksTooFast, TooFastDialog } from "./too-fast-dialog";

/** Plain data from the server (LoadDialogs): what the dialog offers on this load. */
export interface StatusDialogProps {
  loadId: string;
  updatedAt: string;
  closeHref: string;
  returnTo: string;
  /** A booked load without its driver or truck: the dialog says so and links to the crew (`assign=1`) instead of offering "Mark assigned". */
  assignCrewHref: string | null;
  /**
   * The next step, its time zone (the stop it acts on) and `latest`: the time its time is judged
   * against (stepReference — the stop stamps and the entry into the current trip status), the
   * floor of the default the field shows; null when there is no step.
   */
  next: { label: string; zone: string; zoneLabel: string; latest: string | null; blocked: string | null } | null;
  /** The route cannot be travelled: one plain line instead of a step. */
  routeBroken: boolean;
  /** "Step back to …": the label of the status it leads to; null when there is none. */
  back: string | null;
  /** Why a step back is refused (billing has started, or a delivered load's crew). */
  backRefusal: string | null;
  /** The room's Accounting module is switched off: nobody can reset billing (A1-2). */
  accountingOff?: boolean;
  /**
   * Billing (accounting edit on a delivered load): the current status and its BILLING_TRANSITIONS;
   * `podAccepted` (Phase 5): the load has an accepted POD. Without one, the move to Ready to bill
   * offers the override (a checkbox and a required note); absent reads as accepted.
   */
  billing: { current: BillingStatus; options: readonly BillingStatus[]; podAccepted?: boolean } | null;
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

/** "Now", never before the reference the step's time is judged against (`next.latest`, stepReference). */
const notBefore = (t: number, latest: number | null) => (latest !== null && latest > t ? latest : t);

/** Which step a time was entered for: an entered time never carries over to another step (fix round 1, ruling 4). */
const stepKeyOf = (next: NonNullable<StatusDialogProps["next"]>) => `${next.label}|${next.zone}`;

/**
 * The default the field shows at instant `t`, in the step's zone, to the minute: the later of the
 * browser's minute and the reference's minute (A1 fix round 1, ruling 1b), so a browser running
 * behind the server never proposes a time before the previous step.
 */
const defaultLocal = (t: number, latest: number | null, zone: string) => utcToZonedLocal(new Date(notBefore(t, latest)).toISOString(), zone);

/**
 * The step's time (fix round 2; A1 fix round 1).
 *
 * Until the user's first input it shows the live default (the browser's now in
 * the stop's zone, never before the reference) and keeps ticking, focused or
 * not; the field has no name and nothing carries a time: the server takes its
 * own now. From the
 * first input on it holds what the user entered and posts it as `at_local`;
 * an empty value while editing (a cleared segment of the native control) is
 * kept as it is, and only on blur does an empty field return to the live
 * default. Which of `at` and `at_local` is sent is decided at submit
 * (NextStepForm's `submit`), never here.
 */
function StepTime({ next, posted, error }: { next: NonNullable<StatusDialogProps["next"]>; posted: FormState["values"]; error?: string }) {
  // After a refused time the field keeps what was typed (`posted`) and takes the focus (A1-1): the
  // field is mounted afresh for every answer, so autoFocus applies to each refusal.
  const latest = next.latest === null ? null : Date.parse(next.latest);
  const live = useSyncExternalStore(subscribeClock, clockMinute, noClock);
  const [typed, setTyped] = useState<string | null>(() => (posted?.at_local ? posted.at_local : null));
  const shown = live === null ? null : defaultLocal(live, latest, next.zone);
  const local = (iso: number) => utcToZonedLocal(new Date(iso).toISOString(), next.zone);

  return (
    <>
      <Field label={`Time (${next.zoneLabel})`} name="step-at" error={error} hint="Change it when the step happened earlier.">
        <Input
          id="step-at"
          type="datetime-local"
          name={typed === null ? undefined : "at_local"}
          value={typed ?? shown ?? ""}
          min={live === null ? undefined : local(Math.max(live - MAX_PAST_MS, latest ?? -Infinity))}
          max={live === null ? undefined : local(live + FUTURE_TOLERANCE_MS)}
          autoFocus={error !== undefined}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() => {
            if (typed === "") setTyped(null);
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
  // The step the last answer belongs to: an entered time is restored only for it (fix round 1, ruling 4).
  const [answeredStep, setAnsweredStep] = useState<string | null>(null);
  /**
   * Every way of submitting (the button, Enter in the field or elsewhere,
   * requestSubmit) runs this, and it decides what is posted from what the
   * field shows against the live default of this moment (fix round 2,
   * ruling 1): a value the person changed → `at_local`; equal to the default,
   * empty or untouched → no time at all, and the server takes its own now,
   * which is never before anything stored (A1 fix round 1, ruling 1a; a slow
   * browser clock can no longer post a default the rule refuses). Never `at`,
   * never `at_tz`.
   */
  const submit = (form: FormData) => {
    const shown = form.get("at_local");
    if (!(typeof shown === "string" && shown !== "" && shown !== defaultLocal(Date.now(), latest, p.next.zone))) form.delete("at_local");
    form.delete("at");
    form.delete("at_tz");
    setAnsweredStep(stepKey);
    return formAction(form);
  };
  const reasonId = "step-blocked";
  // Decision 12: a step too fast for its leg is asked in its own small dialog over this one.
  const asking = asksTooFast(state);
  const [cancelled, setCancelled] = useState<FormState | null>(null);
  return (
    <>
      {asking && cancelled !== state ? (
        <TooFastDialog key={JSON.stringify(state.values ?? null)} state={state} formAction={formAction} loadId={p.loadId} version={version} returnTo={p.returnTo} onCancel={() => setCancelled(state)} />
      ) : null}
    <form action={submit} noValidate className="flex flex-col gap-3">
      <LoadFormIds loadId={p.loadId} version={version} returnTo={p.returnTo} />
      <FormAlert state={state} fields={["at_local"]} />
      <div key={`${stepKey}|${JSON.stringify(state.values ?? null)}`}>
        <StepTime
          next={p.next}
          posted={answeredStep === stepKey ? state.values : undefined}
          error={asking ? undefined : (stepTimeMessage(state.fieldErrors?.at_local, state.values?.at_limit, p.next.zone) ?? fieldError(state, "at_local"))}
        />
      </div>
      {p.next.blocked ? (
        <p id={reasonId} className="m-0 font-semibold text-bad">
          {errorMessage(p.next.blocked)} Reassign before the next step.
        </p>
      ) : null}
      <div className="flex justify-end max-md:[&>*]:flex-1">
        {p.next.blocked ? (
          <button type="submit" disabled aria-describedby={reasonId} className={buttonClass("primary")}>
            {p.next.label}
          </button>
        ) : (
          <SubmitButton>{p.next.label}</SubmitButton>
        )}
      </div>
    </form>
    </>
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
      <div className="flex justify-end max-md:[&>*]:flex-1">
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
      <div className="flex justify-end max-md:[&>*]:flex-1">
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
  const [override, setOverride] = useState(state.values?.pod_override === "on");
  // Phase 5: Ready to bill needs an accepted POD; accounting may go ahead without one, with a note.
  const podMissing = to === "ready_to_bill" && billing.podAccepted === false;
  const overriding = podMissing && override;
  const required = ((billing.options as readonly string[]).includes(to) && billingNoteRequired(billing.current, to as BillingStatus)) || overriding;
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
      {podMissing ? (
        <div className="flex flex-col gap-1">
          <p className="m-0 text-text2">This load has no accepted POD.</p>
          <Checkbox label="Bill without an accepted POD" name="pod_override" value="on" checked={override} onChange={(e) => setOverride(e.target.checked)} />
        </div>
      ) : null}
      <Field
        label={required ? "Note (required)" : "Note"}
        name="billing-note"
        error={fieldError(state, "note")}
        hint={overriding ? "Say why billing goes ahead without a POD." : required ? "Say why billing goes back." : undefined}
      >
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
      <div key="assign-crew" className="flex flex-col items-start gap-2 max-md:items-stretch">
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
        {backRefusalMessage(p.backRefusal, { canResetBilling: p.billing !== null && p.billing.options.length > 0, accountingOff: p.accountingOff ?? false })}
      </p>
    ) : null,
    p.billing && p.billing.options.length > 0 ? <BillingForm key="billing" p={p} billing={p.billing} /> : null,
  ].filter(Boolean);
  return (
    <Dialog open title="Update status" closeHref={p.closeHref}>
      <div className="flex flex-col gap-4 [&>*+*]:border-t [&>*+*]:border-line [&>*+*]:pt-4">
        {sections.length ? sections : <p className="m-0 text-text2">Nothing to change on this load.</p>}
      </div>
      {/* A phone: Close sticks to the bottom of the sheet (each section keeps its own button by its fields). */}
      <div className={`mt-4 flex justify-end border-t border-line pt-3 ${DIALOG_FOOTER_PHONE}`}>
        <Link href={p.closeHref} scroll={false} className={buttonClass("ghost")}>
          Close
        </Link>
      </div>
    </Dialog>
  );
}
