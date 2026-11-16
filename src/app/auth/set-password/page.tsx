import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CenteredCard } from "@/components/shell/centered-card";
import { hasFreshLinkSession, requireSession } from "@/lib/auth/guards";
import { US_TIMEZONES } from "@/lib/format/datetime";
import { timezoneOptionLabel } from "@/lib/shell/timezone";
import { SetPasswordForm } from "./set-password-form";

export const metadata: Metadata = { title: "Set your password · TMS" };

/**
 * Reached from /auth/callback. Only a session that an invite or recovery link
 * created minutes ago may set a password here; an ordinary password session is
 * sent to its settings (changing a password with the current one comes later).
 * The person also picks the zone event times are shown in (preselected: a zone
 * already saved, as after a recovery link; else the browser's; else the
 * room's), saved with the password.
 */
export default async function SetPasswordPage() {
  const session = await requireSession();
  if (!(await hasFreshLinkSession())) redirect("/settings/profile");
  return (
    <CenteredCard title="Set your password">
      <p className="m-0 text-text2">
        Signed in as <span className="font-semibold text-text">{session.email}</span>.
      </p>
      <SetPasswordForm
        email={session.email}
        roomZone={session.timezone}
        saved={session.profile.timezone}
        zones={US_TIMEZONES.map((z) => ({ value: z.value, label: timezoneOptionLabel(z.value) }))}
      />
    </CenteredCard>
  );
}
