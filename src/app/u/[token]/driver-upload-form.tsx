"use client";

import { useRef, useState } from "react";
import { cx } from "@/components/ui/cx";
import { PhoneFilePicker } from "@/components/ui/phone-file-picker";
import { putFile } from "@/components/loads/upload-put";
import { isDriverCode, parseDriverStart, type DriverCode, type DriverKind } from "@/lib/documents/driver-rules";
import { ACCEPT_ATTRIBUTE } from "@/lib/documents/file-check";
import { DRIVER_DOCUMENT_KINDS, KIND_LABELS } from "@/lib/documents/kinds";
import { errorMessage } from "@/lib/errors/messages";

/** The sentence the page shows for every dead link (the design's). */
export const LINK_INACTIVE = errorMessage("link_inactive");

type Status = "waiting" | "uploading" | "checking" | "received" | "failed";
type Item = { key: string; name: string; status: Status; progress: number; error: DriverCode | null };

/** A route's answer as a code: its own `error` when it is one of ours, upload_failed for anything else (a proxy's HTML, a network error). */
async function post(url: string, body: unknown): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; code: DriverCode }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store", referrerPolicy: "no-referrer" });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.ok && data) return { ok: true, data };
    return { ok: false, code: isDriverCode(data?.error) ? data.error : "upload_failed" };
  } catch {
    return { ok: false, code: "upload_failed" };
  }
}

/**
 * The driver's upload form on /u/<token> (Phase 4, task 5): a kind, one or
 * more files (the phone offers its camera), then each file in turn: the server
 * signs an upload (start), the browser PUTs the file straight to storage with
 * progress, the server checks the stored bytes and files it (confirm). Each
 * file shows its own progress and result; when all are in, "Received". A dead
 * link turns the page into the one sentence; when it dies mid-batch (the link
 * filled up) after some files arrived, the list stays with each file's status
 * and the sentence goes under it.
 */
