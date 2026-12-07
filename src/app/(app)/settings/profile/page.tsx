import type { Metadata } from "next";
import { ReleaseList } from "@/components/releases/release-list";
import { SubmitButton } from "@/components/ui/submit-button";
import { signOut } from "@/lib/actions/auth";
import { requireSession } from "@/lib/auth/guards";
import { NOTIFICATION_KINDS } from "@/lib/notifications/kinds";
import { vapidPublicKey } from "@/lib/notifications/push";
import { RELEASES } from "@/lib/releases/notes";
import { createClient } from "@/lib/supabase/server";
import { PushSettings } from "@/components/notifications/push-settings";
import { timezoneMenuModel } from "@/lib/shell/timezone";
import { PasswordForm, ProfileForm, ThemePicker, TimezonePicker } from "./profile-controls";

export const metadata: Metadata = { title: "Settings · TMS" };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 border-b border-line2 py-4 last:border-b-0">
      <h2 className="m-0 text-label font-normal uppercase tracking-[.07em] text-muted">{title}</h2>
      {children}
    </section>
  );
}

/** The caller's own notice switches (0049 notification_settings); none saved yet reads as the defaults. */
async function mySettings(userId: string): Promise<{ muted: string[]; pushEnabled: boolean }> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("notification_settings").select("muted_kinds, push_enabled").eq("user_id", userId).maybeSingle();
  if (error) console.error("[profile] notice settings read failed:", error.code ?? "db");
  const row = data as { muted_kinds: string[] | null; push_enabled: boolean } | null;
  return { muted: row?.muted_kinds ?? [], pushEnabled: row?.push_enabled === true };
}

/** The user's own settings; the landing page until modules exist. The top bar comes from the settings layout. */
export default async function ProfilePage() {
  const s = await requireSession();
  const notices = await mySettings(s.userId);
  return (
    <div className="min-h-0 flex-1 overflow-auto px-[18px] py-2">
      <div className="flex max-w-[480px] flex-col">
        <Section title="Profile">
          <ProfileForm fullName={s.profile.full_name} email={s.email} />
        </Section>
        <Section title="Password">
          <PasswordForm email={s.email} />
        </Section>
        <Section title="Time zone">
          {/* Keyed by the saved value: the header's control may change it, and the server's re-render then shows it here. */}
          <TimezonePicker key={s.profile.timezone ?? ""} value={s.profile.timezone} options={timezoneMenuModel(s.profile.timezone, s.timezone).options} />
        </Section>
        <Section title="Theme">
          <ThemePicker value={s.profile.theme} />
        </Section>
        <Section title="Notifications">
          <PushSettings
            publicKey={vapidPublicKey()}
            muted={notices.muted}
            pushEnabled={notices.pushEnabled}
            kinds={Object.entries(NOTIFICATION_KINDS).map(([kind, d]) => ({ kind, label: d.label }))}
          />
        </Section>
        <Section title="Session">
          <form action={signOut}>
            <SubmitButton variant="secondary">Sign out</SubmitButton>
          </form>
        </Section>
        {/* Every release, newest first, to read again after "Mark as read". */}
        <Section title="What's new">
          <ReleaseList releases={RELEASES} />
        </Section>
      </div>
    </div>
  );
}
