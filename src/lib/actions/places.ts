"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom, roomChanged } from "@/lib/auth/room";
import { formValues, parseForm, savedRecordHref, type FormState } from "@/lib/masterdata/form";
import { archiveError, insertRecord, setArchived, updateRecord } from "@/lib/masterdata/mutate";
import { PLACE_ADDRESS_SCHEMA, parsePlaceForm } from "@/lib/places/form";
import { geocodeAddress, geocoderProvider } from "@/lib/places/geocode";
import { PLACES_TABLE } from "@/lib/places/model";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import { PLACE_LIST } from "@/lib/places/list";

const PATH = "/places";

/** Create (no `id`) or edit (`id` and the row's raw `updated_at`) a place; on success, back to the list with the place open. */
export async function savePlace(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("places", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const parsed = parsePlaceForm(form);
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };

  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  const id = form.get("id");
  let result;
  if (id === null || id === "") {
    result = await insertRecord(ctx, PLACES_TABLE, parsed.value);
  } else {
    const updatedAt = form.get("updated_at");
    if (!isUuid(id) || typeof updatedAt !== "string" || updatedAt === "") return { error: "invalid_input", values };
    result = await updateRecord(ctx, PLACES_TABLE, id, updatedAt, parsed.value);
  }
  if (!result.ok) {
    // Saved but not recorded in the history: the list must show the saved row behind the dialog.
    if (result.state.saved) revalidatePath(PATH);
    return { ...result.state, values };
  }

  revalidatePath(PATH);
  // The list opens on a tab that holds the saved record (m8: a new driver is Pre-hire, the list opened on Active).
  redirect(savedRecordHref(form.get("returnTo"), PATH, result.id, { spec: PLACE_LIST, row: parsed.value, created: id === null || id === "" }));
}

/** Archive (`archived` true) or restore a place. Places have no unique key, so a restore is never refused as a duplicate. */
export async function setPlaceArchived(roomId: string, id: string, archived: boolean): Promise<void> {
  const s = await assertModule("places", "edit");
  assertRoom(s, roomId);
  if (!isUuid(id) || typeof archived !== "boolean") throw new ActionError("invalid_input");
  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  const r = await setArchived(ctx, PLACES_TABLE, id, archived);
  if (!r.ok) {
    if (r.state.saved) revalidatePath(PATH);
    throw archiveError(r.state, archived);
  }
  revalidatePath(PATH);
}

/**
 * The place form's "Find coordinates": looks up the posted address and returns
 * the form's own values with lat/lng filled. Writes nothing (so no audit row).
 * Only the four address fields go to the geocoder; nothing of its answer but
 * the two coordinates comes back.
 */
export async function findPlaceCoordinates(_prev: FormState, form: FormData): Promise<FormState> {
  await assertModule("places", "edit");
  const values = formValues(form);
  const provider = geocoderProvider();
  if (provider === "none") return { error: "geocoder_off", values };

  const address = parseForm(form, PLACE_ADDRESS_SCHEMA);
  if (!address.ok) return { fieldErrors: address.fieldErrors, values };
  const a = address.value;
  const hit = await geocodeAddress(
    { line1: a.address_line1 as string, city: a.city as string, state: a.state as string, zip: (a.zip as string | null) ?? null },
    { provider },
  );
  if (!hit) return { error: "geocode_no_match", values };
  return { values: { ...values, lat: String(hit.lat), lng: String(hit.lng) } };
}
