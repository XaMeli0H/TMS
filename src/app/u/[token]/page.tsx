import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { driverPage } from "@/lib/documents/driver-upload";
import { errorMessage } from "@/lib/errors/messages";
import { clientIp } from "@/lib/platform/login-limit";
import { DriverUploadForm, LINK_INACTIVE } from "./driver-upload-form";

export const metadata: Metadata = {
  title: "Send papers",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

/** One column for a phone: no app shell, no session, large type. */
function Frame({ children }: { children: ReactNode }) {
  return (
    // A phone: clear of the notch and the home indicator (the root layout's viewport-fit=cover).
    <main className="min-h-dvh bg-panel px-4 py-6 max-md:pt-[max(24px,env(safe-area-inset-top))] max-md:pr-[max(16px,env(safe-area-inset-right))] max-md:pb-[max(24px,env(safe-area-inset-bottom))] max-md:pl-[max(16px,env(safe-area-inset-left))]">
      <div className="mx-auto flex w-full max-w-[440px] flex-col gap-5">{children}</div>
    </main>
  );
}

/**
 * The driver upload link (Phase 4, task 5): /u/<token>, reached without a
 * session (src/lib/auth/public-paths.ts). The request is counted by the
 * limiter and the token checked before anything is shown
 * (src/lib/documents/driver-upload.ts, driverPage). A live link shows the
 * carrier, the load number and the pickup and delivery cities, and nothing
 * else of the load; an unknown, expired, revoked, full or closed link shows
 * one sentence. Never cached, indexed or sent on as a referrer (metadata here,
 * next.config.ts headers).
 */
export default async function DriverUploadPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const answer = await driverPage(token, clientIp(await headers()));

  if (!answer.ok) {
    return (
      <Frame>
        <p role="alert" className="m-0 text-[17px] text-text">
          {answer.code === "link_inactive" ? LINK_INACTIVE : errorMessage(answer.code)}
        </p>
      </Frame>
    );
  }
  const v = answer.view;
  return (
    <Frame>
      <header className="flex flex-col gap-1">
        <div className="text-[15px] font-bold text-text2">{v.carrier}</div>
        <h1 className="m-0 text-[24px] font-[650] tracking-[-.015em]">Load {v.loadNumber}</h1>
        {v.pickup || v.delivery ? (
          <p className="m-0 break-words text-[17px] text-text2">
            {v.pickup ?? "—"} to {v.delivery ?? "—"}
          </p>
        ) : null}
      </header>
      <DriverUploadForm token={token} />
    </Frame>
  );
}
