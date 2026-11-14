import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { signOut } from "@/lib/actions/auth";
import { CenteredCard } from "./centered-card";

/** A signed-in user who belongs to no room yet (spec 5.3: rooms come by invitation). */
export function NoRoom({ email, isPlatformAdmin, inShell = false }: { email: string; isPlatformAdmin: boolean; inShell?: boolean }) {
  return (
    <CenteredCard title="No company yet" inShell={inShell}>
      <p className="m-0 text-text2">
        Your account <span className="font-semibold text-text">{email}</span> is not attached to a company yet.{" "}
        {isPlatformAdmin ? "As a platform admin, choose a room in the menu or open the room list." : "Ask your company\u2019s admin to invite you."}
      </p>
      <div className="flex gap-2">
        {isPlatformAdmin ? (
          <Link href="/platform/rooms" className={buttonClass("primary")}>
            Open rooms
          </Link>
        ) : null}
        <form action={signOut}>
          <SubmitButton variant="secondary">Sign out</SubmitButton>
        </form>
      </div>
    </CenteredCard>
  );
}
