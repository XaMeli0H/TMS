"use client";

import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { RoomIdField, useRoomId } from "@/components/shell/room-scope";
import { Button, buttonClass } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { DIALOG_FOOTER_PHONE } from "@/components/ui/dialog";
import { errorCode } from "@/lib/actions/action-error";
import { platformShowLink } from "@/lib/actions/platform-links";
import { inviteMember, regenerateInviteLink, setMemberActive, updateMember, type InviteResult, type UpdateMemberResult } from "@/lib/actions/team";
import { errorMessage } from "@/lib/errors/messages";
import { numberedRefusal } from "@/lib/forms/refusal";
import type { ModuleAccess, ModuleKey } from "@/lib/rights/modules";
import { presetAccess, ROLE_PRESETS, type RolePreset } from "@/lib/team/role-presets";
import type { LevelChoice } from "@/lib/team/rules";
import { LINK_EMAIL_NOTE, LINK_NOTE, LinkOutcome } from "./invite-link";
import { RightsMatrix, type MatrixRow } from "./rights-matrix";

type Allowed = Record<ModuleKey, Record<LevelChoice, boolean>>;

/**
 * A form action's result, numbered. React resets the form after every action,
 * which unchecks the matrix's radios in the DOM while their state stays; keying
 * the matrix by `round` re-renders it from state after each submit.
 */
type Round<R> = (R & { round: number }) | undefined;

/** A thrown ActionError (the guard: signed out, no longer an admin) becomes a message in the form instead of an error page. */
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

const submitInvite = caught<InviteResult>(inviteMember);
const submitUpdate = caught<UpdateMemberResult>(updateMember);

function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
      {message}
    </p>
  );
}

/** Why the Owner box is or is not changeable, under the box. */
export const OWNER_HINT = {
  edit: "Owners have full access and can change other owners.",
  fixed: "Only an owner can change who is an owner.",
  self: "You can't remove your own owner flag.",
} as const;

/** Shown instead of the rights rows for an owner (p3): an owner's module rights do not apply. */
export const OWNER_ACCESS_NOTE = "Owners have full access to every module.";
/** Under one's own rights rows, which are locked (p3). */
export const SELF_RIGHTS_NOTE = errorMessage("self_rights");

/**
 * Invite dialog body: email, name, title, the Owner box (only when
 * `ownerAllowed`: an owner or a platform admin; the server decides again),
 * rights. On success the form gives way to what became of the one-time link
 * (LinkOutcome: emailed, sending failed with "Send again", or the link itself
 * when email is not set up) and, for a platform admin only, a note about an
 * existing account. A room admin sees the same lines for every address, new
 * or not (migration 0026): "<Name> was invited." and the link's outcome. Inputs are
 * controlled, so they survive React's form reset after an error. `emailReady`:
 * the server can email the link (only the note before sending depends on it;
 * after sending, the action's result says what happened).
 */
