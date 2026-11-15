import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/guards";
import { SETTINGS_SECTIONS } from "./sections";

/** /settings itself (p5): the first section the person may open. Profile comes first and is open to everyone. */
export default async function SettingsPage() {
  await requireSession();
  redirect(SETTINGS_SECTIONS[0].href);
}
