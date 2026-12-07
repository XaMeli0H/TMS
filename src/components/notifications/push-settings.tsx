"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { removePushSubscription, saveNotificationSettings, savePushSubscription, sendTestPush } from "@/lib/actions/push";

type KindOption = { kind: string; label: string };
type Note = { tone: "ok" | "bad"; text: string } | null;

/** The VAPID public key as the bytes PushManager.subscribe wants. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const pushSupported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/**
 * Profile › Notifications: push on this device, a test, and a switch per kind.
 * The switches save at once, like the theme. Without VAPID keys on the server
 * the push part says "Push is not set up"; the bell still works.
 */
export function PushSettings({ publicKey, muted, pushEnabled, kinds }: { publicKey: string | null; muted: string[]; pushEnabled: boolean; kinds: KindOption[] }) {
  const [off, setOff] = useState<string[]>(muted);
  const [push, setPush] = useState(pushEnabled);
  const [note, setNote] = useState<Note>(null);
  const [pending, start] = useTransition();

  const saveKinds = (next: string[]) => {
    setOff(next);
    start(async () => {
      const r = await saveNotificationSettings(next, push);
      setNote(r.ok ? null : { tone: "bad", text: r.error ?? "Could not save" });
    });
  };

  const turnOn = () =>
    start(async () => {
      if (!publicKey || !pushSupported()) {
        setNote({ tone: "bad", text: "This browser cannot get push notices" });
        return;
      }
      try {
        if ((await Notification.requestPermission()) !== "granted") {
          setNote({ tone: "bad", text: "Notices are blocked for TMS in this browser's settings" });
          return;
        }
        const reg = await navigator.serviceWorker.register("/sw.js");
        await navigator.serviceWorker.ready;
        const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
        const r = await savePushSubscription(sub.toJSON(), navigator.userAgent);
        if (r.ok) setPush(true);
        setNote(r.ok ? { tone: "ok", text: "Push is on for this device" } : { tone: "bad", text: r.error ?? "Could not turn on push" });
      } catch {
        setNote({ tone: "bad", text: "Could not turn on push" });
      }
    });

  const turnOff = () =>
    start(async () => {
      try {
        const reg = pushSupported() ? await navigator.serviceWorker.getRegistration() : undefined;
        const sub = await reg?.pushManager.getSubscription();
        if (sub) {
          await removePushSubscription(sub.endpoint);
          await sub.unsubscribe();
        }
        const r = await saveNotificationSettings(off, false);
        if (r.ok) setPush(false);
        setNote(r.ok ? { tone: "ok", text: "Push is off" } : { tone: "bad", text: r.error ?? "Could not save" });
      } catch {
        setNote({ tone: "bad", text: "Could not turn off push" });
      }
    });

  const test = () =>
    start(async () => {
      const r = await sendTestPush();
      setNote(r.ok ? { tone: "ok", text: "Test sent" } : { tone: "bad", text: r.error ?? "Could not send a test" });
    });

  return (
    <div className="flex flex-col gap-3">
      {publicKey === null ? (
        <p className="m-0 text-muted">Push is not set up</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {push ? (
              <Button variant="secondary" disabled={pending} onClick={turnOff}>
                Turn off push
              </Button>
            ) : (
              <Button variant="primary" disabled={pending} onClick={turnOn}>
                Turn on push on this device
              </Button>
            )}
            {push ? (
              <Button variant="ghost" disabled={pending} onClick={test}>
                Send a test
              </Button>
            ) : null}
          </div>
          <p className="m-0 text-muted">On iPhone, add TMS to the home screen first</p>
        </>
      )}
      {note ? (
        <p role={note.tone === "bad" ? "alert" : "status"} className={note.tone === "bad" ? "m-0 text-bad" : "m-0 text-ok"}>
          {note.text}
        </p>
      ) : null}
      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="mb-1 p-0 text-muted">Notices you get</legend>
        {kinds.map((k) => (
          <Checkbox
            key={k.kind}
            label={k.label}
            checked={!off.includes(k.kind)}
            disabled={pending}
            onChange={(e) => saveKinds(e.target.checked ? off.filter((x) => x !== k.kind) : [...off, k.kind])}
          />
        ))}
      </fieldset>
    </div>
  );
}
