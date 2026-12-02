"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { buttonClass } from "@/components/ui/button";
import { saveTableSettings } from "@/lib/actions/table-prefs";

/**
 * Hides or shows the loose-trailers block under the fleet board. Saved per user;
 * a failed save leaves the old choice, which the refreshed page shows.
 */
export function TrailersToggle({ shown }: { shown: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      aria-pressed={shown}
      disabled={pending}
      onClick={() =>
        start(async () => {
          await saveTableSettings("fleet", { showTrailers: !shown }).catch(() => ({ ok: false }));
          router.refresh();
        })
      }
      className={buttonClass("secondary", "sm")}
    >
      {shown ? "Hide trailers" : "Show trailers"}
    </button>
  );
}
