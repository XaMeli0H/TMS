"use client";

import { useEffect, useRef } from "react";
import { TURNSTILE_SCRIPT_URL } from "@/lib/captcha/turnstile";

/**
 * Cloudflare Turnstile on a public form (sign-in, "Forgot password"). Rendered
 * only when the page got a site key (both keys set, src/lib/captcha/check.ts);
 * otherwise the form has no widget and loads no script.
 *
 * Explicit render of Cloudflare's own script, loaded once per page and only by
 * this component. The widget's mode (managed) is the widget's setting in the
 * Cloudflare dashboard. It writes its token into a hidden `cf-turnstile-response`
 * field inside its box, so the token travels with the form. Tokens are single
 * use: a new `resetKey` (the form's answer after a failed submit) asks for a
 * new one. The theme follows the app's (`<html data-theme>`, else the system).
 * Narrower than 300px (a phone): the compact widget, so nothing scrolls sideways.
 */
export type CaptchaStatus = "waiting" | "ready" | "error";

type RenderOptions = {
  sitekey: string;
  theme: "auto" | "light" | "dark";
  size: "flexible" | "compact";
  language: string;
  callback: (token: string) => void;
  "expired-callback": () => void;
  "timeout-callback": () => void;
  "error-callback": (code: string) => boolean | void;
};
type TurnstileApi = {
  render: (el: HTMLElement, options: RenderOptions) => string | undefined;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

/** Cloudflare's script, added once; a failed load may be retried by the next mount. */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile_missing")));
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("turnstile_script"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

function appTheme(): "auto" | "light" | "dark" {
  const t = document.documentElement.dataset.theme;
  return t === "light" || t === "dark" ? t : "auto";
}

export function TurnstileWidget({ siteKey, resetKey, onStatus }: { siteKey: string; resetKey: unknown; onStatus: (status: CaptchaStatus) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<{ api: TurnstileApi; id: string } | null>(null);
  const report = useRef(onStatus);
  useEffect(() => {
    report.current = onStatus;
  }, [onStatus]);

  useEffect(() => {
    let cancelled = false;
    report.current("waiting");
    loadTurnstile()
      .then((api) => {
        const el = box.current;
        if (cancelled || !el) return;
        const id = api.render(el, {
          sitekey: siteKey,
          theme: appTheme(),
          size: el.clientWidth < 300 ? "compact" : "flexible",
          language: "en",
          callback: () => report.current("ready"),
          "expired-callback": () => report.current("waiting"),
          "timeout-callback": () => report.current("waiting"),
          "error-callback": () => {
            report.current("error");
            // Handled here: Cloudflare's own retry still runs, and its success calls `callback`.
            return true;
          },
        });
        if (id) widget.current = { api, id };
        else report.current("error");
      })
      .catch(() => {
        if (!cancelled) report.current("error");
      });
    return () => {
      cancelled = true;
      if (widget.current) widget.current.api.remove(widget.current.id);
      widget.current = null;
    };
  }, [siteKey]);

  // A new answer from the server: the token it carried is spent, ask for a new one.
  const firstKey = useRef(resetKey);
  useEffect(() => {
    if (resetKey === firstKey.current) return;
    firstKey.current = resetKey;
    if (!widget.current) return;
    widget.current.api.reset(widget.current.id);
    report.current("waiting");
  }, [resetKey]);

  return <div ref={box} className="min-h-[65px] w-full max-w-full overflow-hidden" data-testid="captcha" />;
}

/** The line under the submit button while the check is not finished (its id goes into the button's aria-describedby). */
export function captchaNote(status: CaptchaStatus): string | null {
  if (status === "waiting") return "Finish the security check above to continue.";
  if (status === "error") return "The security check could not load. Reload the page and try again.";
  return null;
}
