"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { TagColorField } from "@/components/fleet/tag-color-field";
import { TAG_FORM_INITIAL, TAG_FORM_REFUSAL, runTagAction, type TagFormState } from "@/components/fleet/tag-form";
import { type TagView } from "@/components/fleet/tag-chips";
import { useRoomId } from "@/components/shell/room-scope";
import { buttonClass } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { archiveTruckTag, updateTruckTag } from "@/lib/actions/fleet-tags";
import { isTagColor, TAG_NAME_MAX } from "@/lib/fleet/tags";

function TagRow({ tag }: { tag: TagView }) {
  const router = useRouter();
  const roomId = useRoomId();
  const [updated, update] = useFormAction<TagFormState, FormData>(
    (prev, form) => runTagAction(prev, () => updateTruckTag(roomId, tag.id, String(form.get("name") ?? ""), String(form.get("color") ?? ""))),
    TAG_FORM_INITIAL,
    TAG_FORM_REFUSAL,
  );
  const [archived, archive] = useFormAction<TagFormState, FormData>((prev) => runTagAction(prev, () => archiveTruckTag(roomId, tag.id)), TAG_FORM_INITIAL, TAG_FORM_REFUSAL);
  // A refused rename keeps its colour (React resets the form after the action).
  const updatedColor = updated.values?.color;
  const row = useRef<HTMLDivElement>(null);
  const confirmForm = useRef<HTMLFormElement>(null);
  const ghostArchive = useRef<HTMLButtonElement>(null);
  const questionId = useId();
  const [confirming, setConfirming] = useState(false);
  // Which action answered last: its error is the one shown.
  const [last, setLast] = useState<"update" | "archive">("update");
  // Cancel and Escape put focus back on the row's own Archive button once it is shown again.
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (updated.ok) router.refresh();
  }, [updated, router]);
  useEffect(() => {
    if (!archived.ok) return;
    // The row goes away with the refresh: focus moves to the dialog's heading first, not to the page.
    const heading = row.current?.closest("dialog")?.querySelector<HTMLElement>("h2");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
    router.refresh();
  }, [archived, router]);
  useEffect(() => {
    if (confirming) confirmForm.current?.querySelector<HTMLElement>('button[type="submit"]')?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      ghostArchive.current?.focus();
    }
  }, [confirming]);
  const cancelConfirm = () => {
    restoreFocus.current = true;
    setConfirming(false);
  };
  const error = last === "archive" ? archived.error : updated.error;
  return (
    <div
      ref={row}
      role="group"
      aria-label={tag.name}
      className="flex flex-col gap-1.5 border-b border-line2 pb-3"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !confirming) return;
        // Only the question closes; the dialog stays until the next Escape.
        e.preventDefault();
        e.stopPropagation();
        cancelConfirm();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {confirming ? (
          <form
            ref={confirmForm}
            action={(f) => {
              setLast("archive");
              archive(f);
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <span id={questionId} className="text-secondary">{`Archive ${tag.name}? It comes off every truck and cannot be restored.`}</span>
            <SubmitButton size="sm" variant="danger" describedBy={questionId}>
              Archive
            </SubmitButton>
            <button type="button" className={buttonClass("ghost", "sm")} onClick={cancelConfirm}>
              Cancel
            </button>
          </form>
        ) : null}
        {/* Stays mounted while the question is up, so a typed name survives Cancel. */}
        <form
          hidden={confirming}
          action={(f) => {
            setLast("update");
            update(f);
          }}
          className={confirming ? "hidden" : "flex flex-1 flex-wrap items-center gap-2"}
        >
          <Input name="name" aria-label={`Name of ${tag.name}`} defaultValue={updated.values?.name ?? tag.name} maxLength={TAG_NAME_MAX} autoComplete="off" className="min-w-32 flex-1" />
          <TagColorField defaultValue={isTagColor(updatedColor) ? updatedColor : tag.color} />
          <SubmitButton size="sm" variant="secondary">
            Save
          </SubmitButton>
        </form>
        <button ref={ghostArchive} type="button" hidden={confirming} className={confirming ? "hidden" : buttonClass("ghost", "sm")} onClick={() => setConfirming(true)}>
          Archive
        </button>
      </div>
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** "Manage tags" in edit mode: rename, recolour or archive the room's tags. */
export function ManageTagsDialog({ tags }: { tags: TagView[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={buttonClass("secondary")} onClick={() => setOpen(true)}>
        Manage tags
      </button>
      <Dialog open={open} title="Manage tags" width="lg" onClose={() => setOpen(false)}>
        <div className="flex flex-col gap-3">{tags.length === 0 ? <p className="m-0 text-muted">No tags yet</p> : tags.map((t) => <TagRow key={t.id} tag={t} />)}</div>
      </Dialog>
    </>
  );
}
