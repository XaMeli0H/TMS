"use client";

import { unstable_rethrow } from "next/navigation";
import { startTransition, useState, type FormEvent } from "react";
import { RoomIdField } from "@/components/shell/room-scope";
import { useFormAction } from "@/components/ui/use-form-action";
import { numberedRefusal } from "@/lib/forms/refusal";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { errorCode } from "@/lib/actions/action-error";
import { removeTelematicsToken, saveTelematicsConnection } from "@/lib/actions/telematics";
import { errorMessage } from "@/lib/errors/messages";
import type { FormState } from "@/lib/masterdata/form";
import { REGIONS, type Region } from "@/lib/telematics/settings";
import { PROVIDERS, type TelematicsProvider } from "@/lib/telematics/types";
import { useReportDraft } from "./connection-draft";

type State = (FormState & { round: number }) | undefined;

/** Numbered results, so a repeated outcome (Saved twice) still renders as new. */
function numbered(action: (prev: FormState, form: FormData) => Promise<FormState>) {
  return async (prev: State, form: FormData): Promise<State> => {
    const round = (prev?.round ?? 0) + 1;
    try {
      return { ...(await action({}, form)), round };
    } catch (e) {
      unstable_rethrow(e);
      return { error: errorCode(e), round };
    }
  };
}

const save = numbered(saveTelematicsConnection);
const removeToken = numbered(removeTelematicsToken);

export interface ConnectionFormProps {
  provider: TelematicsProvider | null;
  /** The region shown back from the stored base URL; "custom" for a value outside the list. */
  region: Region | "custom";
  isEnabled: boolean;
  /** "Add new vehicles automatically" as saved. */
  autoImport?: boolean;
  /** The saved Samsara Video Library link, or null. */
  videoLibraryUrl?: string | null;
  /** The line under it while it is saved on (autoImportStatus), or null. */
  autoImportStatus?: { tone: "ok" | "bad" | "idle"; text: string } | null;
  /** connectionVersion of the room and the row the page showed. */
  version: string;
  /** Whether a token is saved; null when that could not be checked. */
  hasToken: boolean | null;
  canEdit: boolean;
}

/**
 * Provider, region, token, Enabled and (Samsara) "Add new vehicles
 * automatically". The token field is a password input that is always empty: a
 * saved token is never sent to the browser, only whether one exists. Empty
 * keeps the saved token. The automatic import's checkbox is shown only to
 * those who can edit; its status line to everyone while it is on.
 */
