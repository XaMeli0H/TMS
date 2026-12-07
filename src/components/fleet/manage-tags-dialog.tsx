"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { TagColorField } from "@/components/fleet/tag-color-field";
import { TAG_FORM_INITIAL, TAG_FORM_REFUSAL, runTagAction, type TagFormState } from "@/components/fleet/tag-form";
import { type TagView } from "@/components/fleet/tag-chips";
import { useRoomId } from "@/components/shell/room-scope";
import { Button, buttonClass } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { archiveTruckTag, updateTruckTag } from "@/lib/actions/fleet-tags";
import { TAG_NAME_MAX } from "@/lib/fleet/tags";

function TagRow({ tag }: { tag: TagView }) {
  const router = useRouter();
  const roomId = useRoomId();
  const [updated, update] = useFormAction<TagFormState, FormData>(
    (prev, form) => runTagAction(prev, () => updateTruckTag(roomId, tag.id, String(form.get("name") ?? ""), String(form.get("color") ?? ""))),
    TAG_FORM_INITIAL,
    TAG_FORM_REFUSAL,
  );
  const [archived, archive] = useFormAction<TagFormState, FormData>((prev) => runTagAction(prev, () => archiveTruckTag(roomId, tag.id)), TAG_FORM_INITIAL, TAG_FORM_REFUSAL);
  useEffect(() => {
    if (updated.ok || archived.ok) router.refresh();
  }, [updated, archived, router]);
  const error = updated.error ?? archived.error;
  return (
    <div role="group" aria-label={tag.name} className="flex flex-col gap-1.5 border-b border-line2 pb-3">
      <div className="flex flex-wrap items-center gap-2">
        <form action={update} className="flex flex-1 flex-wrap items-center gap-2">
          <Input name="name" aria-label={`Name of ${tag.name}`} defaultValue={tag.name} maxLength={TAG_NAME_MAX} autoComplete="off" className="min-w-32 flex-1" />
          <TagColorField defaultValue={tag.color} />
          <SubmitButton size="sm" variant="secondary">
            Save
          </SubmitButton>
        </form>
        <form action={archive}>
          <SubmitButton size="sm" variant="ghost">
            Archive
          </SubmitButton>
        </form>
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
      {open ? (
        <div className="fixed inset-0 z-40 flex items-start justify-center bg-bg/60 p-4 pt-[10vh]" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Manage tags" className="flex max-h-[80vh] w-full max-w-xl flex-col gap-3 overflow-y-auto rounded-md border border-line bg-raised p-4 shadow-lg">
            <h2 className="m-0 text-base font-semibold">Manage tags</h2>
            {tags.length === 0 ? <p className="m-0 text-muted">No tags yet</p> : tags.map((t) => <TagRow key={t.id} tag={t} />)}
            <div className="flex justify-end">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
