"use client";

import { createContext, useContext, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { advanceLoad } from "@/lib/actions/loads";
import { errorMessage } from "@/lib/errors/messages";
import { formLevelCodes, LoadFormIds, useLoadAction } from "./form-state";

type Shared = ReturnType<typeof useLoadAction>;

const Ctx = createContext<Shared | null>(null);

/**
 * Holds the quick button's action state for the whole stop list, so an
 * answer (say "saved but not recorded") stays on screen when the refreshed
 * card puts the button on the next stop. Key it by the load.
 */
export function NextStepState({ updatedAt, children }: { updatedAt: string; children: ReactNode }) {
  const shared = useLoadAction(advanceLoad, updatedAt);
  return <Ctx value={shared}>{children}</Ctx>;
}

/**
 * The timeline's next step: posts the load, its version and `returnTo`, and
 * no time (the database stamps its own clock). Every refusal is shown under
 * the button. Disabled while the crew cannot take the step.
 */
export function NextStepButton({
  loadId,
  updatedAt,
  label,
  returnTo,
  disabled = false,
  describedBy,
}: {
  loadId: string;
  updatedAt: string;
  label: string;
  returnTo: string;
  disabled?: boolean;
  /** The id of the line that says why the button is disabled. */
  describedBy?: string;
}) {
  const own = useLoadAction(advanceLoad, updatedAt);
  const { state, formAction, version } = useContext(Ctx) ?? own;
  const codes = formLevelCodes(state, []);
  return (
    <form action={formAction} className="mt-1.5 flex flex-col items-start gap-1">
      <LoadFormIds loadId={loadId} version={version} returnTo={returnTo} />
      {disabled ? (
        <Button type="submit" size="sm" disabled aria-describedby={describedBy}>
          {label}
        </Button>
      ) : (
        <SubmitButton variant="secondary" size="sm">
          {label}
        </SubmitButton>
      )}
      {codes.map((c) => (
        <p key={c} role="alert" className="m-0 text-secondary font-semibold text-bad">
          {errorMessage(c)}
        </p>
      ))}
    </form>
  );
}

/** The last answer of the quick button once the load has no next step (say "saved but not recorded" after "Mark delivered"). */
export function NextStepMessage() {
  const shared = useContext(Ctx);
  const codes = shared ? formLevelCodes(shared.state, []) : [];
  return codes.map((c) => (
    <p key={c} role="alert" className="m-0 text-secondary font-semibold text-bad">
      {errorMessage(c)}
    </p>
  ));
}
