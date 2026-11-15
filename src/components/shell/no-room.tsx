import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { signOut } from "@/lib/actions/auth";
import { CenteredCard } from "./centered-card";

/**
 * A signed-in user with no active room: never invited, deactivated, or whose
 * company was archived. The wording is true in all three cases and does not
 * say which (m1).
 */
export function NoRoom({ email, isPlatformAdmin, inShell = false }: { email: string; isPlatformAdmin: boolean; inShell?: boolean }) {
  return (
    <CenteredCard title="No company available" inShell={inShell}>
      <p className="m-0 text-text2">
        Your account <span className="font-semibold text-text">{email}</span> has no active company.{" "}
        {isPlatformAdmin ? "As a platform admin, choose a room in the menu or open the room list." : "Ask your company\u2019s admin for access."}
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
