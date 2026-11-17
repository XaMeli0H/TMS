"use client";

// A phone's way to fill a file input (docs/mobile.md): "Take photo" (the camera, `capture`) and
// "Choose file" (the phone's own picker: library or files) as two full-size buttons, and the chosen
// files listed with Remove. The form keeps reading its own <input type="file"> (`target`): the
// picker puts its files there, so the form's code is the same on every width. Rendered on a phone
// only (useIsPhone, after hydration: its buttons do nothing before it anyway), so a desktop page has
// no second file input and no "Choose file" label at all; the caller hides its own input on a phone
// (`max-md:hidden`) and keeps it as it was on a desktop. Several files gather in the target when it is `multiple` (each photo adds one);
// otherwise the last one chosen replaces the one before. Where the browser cannot build a file
// list (no DataTransfer), the chosen list replaces the target's and Remove is not offered.

import { useEffect, useId, useState, type ChangeEvent, type RefObject } from "react";
import { buttonClass } from "./button";
import { cx } from "./cx";
import { Icon } from "./icon";
import { useIsPhone } from "./phone-sheet";

/** "1.2 MB", "340 KB": a chosen file's size. */
export function fileSizeText(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

/** The target's new files: `added` after `current` for a multiple input, else `added` alone. */
export function mergeFiles(current: readonly File[], added: readonly File[], multiple: boolean): File[] {
  return multiple ? [...current, ...added] : added.slice(-1);
}

function canBuildLists(): boolean {
  try {
    return typeof DataTransfer === "function" && new DataTransfer().files !== undefined;
  } catch {
    return false;
  }
}

/** Puts `files` into the input; false when the browser cannot build a file list. */
function setFiles(input: HTMLInputElement, files: readonly File[]): boolean {
  if (!canBuildLists()) return false;
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  input.files = dt.files;
  return true;
}

/** Puts `files` into the input; without DataTransfer the picked list itself goes in (it replaces what was there). */
function putFiles(input: HTMLInputElement, files: readonly File[], picked: FileList | null): void {
  if (!setFiles(input, files) && picked) input.files = picked;
}

/** The picker's own input is emptied after each pick, so the same photo can be taken or chosen again. */
function clear(input: HTMLInputElement): void {
  input.value = "";
}

export function PhoneFilePicker({
  target,
  accept,
  multiple = false,
  disabled = false,
  large = false,
  photoLabel = "Take photo",
  fileLabel,
}: {
  /** The form's own file input: what the form reads. */
  target: RefObject<HTMLInputElement | null>;
  /** The file kinds the "Choose file" picker offers (the target's own `accept`). */
  accept: string;
  multiple?: boolean;
  disabled?: boolean;
  /** The driver page's larger buttons and type. */
  large?: boolean;
  photoLabel?: string;
  /** Default "Choose file" ("Choose files" for a multiple input). */
  fileLabel?: string;
}) {
  const phone = useIsPhone();
  const [chosen, setChosen] = useState<File[]>([]);
  // The list is drawn only in the browser (nothing is chosen on the server), so this never differs at hydration.
  const removable = chosen.length > 0 && canBuildLists();
  const listId = useId();

  // The list follows the target: its own change (a desktop-width pick, a test) and a form reset.
  useEffect(() => {
    const input = target.current;
    if (!input) return;
    const read = () => setChosen(Array.from(input.files ?? []));
    const form = input.form;
    const onReset = () => setTimeout(read, 0);
    input.addEventListener("change", read);
    form?.addEventListener("reset", onReset);
    return () => {
      input.removeEventListener("change", read);
      form?.removeEventListener("reset", onReset);
    };
  }, [target]);

  const add = (e: ChangeEvent<HTMLInputElement>) => {
    const input = target.current;
    const picked = Array.from(e.target.files ?? []);
    if (!input || picked.length === 0) return;
    const next = mergeFiles(Array.from(input.files ?? []), picked, multiple);
    putFiles(input, next, e.target.files);
    clear(e.target);
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const remove = (i: number) => {
    const input = target.current;
    if (!input) return;
    setFiles(
      input,
      Array.from(input.files ?? []).filter((_, k) => k !== i),
    );
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };

  if (!phone) return null;
  const size = large ? "min-h-14 text-[17px]" : "";
  const label = cx(buttonClass("secondary", "md", "relative flex-1 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-selbar"), size, disabled && "pointer-events-none opacity-60");
  return (
    <div className="flex flex-col gap-2 md:hidden">
      <div className="flex gap-2">
        <label className={label}>
          <input type="file" accept="image/*" capture="environment" disabled={disabled} onChange={add} className="sr-only" />
          <Icon name="camera" className={large ? "size-5" : undefined} />
          {photoLabel}
        </label>
        <label className={label}>
          <input type="file" accept={accept} multiple={multiple} disabled={disabled} onChange={add} className="sr-only" />
          <Icon name="upload" className={large ? "size-5" : undefined} />
          {fileLabel ?? (multiple ? "Choose files" : "Choose file")}
        </label>
      </div>
      {chosen.length > 0 ? (
        <ul id={listId} aria-label="Ready to send" className="m-0 flex list-none flex-col gap-1.5 p-0">
          {chosen.map((f, i) => (
            <li key={`${f.name}-${i}`} className={cx("flex min-h-11 items-center gap-2 rounded-control border border-line bg-raised pl-3", large && "text-[16px]")}>
              <span className="min-w-0 flex-1 truncate" title={f.name}>
                {f.name || "Photo"}
              </span>
              <span className="num flex-none text-secondary text-muted">{fileSizeText(f.size)}</span>
              {removable ? (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => remove(i)}
                  aria-label={`Remove ${f.name || "photo"}`}
                  className="inline-flex size-11 flex-none items-center justify-center rounded-control text-muted active:bg-hover disabled:opacity-60"
                >
                  <Icon name="x" />
                </button>
              ) : (
                <span className="w-3" />
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
