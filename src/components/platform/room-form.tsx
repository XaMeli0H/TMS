"use client";

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { LinkOutcome } from "@/components/team/invite-link";
import { Button, buttonClass } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useFocusFirstError } from "@/components/ui/focus-first-error";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { DIALOG_FOOTER_PHONE } from "@/components/ui/dialog";
import { errorCode } from "@/lib/actions/action-error";
import { platformResendLink, platformShowLink } from "@/lib/actions/platform-links";
import { createRoom, enterRoom, setRoomArchived, updateRoom, type CreateRoomResult, type UpdateRoomResult } from "@/lib/actions/platform-rooms";
import { errorMessage } from "@/lib/errors/messages";
import { numberedRefusal } from "@/lib/forms/refusal";
import { US_TIMEZONES } from "@/lib/format/datetime";
import { DEFAULT_ENABLED_MODULES, type ModuleKey } from "@/lib/rights/modules";
import { RoomModules } from "./room-modules";

/** A form action's result, numbered: React resets the form after every action, and keyed controls re-render from state. */
type Round<R> = (R & { round: number }) | undefined;

/** A thrown ActionError (signed out, no longer a platform admin) becomes a message in the form instead of an error page. */
function caught<R extends { error?: string }>(action: (prev: unknown, form: FormData) => Promise<R>) {
  return async (prev: Round<R>, form: FormData): Promise<Round<R>> => {
    const round = (prev?.round ?? 0) + 1;
    try {
      // The previous state stays in the browser: it may hold a link, and the server needs none of it.
      return { ...(await action(undefined, form)), round };
    } catch (e) {
      unstable_rethrow(e);
      return { error: errorMessage(errorCode(e)), round } as Round<R>;
    }
  };
}

const submitCreate = caught<CreateRoomResult>(createRoom);
const submitUpdate = caught<UpdateRoomResult>(updateRoom);

function Alert({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
      {message}
    </p>
  );
}

function TimezoneSelect({ value, onChange, round }: { value: string; onChange: (v: string) => void; round: number }) {
  return (
    <Select key={round} name="timezone" value={value} onChange={(e) => onChange(e.target.value)}>
      {US_TIMEZONES.map((z) => (
        <option key={z.value} value={z.value}>
          {z.label} ({z.value})
        </option>
      ))}
    </Select>
  );
}

/** "Send again" or "Show link" for the new room's owner, bound to the room and the owner's membership. */
function ownerAction<T>(state: CreateRoomResult, act: (roomId: string, memberId: string) => Promise<T>): (() => Promise<T>) | undefined {
  const { roomId, ownerMemberId } = state;
  return roomId && ownerMemberId ? () => act(roomId, ownerMemberId) : undefined;
}

/**
 * New room: name, time zone, modules, and optionally its owner. The room is
 * created even when the owner cannot be invited; the result says so. On
 * success the form gives way to what became of the owner's one-time link
 * (emailed; sending failed, with "Send again" and "Show link"; or, when email
 * is not set up, the link itself, shown once).
 */
export function CreateRoomForm({ closeHref, roomsPath }: { closeHref: string; roomsPath: string }) {
  const [state, action] = useFormAction(submitCreate, undefined, numberedRefusal(errorMessage));
  const [name, setName] = useState("");
  const [timezone, setTimezone] = useState("America/Chicago");
  const [modules, setModules] = useState<ModuleKey[]>([...DEFAULT_ENABLED_MODULES]);
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [addExisting, setAddExisting] = useState(false);
  const round = state?.round ?? 0;
  // A refused save focuses the first bad field, else the alert, as the master-data dialog does (m3).
  const formRef = useRef<HTMLFormElement>(null);
  useFocusFirstError(formRef, state, (s) => !!s?.error && !s.roomId);

  if (state?.roomId) {
    return (
      <div className="flex flex-col gap-3">
        <p className="m-0 text-text">
          <span className="font-semibold">{state.roomName}</span> was created.
        </p>
        {state.inviteLink || state.ownerMemberId ? (
          <>
            <p className="m-0 text-text2">
              {state.inviteLink ? "Send this link to " : "The owner is "}
              <span className="font-semibold">{ownerName}</span>
              {state.inviteLink ? ", the owner." : "."}
            </p>
            {state.notice ? <p className="m-0 text-text2">{state.notice}</p> : null}
            <LinkOutcome key={state.round} result={state} resend={ownerAction(state, platformResendLink)} showLink={ownerAction(state, platformShowLink)} />
          </>
        ) : null}
        {state.ownerError ? <Alert message={`The owner could not be invited: ${state.ownerError} Enter the room and invite them from its team page.`} /> : null}
        {!state.inviteLink && !state.ownerMemberId && !state.ownerError ? <p className="m-0 text-text2">The room has no owner yet. Enter it and invite one from Team with Owner ticked.</p> : null}
        {state.auditError ? <Alert message={state.auditError} /> : null}
        <div className={`flex justify-end gap-2 ${DIALOG_FOOTER_PHONE}`}>
          <Link href={`${roomsPath}?id=${encodeURIComponent(state.roomId)}`} className={buttonClass("secondary")}>
            Open room card
          </Link>
          <Link href={closeHref} className={buttonClass("primary")}>
            Done
          </Link>
        </div>
      </div>
    );
  }

  const fieldError = (f: CreateRoomResult["field"]) => (state?.field === f ? state?.error : undefined);
  return (
    <form ref={formRef} action={action} className="flex flex-col gap-3" noValidate>
      <Alert message={state?.error && !state.field ? state.error : undefined} />
      <Field label="Room name" name="name" hint="The company's name, as its people know it." error={fieldError("name")}>
        <Input name="name" autoComplete="off" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
      <Field label="Time zone" name="timezone" error={fieldError("timezone")}>
        <TimezoneSelect value={timezone} onChange={setTimezone} round={round} />
      </Field>
      <RoomModules key={round} value={modules} onChange={setModules} />
      <div className="flex flex-col gap-3 border-t border-line pt-3">
        <p className="m-0 text-secondary text-muted">Owner, optional. You get a one-time link for them; without an owner, invite one later from the room&apos;s team page.</p>
        <Field label="Owner email" name="owner_email" error={fieldError("ownerEmail")}>
          <Input name="owner_email" type="email" autoComplete="off" maxLength={254} value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} />
        </Field>
        <Field label="Owner name" name="owner_name" error={fieldError("ownerName")}>
          <Input name="owner_name" autoComplete="off" maxLength={120} value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
        </Field>
        <div className="flex flex-col gap-1">
          <Checkbox key={round} name="add_existing" label="Add existing account and reset its password" checked={addExisting} onChange={(e) => setAddExisting(e.target.checked)} />
          <p className="m-0 text-secondary text-muted">Only to take an account over: its password and sessions are reset, and it stays locked until a new password is set with the link. Without this box, a person who already has an account is sent an invitation to join and keeps their password.</p>
        </div>
      </div>
      <div className={`flex justify-end gap-2 ${DIALOG_FOOTER_PHONE}`}>
        <Link href={closeHref} className={buttonClass("secondary")}>
          Cancel
        </Link>
        <SubmitButton>Create room</SubmitButton>
      </div>
    </form>
  );
}

