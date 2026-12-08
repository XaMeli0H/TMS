"use client";

import Link from "next/link";
import { useRef } from "react";
import { RoomIdField } from "@/components/shell/room-scope";
import { buttonClass } from "@/components/ui/button";
import { useFocusFallbackOnUnmount } from "@/components/ui/focus-return";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { unhookTrailer } from "@/lib/actions/trailer-hooks";
import { periodLabel } from "@/lib/equipment/assignments";
import { errorMessage } from "@/lib/errors/messages";
import { formatDate } from "@/lib/format/datetime";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { HookRow } from "@/lib/fleet/hooks";
import type { FormState } from "@/lib/masterdata/form";

const EMPTY: FormState = {};
const HISTORY = 10;

/** Ends the open hook; the server redirects to `returnTo`. `what` completes the accessible name ("Unhook trailer T-1"); SubmitButton takes no aria-label. */
export function UnhookButton({ hookId, returnTo, what }: { hookId: string; returnTo: string; what?: string }) {
  const [state, action] = useFormAction(unhookTrailer, EMPTY, FORM_STATE_REFUSAL);
  const ref = useRef<HTMLFormElement>(null);
  // The section re-renders without this button after the redirect: focus goes to the section's heading.
  useFocusFallbackOnUnmount(ref);
  return (
    <form ref={ref} action={action} className="inline-flex flex-col items-end gap-1">
      <RoomIdField />
      <input type="hidden" name="hook_id" value={hookId} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <SubmitButton size="sm" variant="secondary" pendingLabel="Unhooking">
        Unhook
        {what ? (
          <>
            {" "}
            <span className="sr-only">{what}</span>
          </>
        ) : null}
      </SubmitButton>
      {state.error ? (
        <span role="alert" className="text-secondary font-semibold text-bad">
          {errorMessage(state.error)}
        </span>
      ) : null}
    </form>
  );
}

/** The other unit of a hook, as a link: the trailer on a truck card, the truck on a trailer card. */
function OtherUnit({ side, row, canOpen }: { side: "truck" | "trailer"; row: HookRow; canOpen: boolean }) {
  const dash = "—";
  const text = side === "truck" ? `Trailer ${row.trailer_unit ?? dash}` : `Truck ${row.truck_unit ?? dash}`;
  if (!canOpen) return <>{text}</>;
  return <Link href={side === "truck" ? `/trailers?id=${row.trailer_id}` : `/trucks?id=${row.truck_id}`}>{text}</Link>;
}

/**
 * The body of a card's hook block (the card puts its own block title above):
 * the current hook with Hook or Change and Unhook (only with `canEdit`), and
 * the last hooks.
 */
export function HookSection({
  side,
  current,
  history,
  canEdit,
  canOpenTrucks,
  canOpenTrailers,
  hookHref,
  returnTo,
  tz,
}: {
  side: "truck" | "trailer";
  current: HookRow | null;
  history: HookRow[];
  canEdit: boolean;
  /** Without access to the module the other unit is plain text, not a link. */
  canOpenTrucks: boolean;
  canOpenTrailers: boolean;
  hookHref: string;
  returnTo: string;
  tz: string;
}) {
  const canOpen = side === "truck" ? canOpenTrailers : canOpenTrucks;
  const past = history.filter((h) => h.id !== current?.id).slice(0, HISTORY);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          {current ? (
            <>
              <span className="font-semibold">
                <OtherUnit side={side} row={current} canOpen={canOpen} />
              </span>
              <span className="ml-1.5 whitespace-nowrap text-secondary text-muted">since {formatDate(current.started_at, tz)}</span>
              {current.note ? <p className="m-0 text-secondary text-text2">{current.note}</p> : null}
            </>
          ) : (
            <span className="text-muted">{side === "truck" ? "No trailer hooked" : "Not hooked to a truck"}</span>
          )}
        </div>
        {canEdit ? (
          <span className="flex flex-none items-center gap-1.5">
            <Link href={hookHref} scroll={false} className={buttonClass("secondary", "sm")} aria-label={current ? (side === "truck" ? "Change trailer" : "Change truck") : undefined}>
              {current ? "Change" : side === "truck" ? "Hook trailer" : "Hook to truck"}
            </Link>
            {current ? <UnhookButton hookId={current.id} returnTo={returnTo} what={(side === "truck" ? `trailer ${current.trailer_unit ?? ""}` : `from truck ${current.truck_unit ?? ""}`).trim()} /> : null}
          </span>
        ) : null}
      </div>
      {past.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-secondary">
          {past.map((h) => (
            <li key={h.id} className="flex flex-wrap items-baseline gap-x-2">
              <OtherUnit side={side} row={h} canOpen={canOpen} />
              <span className="text-muted">{periodLabel(h, tz)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
