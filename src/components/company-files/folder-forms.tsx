"use client";

import { useState } from "react";
import { fieldError, FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { CATEGORY_NAME_MAX } from "@/lib/company-files/form";
import { folderLabel, folderModule } from "@/lib/company-files/folders";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";
import type { CompanyFileCategory, CompanyFolderKey } from "@/types/database";
import { FILE_ACTIONS } from "./actions";

const EMPTY: FormState = {};
const ROW = "flex flex-wrap items-end gap-2";

/** A new category (no `category`), or the name of one. */
function CategoryNameForm({ folder, category, onDone }: { folder: CompanyFolderKey; category?: CompanyFileCategory; onDone: () => void }) {
  const save = async (prev: FormState, form: FormData) => {
    const res = await FILE_ACTIONS[folderModule(folder)].saveCategory(prev, form);
    if (!res.error && !res.fieldErrors) onDone();
    return res;
  };
  const [state, formAction] = useFormAction(save, EMPTY, FORM_STATE_REFUSAL);
  const id = `category-name-${category?.id ?? "new"}`;
  return (
    <form action={formAction} className="flex flex-col gap-2" aria-label={category ? `Rename ${category.name}` : "Add a category"}>
      <input type="hidden" name="folder" value={folder} />
      {category ? (
        <>
          <input type="hidden" name="id" value={category.id} />
          <input type="hidden" name="updated_at" value={category.updated_at} />
        </>
      ) : null}
      <RoomIdField />
      <div className={ROW}>
        <Field label="Category name" name={id} error={fieldError(state, "name")}>
          <Input id={id} name="name" defaultValue={state.values?.name ?? category?.name ?? ""} maxLength={CATEGORY_NAME_MAX} required />
        </Field>
        <SubmitButton variant="primary" size="sm" pendingLabel="Saving">
          Save
        </SubmitButton>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <FormAlert state={state} fields={["name"]} />
    </form>
  );
}

/** "+ Category" of a folder. */
export function CategoryAdd({ folder }: { folder: CompanyFolderKey }) {
  const [open, setOpen] = useState(false);
  if (open) return <CategoryNameForm folder={folder} onDone={() => setOpen(false)} />;
  return (
    <Button size="sm" aria-label={`Add a category to ${folderLabel(folder)}`} onClick={() => setOpen(true)}>
      + Category
    </Button>
  );
}

/** Rename and Archive of one category. The caller keys it by the category's version. */
export function CategoryTools({ category }: { category: CompanyFileCategory }) {
  const [renaming, setRenaming] = useState(false);
  const [state, formAction] = useFormAction(FILE_ACTIONS[folderModule(category.folder_key)].archiveCategory, EMPTY, FORM_STATE_REFUSAL);
  if (renaming) return <CategoryNameForm folder={category.folder_key} category={category} onDone={() => setRenaming(false)} />;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-1.5">
        <Button size="sm" onClick={() => setRenaming(true)}>
          Rename category
        </Button>
        <form action={formAction} aria-label={`Archive ${category.name}`}>
          <input type="hidden" name="id" value={category.id} />
          <input type="hidden" name="updated_at" value={category.updated_at} />
          <RoomIdField />
          <SubmitButton variant="danger" size="sm" pendingLabel="Archiving">
            Archive category
          </SubmitButton>
        </form>
      </div>
      <FormAlert state={state} fields={[]} />
    </div>
  );
}

/** Move up and Move down of a folder, or of a category in it. */
export function OrderButtons(p: { folder: CompanyFolderKey; category?: { id: string; name: string }; first: boolean; last: boolean }) {
  const actions = FILE_ACTIONS[folderModule(p.folder)];
  const [state, formAction, pending] = useFormAction(p.category ? actions.moveCategory : actions.moveFolder, EMPTY, FORM_STATE_REFUSAL);
  const name = p.category?.name ?? folderLabel(p.folder);
  return (
    <form action={formAction} className="flex flex-col gap-1" aria-label={`Order of ${name}`}>
      {p.category ? <input type="hidden" name="id" value={p.category.id} /> : <input type="hidden" name="folder" value={p.folder} />}
      <RoomIdField />
      <div className="flex gap-1">
        <Button type="submit" size="sm" variant="ghost" name="direction" value="up" disabled={p.first || pending} aria-label={`Move ${name} up`}>
          Up
        </Button>
        <Button type="submit" size="sm" variant="ghost" name="direction" value="down" disabled={p.last || pending} aria-label={`Move ${name} down`}>
          Down
        </Button>
      </div>
      <FormAlert state={state} fields={[]} />
    </form>
  );
}