export function DriverUploadForm({ token }: { token: string }) {
  const [kind, setKind] = useState<DriverKind | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [dead, setDead] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const base = `/api/u/${encodeURIComponent(token)}`;

  const update = (key: string, patch: Partial<Item>) => setItems((list) => list.map((it) => (it.key === key ? { ...it, ...patch } : it)));

  /** One file through start, PUT and confirm; false when the link died on the way (that file is then not sent, with no message of its own). */
  async function send(file: File, key: string, k: DriverKind): Promise<boolean> {
    const fail = (code: DriverCode) => {
      update(key, { status: "failed", error: code === "link_inactive" ? null : code });
      return code !== "link_inactive";
    };
    const local = parseDriverStart({ kind: k, name: file.name, size: file.size });
    if (!local.ok) return fail(local.code);
    update(key, { status: "uploading", progress: 0 });
    const started = await post(`${base}/start`, { kind: k, name: file.name, size: file.size });
    if (!started.ok) return fail(started.code);
    const up = started.data.upload as { url?: unknown; file?: unknown; contentType?: unknown } | undefined;
    if (!up || typeof up.url !== "string" || typeof up.file !== "string" || typeof up.contentType !== "string") return fail("upload_failed");
    const put = await putFile(up.url, file, up.contentType, (p) => update(key, { progress: p }));
    if (!put) return fail("upload_failed");
    update(key, { status: "checking", progress: 100 });
    const confirmed = await post(`${base}/confirm`, { kind: k, name: file.name, file: up.file });
    if (!confirmed.ok) return fail(confirmed.code);
    update(key, { status: "received", error: null });
    return true;
  }

  async function onSend() {
    setProblem(null);
    const files = [...(input.current?.files ?? [])];
    if (!kind) return setProblem(errorMessage("document_kind_required"));
    if (files.length === 0) return setProblem("Choose a file or take a photo.");
    const batch = files.map((f, i): Item => ({ key: `${Date.now()}-${i}`, name: f.name || "Photo", status: "waiting", progress: 0, error: null }));
    setItems(batch);
    setBusy(true);
    try {
      for (let i = 0; i < files.length; i++) {
        const alive = await send(files[i], batch[i].key, kind);
        if (!alive) {
          // The files not tried yet were not taken either.
          const rest = new Set(batch.slice(i + 1).map((b) => b.key));
          setItems((list) => list.map((it) => (rest.has(it.key) ? { ...it, status: "failed", error: null } : it)));
          setDead(true);
          return;
        }
      }
    } finally {
      setBusy(false);
    }
  }

  function again() {
    setItems([]);
    setKind(null);
    setProblem(null);
    if (input.current) input.current.value = "";
  }

  // A dead link with nothing received in this batch: the page is the one sentence.
  // With some files received (the link filled mid-batch), the list stays and the sentence goes under it.
  const someIn = items.some((it) => it.status === "received");
  if (dead && !someIn) {
    return (
      <p role="alert" className="m-0 text-[17px] text-text">
        {LINK_INACTIVE}
      </p>
    );
  }

  const finished = !busy && items.length > 0;
  const allIn = finished && items.every((it) => it.status === "received");

  return (
    <div className="flex flex-col gap-5">
      {allIn ? (
        <div role="status" className="flex flex-col gap-1">
          <h2 className="m-0 text-[22px] font-[650] text-ok">Received</h2>
          <p className="m-0 text-text2">{items.length === 1 ? "Your file reached the office." : `All ${items.length} files reached the office.`}</p>
        </div>
      ) : null}

      {!finished && !dead ? (
        <>
          <fieldset className="m-0 flex flex-col gap-2 border-0 p-0" disabled={busy}>
            <legend className="mb-2 text-[17px] font-[650]">What are you sending?</legend>
            <div className="grid grid-cols-2 gap-2">
              {DRIVER_DOCUMENT_KINDS.map((k) => (
                <label
                  key={k}
                  className={cx(
                    "flex min-h-14 cursor-pointer items-center justify-center rounded-control border px-3 text-center text-[17px] font-[600] max-md:has-[:focus-visible]:outline-2 max-md:has-[:focus-visible]:outline-offset-2 max-md:has-[:focus-visible]:outline-selbar",
                    kind === k ? "border-btn-bg bg-btn-bg text-btn-fg" : "border-line bg-raised text-text",
                  )}
                >
                  <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="sr-only" />
                  {KIND_LABELS[k]}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-col gap-2">
            <label htmlFor="driver-files" className="text-[17px] font-[650]">
              Files
            </label>
            <input
              ref={input}
              id="driver-files"
              type="file"
              multiple
              accept={ACCEPT_ATTRIBUTE}
              disabled={busy}
              className="min-h-14 w-full min-w-0 rounded-control border border-line bg-raised p-3 text-[16px] text-text file:mr-3 file:rounded-small file:border file:border-line file:bg-panel file:px-3 file:py-2 file:text-[16px] file:text-text max-md:hidden"
            />
            {/* A phone: Take photo opens the camera, Choose files the library or files; each photo adds to the list. */}
            <PhoneFilePicker target={input} accept={ACCEPT_ATTRIBUTE} multiple disabled={busy} large />
            <p className="m-0 text-secondary text-muted">Take a photo or choose files. PDF, JPEG, PNG, HEIC or TIFF, up to 25 MB each.</p>
          </div>

          {problem ? (
            <p role="alert" className="m-0 text-bad">
              {problem}
            </p>
          ) : null}

          <button
            type="button"
            onClick={onSend}
            disabled={busy}
            className="min-h-14 w-full rounded-control border border-btn-bg bg-btn-bg px-4 text-[18px] font-[650] text-btn-fg disabled:opacity-60"
          >
            {busy ? "Sending" : "Send"}
          </button>
        </>
      ) : null}

      {items.length > 0 ? (
        <ul aria-label="Files" className="m-0 flex list-none flex-col gap-3 p-0">
          {items.map((it) => (
            <li key={it.key} className="flex flex-col gap-1.5 rounded-control border border-line bg-raised p-3">
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0 break-words">{it.name}</span>
                <span className={cx("flex-none font-[600]", it.status === "received" ? "text-ok" : it.status === "failed" ? "text-bad" : "text-muted")}>
                  {it.status === "waiting" ? "Waiting" : it.status === "uploading" ? `${it.progress}%` : it.status === "checking" ? "Checking" : it.status === "received" ? "Received" : "Not sent"}
                </span>
              </div>
              {it.status === "uploading" || it.status === "checking" ? (
                <div role="progressbar" aria-label={`Upload of ${it.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={it.progress} className="h-2 overflow-hidden rounded-pill bg-line">
                  <div className="h-full bg-btn-bg" style={{ width: `${it.progress}%` }} />
                </div>
              ) : null}
              {it.error ? <p className="m-0 text-secondary text-bad">{errorMessage(it.error)}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {dead ? (
        <div role="alert" className="flex flex-col gap-1">
          <p className="m-0 text-[17px] text-text">{LINK_INACTIVE}</p>
          <p className="m-0 text-text2">Files marked Not sent did not reach the office.</p>
        </div>
      ) : null}

      {finished && !dead ? (
        <button type="button" onClick={again} className="min-h-14 w-full rounded-control border border-line bg-raised px-4 text-[18px] font-[650] text-text">
          {allIn ? "Send more" : "Try again"}
        </button>
      ) : null}
    </div>
  );
}
