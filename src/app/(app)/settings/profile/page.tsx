import type { Metadata } from "next";
import { ReleaseList } from "@/components/releases/release-list";
import { SubmitButton } from "@/components/ui/submit-button";
import { signOut } from "@/lib/actions/auth";
import { requireSession } from "@/lib/auth/guards";
import { RELEASES } from "@/lib/releases/notes";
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

/** The user's own settings; the landing page until modules exist. The top bar comes from the settings layout. */
export default async function ProfilePage() {
  const s = await requireSession();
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