/**
 * Edit a room in its panel: name, time zone, modules. Posts the room's
 * updated_at as rendered; a room changed elsewhere since is not overwritten.
 */
export function EditRoomForm({ room }: { room: { id: string; name: string; timezone: string; enabledModules: ModuleKey[]; updatedAt: string } }) {
  const [state, action] = useFormAction(submitUpdate, undefined, numberedRefusal(errorMessage));
  const [name, setName] = useState(room.name);
  const [timezone, setTimezone] = useState(room.timezone);
  const [modules, setModules] = useState<ModuleKey[]>(room.enabledModules);
  const round = state?.round ?? 0;

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="room_id" value={room.id} />
      <input type="hidden" name="updated_at" value={room.updatedAt} />
      <Alert message={state?.error && !state.field ? state.error : undefined} />
      <Field label="Room name" name="name" error={state?.field === "name" ? state.error : undefined}>
        <Input name="name" autoComplete="off" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Time zone" name="timezone" error={state?.field === "timezone" ? state.error : undefined}>
        <TimezoneSelect value={timezone} onChange={setTimezone} round={round} />
      </Field>
      <RoomModules key={round} value={modules} onChange={setModules} />
      <div className="flex items-center gap-3">
        <SubmitButton>Save</SubmitButton>
        {state?.saved ? (
          <span role="status" className="text-secondary text-ok">
            Saved
          </span>
        ) : null}
      </div>
      <Alert message={state?.auditError} />
    </form>
  );
}

/** "Enter room": the room becomes the active one and its home page opens. */
export function EnterRoomButton({ roomId }: { roomId: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const enter = () => {
    setError(null);
    start(async () => {
      try {
        await enterRoom(roomId);
      } catch (e) {
        unstable_rethrow(e);
        setError(errorMessage(errorCode(e)));
      }
    });
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Button variant="primary" onClick={enter} disabled={pending} aria-busy={pending || undefined}>
        {pending ? <Spinner label="Entering room" /> : null}
        Enter room
      </Button>
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Archive (with a confirmation step) or restore a room. */
export function ArchiveRoomButton({ roomId, archived, name }: { roomId: string; archived: boolean; name: string }) {
  const [pending, start] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const run = () => {
    setError(null);
    setWarning(null);
    start(async () => {
      try {
        const res = await setRoomArchived(roomId, !archived);
        if (res.auditError) setWarning(res.auditError);
        setConfirming(false);
      } catch (e) {
        unstable_rethrow(e);
        setError(errorMessage(errorCode(e)));
      }
    });
  };
  return (
    <div className="flex flex-col gap-1.5">
      {!archived && confirming ? (
        <>
          <p className="m-0 text-text2">Everyone in {name} loses access at once. Nothing is deleted, and restoring the room brings it back.</p>
          <div className="flex gap-2 [&>*]:flex-1">
            <Button onClick={() => setConfirming(false)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="danger" onClick={run} disabled={pending} aria-busy={pending || undefined}>
              {pending ? <Spinner label="Working" /> : null}
              Archive
            </Button>
          </div>
        </>
      ) : (
        <Button variant={archived ? "secondary" : "danger"} onClick={archived ? run : () => setConfirming(true)} disabled={pending} aria-busy={pending || undefined}>
          {pending ? <Spinner label="Working" /> : null}
          {archived ? "Restore" : "Archive"}
        </Button>
      )}
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
      <Alert message={warning ?? undefined} />
    </div>
  );
}
