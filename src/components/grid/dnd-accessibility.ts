import type { Announcements, UniqueIdentifier } from "@dnd-kit/core";

/** How an item is named aloud while it is dragged: a unit number, a column header, a section title. */
export type DndLabel = (id: UniqueIdentifier) => string;

/**
 * What a screen reader hears during a drag, with each item named by its label. dnd-kit's own texts read the ids,
 * which are truck UUIDs, column keys and section keys here.
 */
export function dndAnnouncements(labelOf: DndLabel): Announcements {
  const name = (id: UniqueIdentifier) => labelOf(id) || String(id);
  return {
    onDragStart: ({ active }) => `Picked up ${name(active.id)}.`,
    onDragOver: ({ active, over }) => {
      if (!over) return `${name(active.id)} is not over the list.`;
      if (over.id === active.id) return `${name(active.id)} is in its own place.`;
      return `${name(active.id)} is over ${name(over.id)}.`;
    },
    onDragEnd: ({ active, over }) => (over ? `${name(active.id)} was dropped over ${name(over.id)}.` : `${name(active.id)} was dropped.`),
    onDragCancel: ({ active }) => `Moving was cancelled. ${name(active.id)} is back in its place.`,
  };
}

/**
 * The accessibility prop of every DndContext here. dnd-kit draws its screen-reader text next to the context; inside
 * a table that would be a div among rows or cells. Taking it to the body fixes the markup. Nothing is drawn before
 * the first effect, so this live region never differs between the server and the first client render.
 *
 * With a label function the announcements name items by their labels (dndAnnouncements).
 *
 * Every DndContext also needs id={useId()}: without an id dnd-kit numbers its instructions ("DndDescribedBy-3")
 * with a module-level counter that keeps counting across server requests, so the aria-describedby a handle gets on
 * the server no longer matches the client's instructions after the first request.
 */
export function dndAccessibility(labelOf?: DndLabel): { container: HTMLElement; announcements?: Announcements } | undefined {
  if (typeof document === "undefined") return undefined;
  return labelOf ? { container: document.body, announcements: dndAnnouncements(labelOf) } : { container: document.body };
}
