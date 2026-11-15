"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom, roomChanged } from "@/lib/auth/room";
import { parseCustomerForm } from "@/lib/customers/form";
import { CUSTOMERS_TABLE } from "@/lib/customers/model";
import { formValues, savedRecordHref, type FormState } from "@/lib/masterdata/form";
import { archiveError, insertRecord, setArchived, updateRecord } from "@/lib/masterdata/mutate";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import { CUSTOMER_LIST } from "@/lib/customers/list";

const PATH = "/customers";

/** Create (no `id`) or edit (`id` and the row's raw `updated_at`) a customer; on success, back to the list with the customer open. */
export async function saveCustomer(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("customers", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const parsed = parseCustomerForm(form);
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };

  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  const id = form.get("id");
  let result;
  if (id === null || id === "") {
    result = await insertRecord(ctx, CUSTOMERS_TABLE, parsed.value);
  } else {
    const updatedAt = form.get("updated_at");
    if (!isUuid(id) || typeof updatedAt !== "string" || updatedAt === "") return { error: "invalid_input", values };
    result = await updateRecord(ctx, CUSTOMERS_TABLE, id, updatedAt, parsed.value);
  }
  if (!result.ok) {
    // Saved but not recorded in the history: the list must show the saved row behind the dialog.
    if (result.state.saved) revalidatePath(PATH);
    return { ...result.state, values };
  }

  revalidatePath(PATH);
  // The list opens on a tab that holds the saved record (m8: a new driver is Pre-hire, the list opened on Active).
  redirect(savedRecordHref(form.get("returnTo"), PATH, result.id, { spec: CUSTOMER_LIST, row: parsed.value, created: id === null || id === "" }));
}

/** Archive (`archived` true) or restore a customer. Restoring is refused while another live customer has its MC number. */
export async function setCustomerArchived(roomId: string, id: string, archived: boolean): Promise<void> {
  const s = await assertModule("customers", "edit");
  assertRoom(s, roomId);
  if (!isUuid(id) || typeof archived !== "boolean") throw new ActionError("invalid_input");
  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  const r = await setArchived(ctx, CUSTOMERS_TABLE, id, archived);
  if (!r.ok) {
    if (r.state.saved) revalidatePath(PATH);
    const e = archiveError(r.state, archived);
    // The only unique key of customers is the MC number: say so instead of the generic "number".
    throw e.code === "restore_duplicate" ? new ActionError("restore_duplicate_mc") : e;
  }
  revalidatePath(PATH);
}
