"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { useRoomId } from "@/components/shell/room-scope";
import { Button, buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { errorCode } from "@/lib/actions/action-error";
import { refreshTruckPhotoAction, requestTruckPhotoAction } from "@/lib/actions/truck-photo";
import { errorMessage } from "@/lib/errors/messages";
import { StillDialog } from "./still-dialog";

/** After this long without a photo the request reads as stale and may be asked again. */
const STALE_MIN = 30;
/** While the card is open and a request waits, the card checks this often, for at most POLL_FOR_MS. */
const POLL_EVERY_MS = 20_000;
const POLL_FOR_MS = 10 * 60_000;

export interface CameraPanelProps {
  truckId: string;
  /** The still's address and caption, or null without a usable one. */
  still: { href: string; caption: string } | null;
  /** Samsara's web app and the room's saved Video Library link; null for the simulator. */
  samsara: { webUrl: string | null; videoLibraryUrl: string | null } | null;
  /** dispatch:edit and a truck whose camera can take a request. */
  canRequest: boolean;
  /** dispatch:edit: the card checks a waiting request; a viewer only sees it. */
  dispatchEdit: boolean;
  /** The truck's open request, read with the card. */
  requestedAt: string | null;
  /** The server's "now" the card was drawn at. */
  nowMs: number;
}

/**
 * The unit card's "Camera" section (colleague point 16): the last road camera still as wide as
 * the card (16:9, at most 420px on a wide phone sheet) with a corner mark, opening full size on
 * a click; "Open Samsara" and "Request video" links, and "Request new photo". A picture the
 * image route refuses (its 404) or the browser cannot show drops the picture, never a broken
 * image; the refusal is remembered for this address only (a newer still's address carries its
 * time). A request the provider refused, or answered with nothing newer than the still shown,
 * shows the reason and frees the button. Without anything
 * to show, no section.
 */
export function CameraPanel(p: CameraPanelProps): ReactNode {
  const router = useRouter();
  const roomId = useRoomId();
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  // What this card asked for itself, until the server's reading (it was drawn with `base`) moves on.
  const [local, setLocal] = useState<{ at: string; base: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The provider refused a request: the reason (a message code) stays until the next press, and the server's
  // reading it was about (`dropped`) no longer counts as waiting, so the button is free at once.
  const [refusal, setRefusal] = useState<string | null>(null);
  const [dropped, setDropped] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // The card's clock: the server's "now" moved on by the time spent on the page.
  const [openedAt] = useState(() => Date.now());
  const [clientNow, setClientNow] = useState<number | null>(null);
  const nowMs = p.nowMs + (clientNow === null ? 0 : Math.max(0, clientNow - openedAt));

  // Once the server's reading moves on from `base`, it is the truth (the request shows up, or the photo
  // came in and no request is open), so this card's own record is dropped.
  if (local && local.base !== p.requestedAt) setLocal(null);
  const serverAt = p.requestedAt !== null && p.requestedAt === dropped ? null : p.requestedAt;
  const requestedAt = local && local.base === p.requestedAt ? local.at : serverAt;
  const ageMin = requestedAt ? Math.max(0, Math.floor((nowMs - Date.parse(requestedAt)) / 60000)) : null;
  const waiting = ageMin !== null && ageMin < STALE_MIN;
  const stale = ageMin !== null && !waiting;

  // While a request waits, keep its age current.
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => setClientNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, [waiting]);

  // While a request waits, ask every 20 s whether the photo is in, for at most 10 minutes.
  const polling = waiting && p.dispatchEdit;
  useEffect(() => {
    if (!polling) return;
    let stopped = false;
    let calls = 0;
    const id = setInterval(async () => {
      calls += 1;
      if (calls >= POLL_FOR_MS / POLL_EVERY_MS) clearInterval(id);
      try {
        const r = await refreshTruckPhotoAction(roomId, p.truckId);
        if (stopped) return;
        if (r.state !== "pending") clearInterval(id);
        if (r.state === "fulfilled") {
          setLocal(null);
          router.refresh();
        }
        if (r.state === "no_footage" || r.state === "upload_failed" || r.state === "no_newer") {
          setRefusal(`photo_${r.state}`);
          setDropped(p.requestedAt);
          setLocal(null);
          router.refresh();
        }
      } catch {
        // A failed check is tried again on the next beat.
      }
    }, POLL_EVERY_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [polling, requestedAt, p.requestedAt, roomId, p.truckId, router]);

  const still = p.still && failed !== p.still.href ? p.still : null;
  const links = p.samsara;
  if (!still && !links && !p.canRequest && ageMin === null) return null;

  function request() {
    setError(null);
    setRefusal(null);
    start(async () => {
      try {
        const r = await requestTruckPhotoAction(roomId, p.truckId);
        if (!r.ok) {
          setError(errorMessage(r.error));
          return;
        }
        setLocal({ at: new Date(nowMs).toISOString(), base: p.requestedAt });
        router.refresh();
      } catch (e) {
        setError(errorMessage(errorCode(e)));
      }
    });
  }

  return (
    <DetailSection title="Camera">
      <div data-unit-still className="flex flex-col gap-2">
        {still ? (
          <>
            <button
              type="button"
              aria-label="Show the road camera still full size"
              onClick={() => setOpen(true)}
              className="relative block w-full max-w-[420px] cursor-zoom-in rounded-md"
            >
              {/*
                unoptimized: the image optimizer must never fetch the guarded route.
                width and height only give the 16:9 shape; the classes make the picture as wide as the card.
              */}
              <Image
                src={still.href}
                alt="Road camera still"
                width={160}
                height={90}
                loading="eager"
                unoptimized
                onError={() => setFailed(still.href)}
                className="block aspect-video h-auto w-full rounded-md border border-line object-cover"
              />
              <span aria-hidden="true" className="absolute right-1.5 bottom-1.5 inline-flex size-6 items-center justify-center rounded-control border border-line bg-bg text-text2">
                <Icon name="expand" className="size-3.5" />
              </span>
            </button>
            <span className="num text-secondary text-muted">{still.caption}</span>
            <StillDialog open={open} href={still.href} caption={still.caption} onClose={() => setOpen(false)} />
          </>
        ) : null}
        {links || p.canRequest ? (
          <div className="flex flex-wrap items-center gap-2">
            {links?.webUrl ? (
              <a href={links.webUrl} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "sm")}>
                Open Samsara
              </a>
            ) : null}
            {links?.videoLibraryUrl ? (
              <a href={links.videoLibraryUrl} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "sm")}>
                Request video
              </a>
            ) : null}
            {p.canRequest ? (
              <Button variant="secondary" size="sm" disabled={pending || waiting} onClick={request}>
                Request new photo
              </Button>
            ) : null}
          </div>
        ) : null}
        {waiting ? <span className="num text-secondary text-muted">{`Photo requested · ${ageMin} min`}</span> : null}
        {stale ? <span className="text-secondary text-warn">No photo yet. The truck may be offline.</span> : null}
        {refusal ? (
          <p role="status" className="m-0 text-secondary text-warn">
            {errorMessage(refusal)}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="m-0 text-secondary font-semibold text-bad">
            {error}
          </p>
        ) : null}
      </div>
    </DetailSection>
  );
}