export function InviteForm({
  rows,
  allowed,
  closeHref,
  platform,
  ownerAllowed,
  emailReady = false,
}: {
  rows: MatrixRow[];
  allowed: Allowed;
  closeHref: string;
  platform: boolean;
  ownerAllowed: boolean;
  emailReady?: boolean;
}) {
  const roomId = useRoomId();
  const [state, action] = useFormAction(submitInvite, undefined, numberedRefusal(errorMessage));
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [title, setTitle] = useState("");
  const [access, setAccess] = useState<ModuleAccess>({});
  const [isOwner, setIsOwner] = useState(false);
  const [addExisting, setAddExisting] = useState(false);
  // A preset fills the rows (within what this person may give) and the title, unless one was typed or came from another preset.
  const fillFrom = (preset: RolePreset) => {
    setAccess(presetAccess(preset, rows, allowed));
    if (title.trim() === "" || ROLE_PRESETS.some((p) => p.label === title)) setTitle(preset.label);
  };

  if (state && !state.error && (state.memberId || state.inviteLink || state.notice)) {
    const memberId = state.memberId;
    return (
      <div className="flex flex-col gap-3">
        <p className="m-0 text-text">
          <span className="font-semibold">{fullName}</span> was invited.
        </p>
        {state.notice ? <p className="m-0 text-text2">{state.notice}</p> : null}
        <LinkOutcome
          key={state.round}
          result={state}
          resend={memberId ? () => regenerateInviteLink(roomId, memberId) : undefined}
          showLink={platform && memberId ? () => platformShowLink(roomId, memberId) : undefined}
        />
        <div className={`flex justify-end ${DIALOG_FOOTER_PHONE}`}>
          <Link href={closeHref} className={buttonClass("secondary")}>
            Done
          </Link>
        </div>
      </div>
    );
  }

  const fieldError = (f: InviteResult["field"]) => (state?.field === f ? state?.error : undefined);
  return (
    <form action={action} className="flex flex-col gap-3" noValidate>
      <RoomIdField />
      <p className="m-0 text-secondary text-muted">{emailReady ? LINK_EMAIL_NOTE : LINK_NOTE}</p>
      <FormError message={state?.error && !state.field ? state.error : undefined} />
      <Field label="Email" name="email" error={fieldError("email")}>
        <Input name="email" type="email" autoComplete="off" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="Full name" name="full_name" error={fieldError("fullName")}>
        <Input name="full_name" autoComplete="off" required maxLength={120} value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </Field>
      <Field label="Title" name="title" hint="Optional, for example Dispatcher." error={fieldError("title")}>
        <Input name="title" autoComplete="off" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <input type="hidden" name="module_access" value={JSON.stringify(access)} />
      {ownerAllowed ? (
        <div className="flex flex-col gap-1">
          <input type="hidden" name="is_owner" value={String(isOwner)} />
          <Checkbox key={state?.round ?? 0} label="Owner" checked={isOwner} onChange={(e) => setIsOwner(e.target.checked)} />
          <p className="m-0 text-secondary text-muted">{OWNER_HINT.edit}</p>
        </div>
      ) : null}
      {isOwner ? null : (
        <div role="group" aria-label="Start from a role" className="flex flex-wrap items-center gap-1.5">
          <span className="text-secondary text-muted max-md:basis-full">Start from</span>
          {/* Phone: the presets are chips (round, 44px tall). */}
          {ROLE_PRESETS.map((p) => (
            <Button key={p.key} type="button" variant="secondary" size="sm" onClick={() => fillFrom(p)} className="max-md:rounded-pill">
              {p.label}
            </Button>
          ))}
        </div>
      )}
      {isOwner ? <p className="m-0 text-text2">{OWNER_ACCESS_NOTE}</p> : <RightsMatrix key={state?.round ?? 0} rows={rows} value={access} onChange={setAccess} allowed={allowed} />}
      {platform ? (
        <div className="flex flex-col gap-1">
          <Checkbox key={state?.round ?? 0} name="add_existing" label="Add existing account and reset its password" checked={addExisting} onChange={(e) => setAddExisting(e.target.checked)} />
          <p className="m-0 text-secondary text-muted">Platform administrators only, to take an account over: its password, sessions and links are reset, and it stays locked until a new password is set with this link. Without this box, a person who already has an account is sent an invitation to join and keeps their password.</p>
        </div>
      ) : null}
      <div className={`flex justify-end gap-2 ${DIALOG_FOOTER_PHONE}`}>
        <Link href={closeHref} className={buttonClass("secondary")}>
          Cancel
        </Link>
        <SubmitButton>Invite</SubmitButton>
      </div>
    </form>
  );
}

/**
 * Edit dialog body for one member: title, owner flag, rights. `ownerChoice`:
 * "edit" when the actor may change the flag, "fixed" when it is shown but
 * locked, "self" for an owner's own row (locked: nobody gives up their own
 * ownership). `locked` disables the whole form with a reason (an owner's row
 * seen by a non-owner). `self`: the viewer's own row, whose rights are locked
 * with a reason. An owner's rights rows give way to one line. On success it
 * returns to the member's panel.
 */
