// Whether the What's new dialog is shown in this page view. Module state, so it
// lives exactly as long as the loaded page: client-side navigation, a layout
// re-render after a server action or a remount never bring it back; the next
// full load starts over (and the server decides again whether anything is unread).
//
// "pending" until the dialog's first effect decides, after the first commit:
// "open" when no other dialog is open at that moment (a record dialog opened
// from the URL keeps the screen and the focus), else "closed" for this view.

export type ReleaseNotesVisibility = "pending" | "open" | "closed";

let state: ReleaseNotesVisibility = "pending";
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function visibility(): ReleaseNotesVisibility {
  return state;
}

/** The server knows nothing of the page: undecided until the client's first effect. */
export function serverVisibility(): ReleaseNotesVisibility {
  return "pending";
}

/** Decides once per page view: open unless another dialog is open already. */
export function decide(doc: Document): void {
  if (state !== "pending") return;
  state = doc.querySelector("dialog[open]") ? "closed" : "open";
  emit();
}

/** Hidden for the rest of this page view (Escape, the close control, or marked as read). */
export function hide(): void {
  if (state === "closed") return;
  state = "closed";
  emit();
}

/** Tests only: a new page view. */
export function resetForTests(): void {
  state = "pending";
  listeners.clear();
}
