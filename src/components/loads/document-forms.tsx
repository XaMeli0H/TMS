"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { PhoneFilePicker } from "@/components/ui/phone-file-picker";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { useFormAction } from "@/components/ui/use-form-action";
import { archiveDocument, confirmDocumentUpload, reviewDocument, setDocumentExpiry, startDocumentUpload } from "@/lib/actions/documents";
import type { DocumentOffers } from "@/lib/documents/card";
import { ACCEPT_ATTRIBUTE } from "@/lib/documents/file-check";
import { DOCUMENT_KINDS, KIND_LABELS } from "@/lib/documents/kinds";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import { isoToDateText } from "@/lib/format/date-text";
import type { FormState } from "@/lib/masterdata/form";
import { fieldError, FormAlert } from "./form-state";
import { putFile } from "./upload-put";

const EMPTY: FormState = {};

/** The fields every document form posts besides its own: where to go back and the room it was opened in. */
function Common({ returnTo }: { returnTo: string }) {
  return (
    <>
      <input type="hidden" name="returnTo" value={returnTo} />
      <RoomIdField />
    </>
  );
}

/**
 * Upload on the load card (loads edit): a kind and a file. Three steps behind
 * one form action, so a guard refusal in either server call becomes the
 * form's error (useFormAction): the server signs an upload URL for the
 * file's name and size, the browser PUTs the file to storage (progress shown),
 * then the server checks the stored bytes and files the document. Only the
 * name and size reach the server actions, never the file itself.
 */
