"use client";

import { useState } from "react";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { issueUploadLink, revokeUploadLink, type IssueLinkState } from "@/lib/actions/upload-links";
import type { RefusalOptions } from "@/lib/forms/refusal";
import { FORM_STATE_REFUSAL } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";
import { FormAlert } from "./form-state";

const EMPTY: IssueLinkState = {};
const ISSUE_REFUSAL: RefusalOptions<IssueLinkState> = { refused: (code) => ({ error: code }) };

/** The address a driver opens: this app's origin and /u/<token>. Built in the browser, so the token never passes through a server-made URL. */
export function driverLinkUrl(origin: string, token: string): string {
  return `${origin}/u/${token}`;
}

/**
 * The driver upload link on the load card (Phase 4, task 5), for loads
 * editors. "Copy driver upload link" issues a new link: when one stands, it
 * first says that the current link will stop working. The new address is
 * shown once (and copied when the browser allows), never again: the server
 * keeps only its hash. Revoke asks first. `linkId` is the load's unrevoked
 * link (the card writes the line about it).
 */
export function DriverLinkControls(p: { loadId: string; linkId: string | null; offers: { issue: boolean; revoke: boolean }; returnTo: string }) {
  const { loadId, linkId, offers, returnTo } = p;
  const [open, setOpen] = useState<"issue" | "revoke" | null>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  // A revoke hides the address shown after an issue: it no longer works.
  const [urlHidden, setHidden] = useState(false);
  // Issue, then close the confirmation and try to copy the new address (the field below shows it either way).
  const [issued, issueAction] = useFormAction(
    async (prev: IssueLinkState, form: FormData): Promise<IssueLinkState> => {
      const r = await issueUploadLink(prev, form);
      if (r.link) {
        setOpen(null);
        setCopied(null);
        setHidden(false);
        const u = driverLinkUrl(window.location.origin, r.link.token);
        try {
          await navigator.clipboard.writeText(u);
          setCopied("yes");
        } catch {
          setCopied("no");
        }
      }
      return r;
    },
    EMPTY,
    ISSUE_REFUSAL,
  );
  const [revoked, revokeAction] = useFormAction(
    async (prev: FormState, form: FormData): Promise<FormState> => {
      const r = await revokeUploadLink(prev, form);
      if (!r.error) {
        setOpen(null);
        setHidden(true);
      }
      return r;
    },
    {} as FormState,
    FORM_STATE_REFUSAL,
  );
  // Only after an issue in this browser (the server never sends the token again), so `window` exists.
  const url = issued.link && !urlHidden ? driverLinkUrl(window.location.origin, issued.link.token) : null;

  const hidden = (
    <>
      <input type="hidden" name="returnTo" value={returnTo} />
      <RoomIdField />
    </>
  );

  const issueForm = (label: string) => (
    <form action={issueAction} className="contents">
      <input type="hidden" name="load_id" value={loadId} />
      {hidden}
      <SubmitButton variant="secondary" size="sm">
        {label}
      </SubmitButton>
    </form>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {offers.issue ? (
          linkId ? (
            <Button size="sm" aria-expanded={open === "issue"} onClick={() => setOpen(open === "issue" ? null : "issue")}>
              Copy driver upload link
            </Button>
          ) : (
            issueForm("Copy driver upload link")
          )
        ) : null}
        {offers.revoke && linkId ? (
          <Button size="sm" variant="ghost" aria-expanded={open === "revoke"} onClick={() => setOpen(open === "revoke" ? null : "revoke")}>
            Revoke
          </Button>
        ) : null}
      </div>

      {open === "issue" ? (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-text2">A new link replaces the current one. The current link stops working.</p>
          <div className="flex gap-1.5">
            {issueForm("Make a new link")}
            <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
              Keep
            </Button>
          </div>
        </div>
      ) : null}

      {open === "revoke" && linkId ? (
        <form action={revokeAction} className="flex flex-col gap-2" aria-label="Revoke the driver upload link">
          <input type="hidden" name="link_id" value={linkId} />
          {hidden}
          <p className="m-0 text-text2">Revoke this link? The driver can no longer upload with it.</p>
          <div className="flex gap-1.5">
            <SubmitButton variant="danger" size="sm">
              Revoke
            </SubmitButton>
            <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
              Keep
            </Button>
          </div>
        </form>
      ) : null}

      <FormAlert state={issued} fields={[]} />
      <FormAlert state={revoked} fields={[]} />

      {url && issued.link ? (
        <div role="status" className="flex flex-col gap-1.5 rounded-control border border-line bg-panel p-2.5">
          <label htmlFor={`driver-link-${loadId}`} className="font-semibold">
            {copied === "yes" ? "Link copied" : "Copy this link"}
          </label>
          <input
            id={`driver-link-${loadId}`}
            readOnly
            value={url}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full min-w-0 rounded-small border border-line bg-raised px-2 py-1 font-mono text-secondary text-text"
          />
          <p className="m-0 text-secondary text-muted">
            Shown once. Send it to the driver yourself.{issued.link.replaced ? " The previous link no longer works." : ""}
          </p>
        </div>
      ) : null}
    </div>
  );
}