export function MemberForm({
  member,
  rows,
  allowed,
  ownerChoice,
  self,
  locked,
  closeHref,
}: {
  /** `updatedAt`: the row's version when the dialog opened; posted, so a concurrent change is not overwritten. */
  member: { id: string; title: string | null; isOwner: boolean; moduleAccess: ModuleAccess; updatedAt: string };
  rows: MatrixRow[];
  allowed: Allowed;
  ownerChoice: "edit" | "fixed" | "self";
  self: boolean;
  locked: string | null;
  closeHref: string;
}) {
  const router = useRouter();
  const [state, action] = useFormAction(submitUpdate, undefined, numberedRefusal(errorMessage));
  const [title, setTitle] = useState(member.title ?? "");
  const [isOwner, setIsOwner] = useState(member.isOwner);
  const [access, setAccess] = useState<ModuleAccess>(member.moduleAccess);

  useEffect(() => {
    if (state?.saved) router.replace(closeHref, { scroll: false });
  }, [state, router, closeHref]);

  return (
    <form action={action} className="flex flex-col gap-3">
      {locked ? <p className="m-0 rounded-control bg-hover px-2.5 py-2 text-text2">{locked}</p> : null}
      <FormError message={state?.error && state.field !== "title" ? state.error : undefined} />
      <RoomIdField />
      <input type="hidden" name="member_id" value={member.id} />
      <input type="hidden" name="updated_at" value={member.updatedAt} />
      <input type="hidden" name="is_owner" value={String(isOwner)} />
      <input type="hidden" name="module_access" value={JSON.stringify(access)} />
      <Field label="Title" name="title" error={state?.field === "title" ? state.error : undefined}>
        <Input name="title" autoComplete="off" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} disabled={!!locked} />
      </Field>
      <div className="flex flex-col gap-1">
        <Checkbox key={state?.round ?? 0} label="Owner" checked={isOwner} onChange={(e) => setIsOwner(e.target.checked)} disabled={!!locked || ownerChoice !== "edit"} />
        <p className="m-0 text-secondary text-muted">{OWNER_HINT[ownerChoice]}</p>
      </div>
      {isOwner ? (
        <p className="m-0 text-text2">{OWNER_ACCESS_NOTE}</p>
      ) : (
        <>
          {self ? <p className="m-0 text-secondary text-muted">{SELF_RIGHTS_NOTE}</p> : null}
          {access.admin === "edit" ? <p className="m-0 text-secondary text-muted">Admins with Edit have full access whatever the rows below say.</p> : null}
          <RightsMatrix key={state?.round ?? 0} rows={rows} value={access} onChange={setAccess} allowed={allowed} disabled={!!locked || self} />
        </>
      )}
      <div className={`flex justify-end gap-2 ${DIALOG_FOOTER_PHONE}`}>
        <Link href={closeHref} className={buttonClass("secondary")}>
          Cancel
        </Link>
        {locked ? null : <SubmitButton>Save</SubmitButton>}
      </div>
    </form>
  );
}

/** Deactivate (with a confirmation step) or activate a member. Errors from the rules show under the button. */
export function ActiveToggle({ memberId, active, name }: { memberId: string; active: boolean; name: string }) {
  const roomId = useRoomId();
  const [pending, start] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = () => {
    setError(null);
    start(async () => {
      try {
        await setMemberActive(roomId, memberId, !active);
        setConfirming(false);
      } catch (e) {
        unstable_rethrow(e);
        setError(errorMessage(errorCode(e)));
      }
    });
  };

  return (
    <div className="flex flex-col gap-1.5">
      {active && confirming ? (
        <>
          <p className="m-0 text-text2">{name} loses access at once.</p>
          <div className="flex gap-2 [&>*]:flex-1">
            <Button onClick={() => setConfirming(false)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="danger" onClick={run} disabled={pending} aria-busy={pending || undefined}>
              {pending ? <Spinner label="Working" /> : null}
              Deactivate
            </Button>
          </div>
        </>
      ) : (
        <Button variant={active ? "danger" : "secondary"} onClick={active ? () => setConfirming(true) : run} disabled={pending} aria-busy={pending || undefined}>
          {pending ? <Spinner label="Working" /> : null}
          {active ? "Deactivate" : "Activate"}
        </Button>
      )}
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