export function DocumentUpload({ loadId, returnTo }: { loadId: string; returnTo: string }) {
  const [kind, setKind] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [uploaded, setUploaded] = useState<string | null>(null);
  // The chosen file is read from the input itself: the form's data goes to the server actions without it.
  const fileInput = useRef<HTMLInputElement>(null);

  async function upload(_prev: FormState, form: FormData): Promise<FormState> {
    setUploaded(null);
    // What a refused form shows again: the kind and, for a permit, the typed expiry.
    const kept: Record<string, string> = kind === "permit" ? { kind, expires_on: String(form.get("expires_on") ?? "") } : { kind };
    const file = fileInput.current?.files?.[0] ?? null;
    if (!file || file.name === "") return { fieldErrors: { file: "required" }, values: kept };
    const meta = new FormData();
    for (const k of ["room_id", "load_id", "kind", "returnTo"]) meta.set(k, String(form.get(k) ?? ""));
    // A permit's expiry (0049) rides along with both calls; other kinds have none.
    if (kind === "permit") meta.set("expires_on", String(form.get("expires_on") ?? ""));
    meta.set("name", file.name);
    meta.set("size", String(file.size));

    const started = await startDocumentUpload(meta);
    if (!started.ticket) return { error: started.error, fieldErrors: started.fieldErrors, values: kept };
    setProgress(0);
    let done: FormState;
    try {
      const put = await putFile(started.ticket.signedUrl, file, started.ticket.contentType, setProgress);
      if (!put) return { error: "upload_failed", values: kept };
      const confirm = new FormData();
      for (const [k, v] of meta) confirm.set(k, v);
      confirm.set("path", started.ticket.path);
      done = await confirmDocumentUpload(confirm);
    } finally {
      setProgress(null);
    }
    // A permit filed without its date is uploaded: the form clears and says so, with the warning.
    const filedWithoutDate = done.error === "permit_expiry_not_saved";
    if ((done.error || done.fieldErrors) && !filedWithoutDate) return { ...done, values: kept };
    setUploaded(file.name);
    setKind("");
    return filedWithoutDate ? { error: done.error } : EMPTY;
  }

  const [state, formAction, pending] = useFormAction(upload, EMPTY, FORM_STATE_REFUSAL);

  return (
    <form action={formAction} className="mt-2.5 flex flex-col gap-2 border-t border-line pt-2.5" aria-label="Upload a document">
      <input type="hidden" name="load_id" value={loadId} />
      <Common returnTo={returnTo} />
      <Field label="Kind" name="document-kind" error={fieldError(state, "kind")}>
        <Select id="document-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Choose a kind</option>
          {DOCUMENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </Select>
      </Field>
      {kind === "permit" ? (
        <Field label="Expires" name="document-expires" error={fieldError(state, "expires_on")} hint="Optional">
          <DateField id="document-expires" name="expires_on" defaultValue={state.values?.expires_on ?? ""} />
        </Field>
      ) : null}
      <Field label="File" name="document-file" error={fieldError(state, "file")} hint="PDF, JPEG, PNG, HEIC or TIFF, up to 25 MB">
        <input
          ref={fileInput}
          id="document-file"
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
      <FormAlert state={state} fields={["kind", "file", "expires_on"]} />
      {uploaded && !pending ? (
        <p role="status" className="m-0 break-words text-secondary text-muted">
          Uploaded {uploaded}
        </p>
      ) : null}
      <div className="max-md:flex max-md:flex-col">
        <SubmitButton variant="secondary" size="sm">
          Upload
        </SubmitButton>
      </div>
    </form>
  );
}

/** The hidden fields of a form on one document: it and the version it was shown at. */
function DocumentIds({ id, updatedAt, returnTo }: { id: string; updatedAt: string; returnTo: string }) {
  return (
    <>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="updated_at" value={updatedAt} />
      <Common returnTo={returnTo} />
    </>
  );
}

/**
 * Accept, Reject (with a reason) and Remove of one document, as `offers`
 * allows (documentOffers: the rights and the load's billing). Reject and
 * Remove open a small form under the row first; Escape, Cancel and Keep close
 * it and put the focus back on the button that opened it. Rendered keyed by
 * the document's version, so a refreshed row starts closed and without old errors.
 */
export function DocumentActions({ doc, offers, returnTo }: { doc: { id: string; updated_at: string; original_name: string }; offers: DocumentOffers; returnTo: string }) {
  const [open, setOpen] = useState<"reject" | "remove" | null>(null);
  const [accepted, acceptAction] = useFormAction(reviewDocument, EMPTY, FORM_STATE_REFUSAL);
  const [rejected, rejectAction] = useFormAction(reviewDocument, EMPTY, FORM_STATE_REFUSAL);
  const [removed, removeAction] = useFormAction(archiveDocument, EMPTY, FORM_STATE_REFUSAL);
  const ids = <DocumentIds id={doc.id} updatedAt={doc.updated_at} returnTo={returnTo} />;
  const noteId = `document-note-${doc.id}`;
  const rejectButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  /** Closes the open form; the focus goes back to its opener (QA ops: Escape left it in the void). */
  const close = () => {
    const opener = open === "reject" ? rejectButton.current : open === "remove" ? removeButton.current : null;
    setOpen(null);
    opener?.focus();
  };
  const onFormKey = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Escape") return;
    // Not the dialog's or the page's Escape: this one closes the small form only.
    e.preventDefault();
    e.stopPropagation();
    close();
  };

  return (
    <>
      {offers.accept ? (
        <form action={acceptAction} className="contents">
          {ids}
          <input type="hidden" name="decision" value="accepted" />
          <SubmitButton variant="secondary" size="sm">
            Accept
          </SubmitButton>
        </form>
      ) : null}
      {offers.reject ? (
        <Button ref={rejectButton} size="sm" aria-expanded={open === "reject"} onClick={() => setOpen(open === "reject" ? null : "reject")}>
          Reject
        </Button>
      ) : null}
      {offers.remove ? (
        <Button ref={removeButton} size="sm" variant="ghost" aria-expanded={open === "remove"} onClick={() => setOpen(open === "remove" ? null : "remove")}>
          Remove
        </Button>
      ) : null}
      <div className="basis-full empty:hidden">
        <FormAlert state={accepted} fields={[]} />
        {open === "reject" ? (
          <form action={rejectAction} onKeyDown={onFormKey} className="flex flex-col gap-2 pt-1" aria-label={`Reject ${doc.original_name}`}>
            {ids}
            <input type="hidden" name="decision" value="rejected" />
            <Field label="Reason" name={noteId} error={fieldError(rejected, "note")}>
              <Textarea id={noteId} name="note" rows={2} maxLength={500} defaultValue={rejected.values?.note ?? ""} />
            </Field>
            <FormAlert state={rejected} fields={["note"]} />
            <div className="flex gap-1.5 max-md:[&>*]:flex-1">
              <SubmitButton variant="danger" size="sm">
                Reject
              </SubmitButton>
              <Button size="sm" variant="ghost" onClick={close}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
        {open === "remove" ? (
          <form action={removeAction} onKeyDown={onFormKey} className="flex flex-col gap-2 pt-1" aria-label={`Remove ${doc.original_name}`}>
            {ids}
            <p className="m-0 text-text2">Remove this file from the load?</p>
            <FormAlert state={removed} fields={[]} />
            <div className="flex gap-1.5 max-md:[&>*]:flex-1">
              <SubmitButton variant="danger" size="sm">
                Remove
              </SubmitButton>
              <Button size="sm" variant="ghost" onClick={close}>
                Keep
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </>
  );
}

/**
 * A permit's expiry on its row (0049): "Expires MM/DD/YYYY" or "No expiry
 * date", and for loads editors a small form to set, change or clear it.
 * Rendered keyed by the document's version, so a saved date closes the form.
 */
export function PermitExpiry({ doc, canEdit, returnTo }: { doc: { id: string; updated_at: string; expires_on: string | null }; canEdit: boolean; returnTo: string }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useFormAction(setDocumentExpiry, EMPTY, FORM_STATE_REFUSAL);
  const opener = useRef<HTMLButtonElement>(null);
  const fieldId = `document-expires-${doc.id}`;
  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="num text-secondary text-text2">{doc.expires_on ? `Expires ${isoToDateText(doc.expires_on)}` : "No expiry date"}</span>
        {canEdit ? (
          <Button ref={opener} size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
            {doc.expires_on ? "Change expiry" : "Set expiry"}
          </Button>
        ) : null}
      </div>
      {open ? (
        <form
          action={action}
          onKeyDown={(e: KeyboardEvent<HTMLFormElement>) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            close();
          }}
          className="flex flex-col gap-2"
          aria-label="Permit expiry"
        >
          <input type="hidden" name="id" value={doc.id} />
          <Common returnTo={returnTo} />
          <Field label="Expires" name={fieldId} error={fieldError(state, "expires_on")} hint="Leave empty to clear">
            <DateField id={fieldId} name="expires_on" defaultValue={state.values?.expires_on ?? doc.expires_on ?? ""} />
          </Field>
          <FormAlert state={state} fields={["expires_on"]} />
          <div className="flex gap-1.5 max-md:[&>*]:flex-1">
            <SubmitButton variant="secondary" size="sm">
              Save expiry
            </SubmitButton>
            <Button size="sm" variant="ghost" onClick={close}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
