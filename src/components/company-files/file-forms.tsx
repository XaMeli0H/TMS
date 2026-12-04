"use client";

import { useRef, useState } from "react";
import { fieldError, FormAlert } from "@/components/loads/form-state";
import { putFile } from "@/components/loads/upload-put";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PhoneFilePicker } from "@/components/ui/phone-file-picker";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { useFormAction } from "@/components/ui/use-form-action";
import { searchFileLinks } from "@/lib/actions/company-files";
import { FILE_NOTE_MAX, isLinkType, LINK_LABELS, LINK_TYPES } from "@/lib/company-files/form";
import { folderLabel, folderModule, moveChangesReaders } from "@/lib/company-files/folders";
import { ACCEPT_ATTRIBUTE } from "@/lib/documents/file-check";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import { formValues, type FormState } from "@/lib/masterdata/form";
import type { CompanyFileLinkType, CompanyFileListRow, CompanyFolderKey } from "@/types/database";
import { FILE_ACTIONS } from "./actions";

const EMPTY: FormState = {};
export type CategoryChoice = { id: string; name: string; folder: CompanyFolderKey };

const CATEGORY_OPTIONS = (categories: readonly CategoryChoice[], folder: CompanyFolderKey) =>
  categories
    .filter((c) => c.folder === folder)
    .map((c) => (
      <option key={c.id} value={c.id}>
        {c.name}
      </option>
    ));

/** Upload into one folder: the server signs a URL, the browser sends the file, the server checks the stored bytes and files it. */
export function CompanyFileUpload(p: { folder: CompanyFolderKey; category: string | null; categories: readonly CategoryChoice[] }) {
  const actions = FILE_ACTIONS[folderModule(p.folder)];
  const [progress, setProgress] = useState<number | null>(null);
  const [uploaded, setUploaded] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function upload(_prev: FormState, form: FormData): Promise<FormState> {
    setUploaded(null);
    const values = formValues(form);
    const file = fileInput.current?.files?.[0] ?? null;
    if (!file || file.name === "") return { fieldErrors: { file: "required" }, values };
    const meta = new FormData();
    for (const [k, v] of Object.entries(values)) meta.set(k, v);
    meta.set("name", file.name);
    meta.set("size", String(file.size));
    const started = await actions.start(meta);
    if (!started.ticket) return { error: started.error, fieldErrors: started.fieldErrors, values };
    setProgress(0);
    let done: FormState;
    try {
      if (!(await putFile(started.ticket.signedUrl, file, started.ticket.contentType, setProgress))) return { error: "upload_failed", values };
      meta.set("path", started.ticket.path);
      done = await actions.confirm(meta);
    } finally {
      setProgress(null);
    }
    if (done.error || done.fieldErrors) return { ...done, values };
    setUploaded(file.name);
    // The category stays for the next file; the note and the dates belong to this one.
    return { values: { category: values.category ?? "" } };
  }

  const [state, formAction, pending] = useFormAction(upload, EMPTY, FORM_STATE_REFUSAL);
  const category = state.values?.category ?? p.category ?? "";
  return (
    <form action={formAction} className="grid grid-cols-2 gap-3 border-t border-line px-[18px] py-3 max-md:grid-cols-1 max-md:px-4" aria-label="Upload a file">
      <input type="hidden" name="folder" value={p.folder} />
      <RoomIdField />
      <Field label="Category" name="cf-category" error={fieldError(state, "category")}>
        <Select key={category} id="cf-category" name="category" defaultValue={category}>
          <option value="">No category</option>
          {CATEGORY_OPTIONS(p.categories, p.folder)}
        </Select>
      </Field>
      <Field label="File" name="cf-file" error={fieldError(state, "file")} hint="PDF, JPEG, PNG, HEIC or TIFF, up to 25 MB">
        <input
          ref={fileInput}
          id="cf-file"
          type="file"
          accept={ACCEPT_ATTRIBUTE}
          className="min-w-0 text-secondary text-text2 file:mr-2 file:rounded-small file:border file:border-line file:bg-raised file:px-2 file:py-1 file:text-text max-md:hidden"
        />
      </Field>
      <PhoneFilePicker target={fileInput} accept={ACCEPT_ATTRIBUTE} disabled={pending} />
      <Field label="Document date" name="cf-document-date" error={fieldError(state, "document_date")}>
        <DateField id="cf-document-date" name="document_date" defaultValue={state.values?.document_date ?? ""} />
      </Field>
      <Field label="Expiry date" name="cf-expires-on" error={fieldError(state, "expires_on")}>
        <DateField id="cf-expires-on" name="expires_on" defaultValue={state.values?.expires_on ?? ""} />
      </Field>
      <div className="col-span-full">
        <Field label="Note" name="cf-note" error={fieldError(state, "note")}>
          <Textarea id="cf-note" name="note" rows={2} maxLength={FILE_NOTE_MAX} defaultValue={state.values?.note ?? ""} />
        </Field>
      </div>
      <div className="col-span-full flex flex-col gap-2">
        {progress !== null ? (
          <div className="flex items-center gap-2">
            <div role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-pill bg-line">
              <div className="h-full bg-btn-bg" style={{ width: `${progress}%` }} />
            </div>
            <span className="num whitespace-nowrap text-secondary text-muted">{progress < 100 ? `Uploading ${progress}%` : "Checking the file"}</span>
          </div>
        ) : null}
        <FormAlert state={state} fields={["category", "file", "document_date", "expires_on", "note"]} />
        {uploaded && !pending ? (
          <p role="status" className="m-0 break-words text-secondary text-muted">
            Uploaded {uploaded}
          </p>
        ) : null}
        <div className="max-md:flex max-md:flex-col">
          <SubmitButton variant="primary" size="sm" pendingLabel="Uploading">
            Upload
          </SubmitButton>
        </div>
      </div>
    </form>
  );
}