export function ConnectionForm({
  provider,
  region,
  isEnabled,
  autoImport = false,
  autoImportStatus = null,
  videoLibraryUrl = null,
  version,
  hasToken,
  canEdit,
}: ConnectionFormProps) {
  const [state, action, pending] = useFormAction(save, undefined, numberedRefusal<State>());
  const [removeState, removeAction] = useFormAction(removeToken, undefined, numberedRefusal<State>());
  const [prov, setProv] = useState<TelematicsProvider>(provider ?? "samsara");
  const [reg, setReg] = useState<string>(region);
  const [enabled, setEnabled] = useState(isEnabled);
  // A change of the saved Enabled from outside this form (Remove token turns Samsara off) reaches the checkbox.
  const [shownEnabled, setShownEnabled] = useState(isEnabled);
  if (shownEnabled !== isEnabled) {
    setShownEnabled(isEnabled);
    setEnabled(isEnabled);
  }
  const [auto, setAuto] = useState(autoImport);
  const [shownAuto, setShownAuto] = useState(autoImport);
  if (shownAuto !== autoImport) {
    setShownAuto(autoImport);
    setAuto(autoImport);
  }
  const [video, setVideo] = useState(videoLibraryUrl ?? "");
  const [shownVideo, setShownVideo] = useState(videoLibraryUrl);
  if (shownVideo !== videoLibraryUrl) {
    setShownVideo(videoLibraryUrl);
    setVideo(videoLibraryUrl ?? "");
  }
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [tokenTyped, setTokenTyped] = useState(false);
  // Unsaved changes: what the form shows differs from what the page was given (the saved row), or a token is typed.
  useReportDraft(
    prov !== (provider ?? "samsara") || (prov === "samsara" && reg !== region) || enabled !== isEnabled || (prov === "samsara" && auto !== autoImport) ||
      (prov === "samsara" && video.trim() !== (videoLibraryUrl ?? "")) ||
      tokenTyped,
  );
  const fe = state?.fieldErrors ?? {};
  const general = state?.error ? errorMessage(state.error) : undefined;
  const readOnly = !canEdit;

  // Submitted by hand, not as a form action: React's automatic reset would put the
  // controlled selects back to their first option. The token field is emptied here
  // instead, right after its value is read, whatever the outcome.
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const token = e.currentTarget.elements.namedItem("token");
    if (token instanceof HTMLInputElement) token.value = "";
    setTokenTyped(false);
    startTransition(() => action(fd));
  }

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={onSubmit} className="flex flex-col gap-3" aria-label="Connection">
        <RoomIdField />
        <input type="hidden" name="version" value={version} />
        {general ? (
          <p role="alert" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
            {general}
          </p>
        ) : null}
        <Field label="Provider" name="provider" error={fe.provider ? errorMessage(fe.provider) : undefined}>
          <Select
            name="provider"
            value={prov}
            onChange={(e) => {
              setProv(e.target.value as TelematicsProvider);
              // The remove-token prompt is about Samsara's token: switching away closes it.
              if (e.target.value !== "samsara") setConfirmRemove(false);
            }}
            disabled={readOnly}
          >
            {PROVIDERS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
        </Field>
        {prov === "samsara" ? (
          <>
            <Field
              label="Region"
              name="region"
              hint={reg === "custom" ? "The saved address is not one of the listed regions. Choose a region to save." : undefined}
              error={fe.region ? errorMessage(fe.region) : undefined}
            >
              <Select name="region" value={reg} onChange={(e) => setReg(e.target.value)} disabled={readOnly}>
                {reg === "custom" ? (
                  <option value="custom" disabled>
                    Custom
                  </option>
                ) : null}
                {REGIONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="API token" name="token" hint="Use a read-only token from Samsara Settings → API tokens." error={fe.token ? errorMessage(fe.token) : undefined}>
              <Input
                type="password"
                name="token"
                autoComplete="off"
                data-1p-ignore=""
                data-lpignore="true"
                data-bwignore=""
                spellCheck={false}
                defaultValue=""
                maxLength={512}
                disabled={readOnly}
                onChange={(e) => setTokenTyped(e.target.value !== "")}
              />
            </Field>
            {hasToken === true ? (
              <p className="m-0 text-secondary text-muted">{readOnly ? "A token is saved." : "A token is saved. Paste a new one to replace it."}</p>
            ) : hasToken === false ? (
              <p className="m-0 text-secondary text-muted">No token is saved yet.</p>
            ) : (
              <p className="m-0 text-secondary text-warn">Could not check whether a token is saved.</p>
            )}
            <Field
              label="Video library link"
              name="video_library_url"
              hint="Optional. Open Video Library in Samsara and copy the address. The unit card's Request video opens it."
              error={fe.video_library_url ? errorMessage(fe.video_library_url) : undefined}
            >
              <Input
                type="url"
                name="video_library_url"
                inputMode="url"
                spellCheck={false}
                maxLength={500}
                placeholder="https://cloud.samsara.com/..."
                value={video}
                onChange={(e) => setVideo(e.target.value)}
                disabled={readOnly}
              />
            </Field>
          </>
        ) : (
          <p className="m-0 text-secondary text-muted">The simulator moves your own trucks along their loads. It needs no token and calls no outside service.</p>
        )}
        <Checkbox name="is_enabled" label="Enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={readOnly} />
        {prov === "samsara" && canEdit ? (
          <div className="flex flex-col gap-1">
            <Checkbox name="auto_import" label="Add new vehicles automatically" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            <p className="m-0 text-secondary text-muted">New vehicles from the provider become trucks within about 15 minutes. Vehicles removed there stay here.</p>
            {fe.auto_import ? (
              <p role="alert" className="m-0 text-secondary text-bad">
                {errorMessage(fe.auto_import)}
              </p>
            ) : null}
          </div>
        ) : null}
        {prov === "samsara" && autoImportStatus ? (
          <p data-testid="auto-import-status" className={`m-0 text-secondary ${autoImportStatus.tone === "bad" ? "text-bad" : autoImportStatus.tone === "ok" ? "text-text2" : "text-muted"}`}>
            {canEdit ? autoImportStatus.text : `New vehicles are added automatically. ${autoImportStatus.text}`}
          </p>
        ) : null}
        {readOnly ? (
          <p className="m-0 text-secondary text-muted">You can view these settings. Ask an admin to change them.</p>
        ) : (
          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" disabled={pending} aria-busy={pending || undefined}>
              {pending ? <Spinner label="Saving" /> : null}
              Save
            </Button>
            {state?.saved && !state.error && !pending ? (
              <span role="status" className="text-secondary text-ok">
                Saved
              </span>
            ) : null}
          </div>
        )}
      </form>

      {canEdit && hasToken === true && provider !== null ? (
        <form action={removeAction} className="flex flex-wrap items-center gap-2" aria-label="Remove token">
          <RoomIdField />
          <input type="hidden" name="version" value={version} />
          {confirmRemove ? (
            <>
              <span className="text-secondary text-text2">
                {/* Only a saved Samsara connection is turned off by the removal (fix round 1, ruling 3). */}
                {provider === "samsara" ? "Remove the saved token? Samsara will be turned off until a new one is pasted." : "Remove the saved token?"}
              </span>
              <SubmitButton variant="danger" size="sm">
                Remove token
              </SubmitButton>
              <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(true)}>
              Remove saved token
            </Button>
          )}
          {removeState?.error ? (
            <span role="alert" className="text-secondary text-bad">
              {errorMessage(removeState.error)}
            </span>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
