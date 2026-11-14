import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/guards";
import { homePath } from "@/lib/auth/home";

/** No page of its own: the user's first accessible module, settings, or /no-room. */
export default async function HomePage() {
  redirect(homePath(await requireSession()));
}