/** What every form of one file posts. */
function FileIds({ file }: { file: CompanyFileListRow }) {
  return (
    <>
      <input type="hidden" name="id" value={file.id} />
      <input type="hidden" name="updated_at" value={file.updated_at} />
      <RoomIdField />
    </>
  );
}

/** Name, note, dates and link of one file. */
function FileEdit({ file, linkTypes, onClose }: { file: CompanyFileListRow; linkTypes: readonly CompanyFileLinkType[]; onClose: () => void }) {
  const actions = FILE_ACTIONS[folderModule(file.folder_key)];
  const [type, setType] = useState<CompanyFileLinkType | "">(file.link_type ?? "");
  const [link, setLink] = useState<ComboOption | null>(file.link_id && file.link_label ? { value: file.link_id, label: file.link_label } : null);
  // React empties the form after each answer: a new key puts the chosen type back.
  const [attempt, setAttempt] = useState(0);
  const save = async (prev: FormState, form: FormData) => {
    const res = await actions.update(prev, form);
    setAttempt((n) => n + 1);
    return res;
  };
  const [state, formAction] = useFormAction(save, EMPTY, FORM_STATE_REFUSAL);
  const v = state.values;
  const id = (k: string) => `${k}-${file.id}`;
  return (
    <form action={formAction} className="grid basis-full grid-cols-2 gap-3 pt-2 max-md:grid-cols-1" aria-label={`Edit ${file.name}`}>
      <FileIds file={file} />
      <div className="col-span-full">
        <Field label="Name" name={id("name")} error={fieldError(state, "name")}>
          <Input id={id("name")} name="name" defaultValue={v?.name ?? file.name} maxLength={255} required />
        </Field>
      </div>
      <Field label="Document date" name={id("document-date")} error={fieldError(state, "document_date")}>
        <DateField id={id("document-date")} name="document_date" defaultValue={v?.document_date ?? file.document_date ?? ""} />
      </Field>
      <Field label="Expiry date" name={id("expires-on")} error={fieldError(state, "expires_on")}>
        <DateField id={id("expires-on")} name="expires_on" defaultValue={v?.expires_on ?? file.expires_on ?? ""} />
      </Field>
      <Field label="Linked to" name={id("link-type")} error={fieldError(state, "link_type")}>
        <Select
          key={attempt}
          id={id("link-type")}
          name="link_type"
          defaultValue={type}
          onChange={(e) => {
            setType(isLinkType(e.target.value) ? e.target.value : "");
            setLink(null);
          }}
        >
          <option value="">Nothing</option>
          {LINK_TYPES.filter((t) => linkTypes.includes(t) || t === file.link_type).map((t) => (
            <option key={t} value={t}>
              {LINK_LABELS[t]}
            </option>
          ))}
        </Select>
      </Field>
      {type !== "" ? (
        <Combobox key={type} name="link_id" label={LINK_LABELS[type]} value={link} onChange={setLink} search={(q) => searchFileLinks(type, q)} error={fieldError(state, "link_id")} />
      ) : null}
      <div className="col-span-full">
        <Field label="Note" name={id("note")} error={fieldError(state, "note")}>
          <Textarea id={id("note")} name="note" rows={2} maxLength={FILE_NOTE_MAX} defaultValue={v?.note ?? file.note ?? ""} />
        </Field>
      </div>
      <div className="col-span-full flex flex-col gap-2">
        <FormAlert state={state} fields={["name", "document_date", "expires_on", "link_type", "link_id", "note"]} />
        <div className="flex gap-1.5 max-md:[&>*]:flex-1">
          <SubmitButton variant="primary" size="sm" pendingLabel="Saving">
            Save
          </SubmitButton>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </form>
  );
}

