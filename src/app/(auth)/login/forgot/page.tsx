import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { CenteredCard } from "@/components/shell/centered-card";
import { FORGOT_ADMIN_TEXT } from "@/lib/auth/forgot";
import { captchaSiteKey } from "@/lib/captcha/check";
import { emailConfigured } from "@/lib/email/send";
import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: "Forgot password · TMS" };

/**
 * "Forgot password": one field and one button when the server can email
 * (RESEND_API_KEY and EMAIL_FROM set); otherwise only the line that an
 * administrator resets access, and nothing can be sent from here.
 */
export default async function ForgotPasswordPage() {
  // Read at request time: whether email is set up is the deployment's, not the build's.
  await connection();
  const ready = emailConfigured();
  return (
    <CenteredCard title="Forgot password">
      {ready ? <ForgotForm captchaSiteKey={captchaSiteKey()} /> : <p className="m-0 text-text2">{FORGOT_ADMIN_TEXT}</p>}
      <p className="m-0 text-center">
        <Link href="/login" className="text-secondary text-muted underline underline-offset-2 hover:text-text">
          Back to sign in
        </Link>
      </p>
    </CenteredCard>
  );
}
