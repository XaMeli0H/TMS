"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState } from "react";
import { RoomIdField } from "@/components/shell/room-scope";
import { SubmitButton } from "@/components/ui/submit-button";
import { errorCode } from "@/lib/actions/action-error";
import { testTelematicsConnection, type TestState } from "@/lib/actions/telematics";
import { ROOM_FIELD } from "@/lib/auth/room";
import { errorMessage } from "@/lib/errors/messages";
import { capabilityLines, waitText } from "@/lib/telematics/settings";
import { useConnectionDraft } from "./connection-draft";

/** The form posts only the room it was opened in (RoomIdField); the action compares it with the session's. */
async function run(_prev: TestState | undefined, form: FormData): Promise<TestState | undefined> {
  const roomId = form.get(ROOM_FIELD);
  try {
    return await testTelematicsConnection(typeof roomId === "string" ? roomId : "");
  } catch (e) {
    unstable_rethrow(e);
    return { error: errorCode(e) as TestState["error"] };
  }
}

/** The text of a test error: a provider code gets the sync's sentence, anything else its own. */
function errorText(state: TestState, tz: string): string {
  const code = state.error ?? "unknown";
  if (code === "wait" && state.waitUntil) return waitText(state.waitUntil, tz);
  if (code === "test_cooldown") return errorMessage("telematics_test_cooldown");
  if (code === "not_configured") return errorMessage("telematics_not_configured");
  // A test is not a sync: no "the next sync will try again" here, for any code (fix wave C-5, stream P P-3).
  if (code === "unavailable" || code === "rate_limited" || code === "internal") return errorMessage(`telematics_test_${code}`);
  if (["auth", "licence", "rate_limited", "unavailable", "bad_response", "no_token", "internal"].includes(code)) return errorMessage(`telematics_${code}`);
  return errorMessage(code);
}

/**
 * "Test connection" on the saved settings: the capability lines or the error's
 * sentence. `hasConnection`: a connection is saved (there is something to test).
 */
export function TestResult({ canEdit, hasConnection, tz }: { canEdit: boolean; hasConnection: boolean; tz: string }) {
  const [state, action] = useActionState(run, undefined);
  const { dirty } = useConnectionDraft();
  const lines = state?.report && state.provider ? capabilityLines(state.report, state.provider) : [];
  return (
    <div className="flex flex-col gap-2">
      {!canEdit ? (
        <p className="m-0 text-secondary text-muted">An admin with edit rights can test the connection.</p>
      ) : !hasConnection ? (
        <p className="m-0 text-secondary text-muted">Save a connection to test it.</p>
      ) : (
        <form action={action} className="flex flex-col gap-2">
          <RoomIdField />
          <p className="m-0 text-secondary text-muted">{dirty ? "Tests the saved settings. Save changes first." : "Tests the saved settings."}</p>
          <div>
            <SubmitButton variant="secondary">Test connection</SubmitButton>
          </div>
        </form>
      )}
      {lines.length > 0 ? (
        <ul role="status" className="m-0 flex list-none flex-col gap-1 p-0 text-text2">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : null}
      {state?.error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {errorText(state, tz)}
        </p>
      ) : null}
    </div>
  );
}
