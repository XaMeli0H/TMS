"use client";

import { useState } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { useFormAction } from "@/components/ui/use-form-action";
import { addLoadComment, editLoadComment, removeLoadComment } from "@/lib/actions/load-comments";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import { COMMENT_MAX_LENGTH } from "@/lib/loads/comments";
import type { FormState } from "@/lib/masterdata/form";
import { fieldError, FormAlert } from "./form-state";

const EMPTY: FormState = {};
const FIELDS = ["body"] as const;

/** One comment as the card shows it; `body` is null when it was removed. */
export type CommentView = { id: string; body: string | null; author: string; at: string; edited: boolean; updatedAt: string; canEdit: boolean; canRemove: boolean };

/** The load card's "Comments", newest at the bottom, with the box to write one under them. */
export function LoadComments({ loadId, comments, write }: { loadId: string; comments: CommentView[]; write: boolean }) {
  const [add, addAction] = useFormAction(addLoadComment, EMPTY, FORM_STATE_REFUSAL);
  return (
    <DetailSection title="Comments">
      {comments.length === 0 ? (
        <p className="m-0 text-muted">No comments yet</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {comments.map((c) => (
            // A new version of the comment starts closed: its saved form goes away.
            <CommentItem key={`${c.id}:${c.updatedAt}`} comment={c} write={write} />
          ))}
        </ul>
      )}
      {write ? (
        <form action={addAction} noValidate className="flex flex-col gap-2 pt-2" aria-label="Add comment">
          <FormAlert state={add} fields={FIELDS} />
          <input type="hidden" name="load_id" value={loadId} />
          <RoomIdField />
          {/* A new row in the list, or a new answer, remounts the box: empty after a save, the typed text after a refusal. */}
          <div key={`${comments.length}:${JSON.stringify(add.values ?? null)}`}>
            <Field label="Comment" name="load-comment" error={fieldError(add, "body")}>
              <Textarea id="load-comment" name="body" rows={2} maxLength={COMMENT_MAX_LENGTH} defaultValue={add.values?.body} />
            </Field>
          </div>
          <div>
            <SubmitButton size="sm">Add comment</SubmitButton>
          </div>
        </form>
      ) : null}
    </DetailSection>
  );
}

function CommentItem({ comment: c, write }: { comment: CommentView; write: boolean }) {
  const [open, setOpen] = useState<"edit" | "remove" | null>(null);
  const [edit, editAction] = useFormAction(editLoadComment, EMPTY, FORM_STATE_REFUSAL);
  const [removed, removeAction] = useFormAction(removeLoadComment, EMPTY, FORM_STATE_REFUSAL);
  const field = `load-comment-${c.id}`;
  return (
    <li className="min-w-0 border-t border-line pt-2.5 first:border-t-0 first:pt-0">
      <p className="m-0 text-muted">{[c.author, c.at, ...(c.edited && c.body !== null ? ["edited"] : [])].join(" · ")}</p>
      {c.body === null ? <p className="m-0 text-muted">Comment removed</p> : open === "edit" ? null : <p className="m-0 whitespace-pre-wrap break-words">{c.body}</p>}
      <FormAlert state={removed} fields={[]} />
      <FormAlert state={edit} fields={open === "edit" ? FIELDS : []} />
      {write && open === "edit" ? (
        <form action={editAction} noValidate className="flex flex-col gap-2 pt-1.5" aria-label="Edit comment">
          <input type="hidden" name="id" value={c.id} />
          <input type="hidden" name="updated_at" value={c.updatedAt} />
          <RoomIdField />
          <div key={JSON.stringify(edit.values ?? null)}>
            <Field label="Comment text" name={field} error={fieldError(edit, "body")}>
              <Textarea id={field} name="body" rows={2} maxLength={COMMENT_MAX_LENGTH} defaultValue={edit.values?.body ?? c.body ?? ""} />
            </Field>
          </div>
          <div className="flex gap-1.5">
            <SubmitButton size="sm">Save</SubmitButton>
            <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
      {write && open === "remove" ? (
        <form action={removeAction} className="flex gap-1.5 pt-1.5" aria-label="Remove comment">
          <input type="hidden" name="id" value={c.id} />
          <RoomIdField />
          <SubmitButton size="sm">Confirm remove</SubmitButton>
          <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
            Cancel
          </Button>
        </form>
      ) : null}
      {write && open === null && (c.canEdit || c.canRemove) ? (
        <div className="flex gap-1.5 pt-1">
          {c.canEdit ? (
            <Button size="sm" variant="ghost" aria-label="Edit comment" onClick={() => setOpen("edit")}>
              Edit
            </Button>
          ) : null}
          {c.canRemove ? (
            <Button size="sm" variant="ghost" aria-label="Remove comment" onClick={() => setOpen("remove")}>
              Remove
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
