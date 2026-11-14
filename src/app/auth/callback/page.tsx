import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CenteredCard } from "@/components/shell/centered-card";
import { SubmitButton } from "@/components/ui/submit-button";
import { continueFromLink } from "@/lib/actions/auth";

export const metadata: Metadata = {
  title: "Continue · TMS",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const TOKEN_HASH_RE = /^[0-9a-f]{20,128}$/i;

/**
 * Invite and recovery links: /auth/callback?token_hash=<hashed_token>&type=invite|recovery.
 *
 * A GET verifies nothing: link previews and mail scanners fetch the URL, and a
 * one-time token used up by them would leave the invitee with a dead link. The
 * person presses Continue, which POSTs the token to continueFromLink. The token
 * appears only in the form's hidden field; next.config.ts also sends
 * Referrer-Policy: no-referrer and X-Robots-Tag: noindex for this path.
 */
export default async function CallbackPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const tokenHash = typeof sp.token_hash === "string" ? sp.token_hash : "";
  const type = sp.type === "invite" || sp.type === "recovery" ? sp.type : null;
  if (!type || !TOKEN_HASH_RE.test(tokenHash)) redirect("/login?error=link_invalid");

  return (
    <CenteredCard title={type === "invite" ? "Welcome" : "Reset your password"}>
      <p className="m-0 text-text2">Continue to set your password for TMS.</p>
      <form action={continueFromLink} className="flex flex-col [&>button]:w-full">
        <input type="hidden" name="token_hash" value={tokenHash} />
        <input type="hidden" name="type" value={type} />
        <SubmitButton>Continue</SubmitButton>
      </form>
    </CenteredCard>
  );
}
