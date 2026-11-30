"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { fieldError, FormAlert } from "@/components/loads/form-state";
import { putFile } from "@/components/loads/upload-put";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { PhoneFilePicker } from "@/components/ui/phone-file-picker";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import type { StartUploadState } from "@/lib/actions/documents";
import { ACCEPT_ATTRIBUTE } from "@/lib/documents/file-check";
import { ROOM_FILE_KIND_LABELS } from "@/lib/documents/room-file-kinds";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";
import type { RoomFileKind } from "@/types/database";

const EMPTY: FormState = {};

/** What every file form posts: the page to come back to and the room it was opened in. */
function Common({ returnTo }: { returnTo: string }) {
  return (
    <>
      <input type="hidden" name="returnTo" value={returnTo} />
      <RoomIdField />
    </>
  );
}

/**
 * Upload of a truck's, trailer's, accident's or the company's file: a kind of
 * the owner's list and a file. Like the load card's upload: the server signs a
 * URL for the name and size, the browser PUTs the file (progress shown), the
 * server checks the stored bytes and files it; all behind one form action.
 * The company's actions read no owner id (the room is the owner).
 */
export function FileUpload(p: {
  ownerId: string;
  kinds: readonly RoomFileKind[];
  start: (form: FormData) => Promise<StartUploadState>;
  confirm: (form: FormData) => Promise<FormState>;
  returnTo: string;
}) {
  const [progress, setProgress] = useState<number | null>(null);
  const [uploaded, setUploaded] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function upload(_prev: FormState, form: FormData): Promise<FormState> {
    setUploaded(null);
    // Uncontrolled select: React resets the form after the action, so the kept kind returns through `values`.
    const kind = String(form.get("kind") ?? "");
    const file = fileInput.current?.files?.[0] ?? null;
    if (!file || file.name === "") return { fieldErrors: { file: "required" }, values: { kind } };
    const meta = new FormData();
    for (const k of ["room_id", "owner_id", "kind", "returnTo"]) meta.set(k, String(form.get(k) ?? ""));
    meta.set("name", file.name);
    meta.set("size", String(file.size));

    const started = await p.start(meta);
    if (!started.ticket) return { error: started.error, fieldErrors: started.fieldErrors, values: { kind } };
    setProgress(0);
    let done: FormState;
    try {
      const put = await putFile(started.ticket.signedUrl, file, started.ticket.contentType, setProgress);
      if (!put) return { error: "upload_failed", values: { kind } };
      const confirm = new FormData();
      for (const [k, v] of meta) confirm.set(k, v);
      confirm.set("path", started.ticket.path);
      done = await p.confirm(confirm);
    } finally {
      setProgress(null);
    }
    if (done.error || done.fieldErrors) return { ...done, values: { kind } };
    setUploaded(file.name);
    // The kind stays for the next file (several papers of one kind in a row); the reset clears the file only.
    return { values: { kind } };
  }

  const [state, formAction, pending] = useFormAction(upload, EMPTY, FORM_STATE_REFUSAL);

  return (
    <form action={formAction} className="mt-2.5 flex flex-col gap-2 border-t border-line pt-2.5" aria-label="Upload a file">
      <input type="hidden" name="owner_id" value={p.ownerId} />
      <Common returnTo={p.returnTo} />
      <Field label="Kind" name="file-kind" error={fieldError(state, "kind")}>
        {/* Required: the browser stops an Upload without a kind before the action runs, so the chosen file is not cleared. */}
        <Select key={state.values?.kind ?? ""} id="file-kind" name="kind" defaultValue={state.values?.kind ?? ""} required>
          <option value="">Choose a kind</option>
          {p.kinds.map((k) => (
            <option key={k} value={k}>
              {ROOM_FILE_KIND_LABELS[k]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="File" name="file-file" error={fieldError(state, "file")} hint="PDF, JPEG, PNG, HEIC or TIFF, up to 25 MB">
        <input
          ref={fileInput}
          id="file-file"
          type="file"
          accept={ACCEPT_ATTRIBUTE}
          className="min-w-0 text-secondary text-text2 file:mr-2 file:rounded-small file:border file:border-line file:bg-raised file:px-2 file:py-1 file:text-text max-md:hidden"
        />
      </Field>
      {/* A phone: Take photo (the camera) and Choose file, which fill the input above (docs/mobile.md). */}
      <PhoneFilePicker target={fileInput} accept={ACCEPT_ATTRIBUTE} disabled={pending} />
      {progress !== null ? (
        <div className="flex items-center gap-2">
          <div role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-pill bg-line">
            <div className="h-full bg-btn-bg" style={{ width: `${progress}%` }} />
          </div>
          <span className="num whitespace-nowrap text-secondary text-muted">{progress < 100 ? `Uploading ${progress}%` : "Checking the file"}</span>
        </div>
      ) : null}
      <FormAlert state={state} fields={["kind", "file"]} />
      {uploaded && !pending ? (
        <p role="status" className="m-0 break-words text-secondary text-muted">
          Uploaded {uploaded}
        </p>
      ) : null}
      <div className="max-md:flex max-md:flex-col">
        <SubmitButton variant="secondary" size="sm" pendingLabel="Uploading">
          Upload
        </SubmitButton>
      </div>
    </form>
  );
}

/** Remove of one file, with a confirm step; Escape, Keep close it and return the focus. Keyed by the file's version by the caller. */
export function FileRemove(p: { file: { id: string; updated_at: string; original_name: string }; archive: (prev: FormState, form: FormData) => Promise<FormState>; returnTo: string }) {
  const [open, setOpen] = useState(false);
  const [removed, removeAction] = useFormAction(p.archive, EMPTY, FORM_STATE_REFUSAL);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  return (
    <>
      <Button ref={opener} size="sm" variant="ghost" aria-expanded={open} aria-label={`Remove ${p.file.original_name}`} onClick={() => setOpen(!open)}>
        Remove
      </Button>
      {open ? (
        <form action={removeAction} onKeyDown={onKey} className="flex basis-full flex-col gap-2 pt-1" aria-label={`Remove ${p.file.original_name}`}>
          <input type="hidden" name="id" value={p.file.id} />
          <input type="hidden" name="updated_at" value={p.file.updated_at} />
          <Common returnTo={p.returnTo} />
          <p className="m-0 text-text2">Remove this file?</p>
          <FormAlert state={removed} fields={[]} />
          <div className="flex gap-1.5 max-md:[&>*]:flex-1">
            <SubmitButton variant="danger" size="sm" pendingLabel="Removing">
              Remove
            </SubmitButton>
            <Button size="sm" variant="ghost" onClick={close}>
              Keep
            </Button>
          </div>
        </form>
      ) : null}
    </>
  );
}
