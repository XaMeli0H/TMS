"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Pill } from "@/components/ui/pill";
import { LOAD_DIALOG_PARAMS } from "@/lib/loads/urls";
import { LIVE_REFRESH_EVENT } from "./events";

const subscribe = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

/**
 * Re-reads the page (router.refresh: server data only, client state and the
 * map's view kept) every `everyMs` while the tab is visible and online, and
 * at once on returning to a tab whose data is older than that. Paused while
 * a load dialog is open (its URL parameter), so nobody's typing is disturbed.
 * Shows an Offline pill when the browser has no network.
 */
export function AutoRefresh({ everyMs = 60_000 }: { everyMs?: number }): ReactNode {
  const router = useRouter();
  const params = useSearchParams();
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
  const dialogOpen = LOAD_DIALOG_PARAMS.some((k) => params.has(k));
  const last = useRef(0);

  useEffect(() => {
    last.current = Date.now();
  }, []);

  useEffect(() => {
    if (dialogOpen) return;
    const tick = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      if (document.querySelector("dialog[open]")) return;
      last.current = Date.now();
      router.refresh();
      // The map retries a failed base map on a tick (its 5-minute back-off).
      window.dispatchEvent(new Event(LIVE_REFRESH_EVENT));
    };
    const id = window.setInterval(tick, everyMs);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - last.current >= everyMs) tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [router, everyMs, dialogOpen]);

  return online ? null : (
    <span role="status">
      <Pill tone="warn">Offline</Pill>
    </span>
  );
}