/** Another folder or category. Between Safety and Accounting other people see the file, so it asks first. */
function FileMove({ file, folders, categories, onClose }: { file: CompanyFileListRow; folders: readonly CompanyFolderKey[]; categories: readonly CategoryChoice[]; onClose: () => void }) {
  const actions = FILE_ACTIONS[folderModule(file.folder_key)];
  const [folder, setFolder] = useState<CompanyFolderKey>(file.folder_key);
  const [attempt, setAttempt] = useState(0);
  const save = async (prev: FormState, form: FormData) => {
    const res = await actions.move(prev, form);
    setAttempt((n) => n + 1);
    return res;
  };
  const [state, formAction] = useFormAction(save, EMPTY, FORM_STATE_REFUSAL);
  const group = folderModule(folder) === "safety" ? "Safety" : "Accounting";
  const category = state.values?.category ?? (folder === file.folder_key ? (file.category_id ?? "") : "");
  return (
    <form action={formAction} className="grid basis-full grid-cols-2 gap-3 pt-2 max-md:grid-cols-1" aria-label={`Move ${file.name}`}>
      <FileIds file={file} />
      <Field label="Folder" name={`folder-${file.id}`} error={fieldError(state, "folder")}>
        <Select key={attempt} id={`folder-${file.id}`} name="folder" defaultValue={folder} onChange={(e) => setFolder(e.target.value as CompanyFolderKey)}>
          {folders.map((k) => (
            <option key={k} value={k}>
              {folderLabel(k)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Category" name={`category-${file.id}`} error={fieldError(state, "category")}>
        <Select key={`${folder}:${attempt}`} id={`category-${file.id}`} name="category" defaultValue={category}>
          <option value="">No category</option>
          {CATEGORY_OPTIONS(categories, folder)}
        </Select>
      </Field>
      <div className="col-span-full flex flex-col gap-2">
        {moveChangesReaders(file.folder_key, folder) ? (
          <label className="flex items-start gap-2 text-text2">
            <input key={`${folder}:${attempt}`} type="checkbox" name="confirm" value="1" required className="mt-0.5" />
            <span>Everyone who can view {group} will see this file. People without {group} rights will not see it any more.</span>
          </label>
        ) : null}
        <FormAlert state={state} fields={["folder", "category"]} />
        <div className="flex gap-1.5 max-md:[&>*]:flex-1">
          <SubmitButton variant="primary" size="sm" pendingLabel="Moving">
            Move
          </SubmitButton>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </form>
  );
}

function FileRemove({ file, onClose }: { file: CompanyFileListRow; onClose: () => void }) {
  const [state, formAction] = useFormAction(FILE_ACTIONS[folderModule(file.folder_key)].archive, EMPTY, FORM_STATE_REFUSAL);
  return (
    <form action={formAction} className="flex basis-full flex-col gap-2 pt-2" aria-label={`Remove ${file.name}`}>
      <FileIds file={file} />
      <p className="m-0 text-text2">Remove this file?</p>
      <FormAlert state={state} fields={[]} />
      <div className="flex gap-1.5 max-md:[&>*]:flex-1">
        <SubmitButton variant="danger" size="sm" pendingLabel="Removing">
          Remove
        </SubmitButton>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Keep
        </Button>
      </div>
    </form>
  );
}

const TOOLS = { edit: "Edit", move: "Move", remove: "Remove" } as const;

/** Edit, Move and Remove of one file, one open at a time. The caller keys it by the file's version, so a saved change closes it. */
export function CompanyFileTools(p: { file: CompanyFileListRow; folders: readonly CompanyFolderKey[]; categories: readonly CategoryChoice[]; linkTypes: readonly CompanyFileLinkType[] }) {
  const [open, setOpen] = useState<keyof typeof TOOLS | null>(null);
  const openers = useRef<Partial<Record<keyof typeof TOOLS, HTMLButtonElement | null>>>({});
  const close = () => {
    if (open) openers.current[open]?.focus();
    setOpen(null);
  };
  return (
    <>
      {(Object.keys(TOOLS) as (keyof typeof TOOLS)[]).map((k) => (
        <Button
          key={k}
          ref={(el) => {
            openers.current[k] = el;
          }}
          size="sm"
          variant="ghost"
          aria-expanded={open === k}
          aria-label={`${TOOLS[k]} ${p.file.name}`}
          onClick={() => setOpen(open === k ? null : k)}
        >
          {TOOLS[k]}
        </Button>
      ))}
      {open === "edit" ? <FileEdit file={p.file} linkTypes={p.linkTypes} onClose={close} /> : null}
      {open === "move" ? <FileMove file={p.file} folders={p.folders} categories={p.categories} onClose={close} /> : null}
      {open === "remove" ? <FileRemove file={p.file} onClose={close} /> : null}
    </>
  );
}
