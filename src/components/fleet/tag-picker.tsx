"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TagColorField } from "@/components/fleet/tag-color-field";
import { TAG_FORM_INITIAL, TAG_FORM_REFUSAL, runTagAction, type TagFormState } from "@/components/fleet/tag-form";
import { type TagView } from "@/components/fleet/tag-chips";
import { useRoomId } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { createTruckTag, setTruckTags } from "@/lib/actions/fleet-tags";
import { isTagColor, parseTagName, TAG_NAME_MAX } from "@/lib/fleet/tags";

interface Props {
  truckId: string;
  /** The unit number, for the button's name. */
  unit: string;
  /** The room's live tags. */
  tags: TagView[];
  /** The truck's tag ids. */
  selected: string[];
}

/** The board's edit-mode tag button: a popover with a checkbox per room tag (Save tags) and a "New tag" form. */
export function TagPicker({ truckId, unit, tags, selected }: Props) {
  const router = useRouter();
  const roomId = useRoomId();
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  // The button's rectangle when the popover opened; the popover's own place is worked out from it once it has a height.
  const [pos, setPos] = useState<{ top: number; bottom: number; left: number; round: number } | null>(null);
  const close = () => {
    setPos(null);
    button.current?.focus();
  };

  const [saved, save] = useFormAction<TagFormState, FormData>(
    (prev, form) =>
      runTagAction(prev, () =>
        setTruckTags(
          roomId,
          truckId,
          form.getAll("tag").map(String),
        ),
      ),
    TAG_FORM_INITIAL,
    TAG_FORM_REFUSAL,
  );
  const [created, create] = useFormAction<TagFormState, FormData>(
    (prev, form) => {
      const name = parseTagName(form.get("name"));
      if (name === null) return Promise.resolve({ round: prev.round + 1, error: "Enter a tag name" });
      return runTagAction(prev, async () => {
        await createTruckTag(roomId, name, String(form.get("color")));
      });
    },
    TAG_FORM_INITIAL,
    TAG_FORM_REFUSAL,
  );
  // A refused new tag keeps its colour (React resets the form after the action).
  const createdColor = created.values?.color;

  // A save that went through after the popover opened closes it.
  const open = pos !== null && !(saved.ok && saved.round !== pos.round);
  // Below the button, or above it when it would run off the bottom; always inside the window with 8px margins.
  useLayoutEffect(() => {
    const el = popover.current;
    if (!open || !pos || !el) return;
    const place = () => {
      const rect = el.getBoundingClientRect();
      const below = pos.bottom + 4;
      let top = below + rect.height > window.innerHeight - 8 ? pos.top - 4 - rect.height : below;
      top = Math.max(8, Math.min(top, window.innerHeight - 8 - rect.height));
      el.style.top = `${top}px`;
      el.style.left = `${Math.max(8, Math.min(pos.left, window.innerWidth - rect.width - 8))}px`;
    };
    place();
    // The popover can grow after it opened (an error line, a new tag after the refresh).
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, pos]);
  // Any scroll (captured, so the grid's own scroller counts; not while focus is inside) or a press outside closes it.
  useEffect(() => {
    if (!open) return;
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && popover.current?.contains(e.target)) return;
      // A phone scrolls the page when a field takes focus: that must not close the popover under the keyboard.
      if (document.activeElement && popover.current?.contains(document.activeElement)) return;
      setPos(null);
    };
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target;
      if (t instanceof Node && (popover.current?.contains(t) || button.current?.contains(t))) return;
      setPos(null);
    };
    window.addEventListener("scroll", onScroll, { capture: true });
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);
  useEffect(() => {
    if (saved.ok || created.ok) router.refresh();
  }, [saved, created, router]);

  return (
    <span className="inline-flex" onClick={(e) => e.stopPropagation()}>
      <button
        ref={button}
        type="button"
        aria-label={`Edit tags of ${unit}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="inline-flex h-6 items-center justify-center rounded-sm px-1.5 max-md:size-11 text-secondary text-muted hover:bg-hover hover:text-text"
        onClick={() => {
          if (open) return close();
          const r = button.current?.getBoundingClientRect();
          setPos({ top: r?.top ?? 0, bottom: r?.bottom ?? 0, left: r?.left ?? 0, round: saved.round });
        }}
      >
        <span aria-hidden="true">+</span>
      </button>
      {open && pos ? (
        <div
          ref={popover}
          role="dialog"
          aria-label={`Tags of ${unit}`}
          style={{ top: pos.bottom + 4, left: pos.left }}
          className="fixed z-30 flex max-h-[70vh] w-72 flex-col gap-3 overflow-y-auto rounded-md border border-line bg-raised p-3 shadow-lg"
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
          }}
        >
          <form action={save} className="flex flex-col gap-2">
            {tags.length === 0 ? <p className="m-0 text-muted">No tags yet</p> : null}
            {tags.map((t) => (
              <label key={t.id} className="flex items-center gap-2">
                <input type="checkbox" name="tag" value={t.id} defaultChecked={(saved.values?.tags ?? selected).includes(t.id)} />
                {t.name}
              </label>
            ))}
            {saved.error ? (
              <p role="alert" className="m-0 text-secondary font-semibold text-bad">
                {saved.error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={close}>
                Cancel
              </Button>
              <SubmitButton size="sm">Save tags</SubmitButton>
            </div>
          </form>
          <form action={create} className="flex flex-col gap-2 border-t border-line pt-3">
            <p className="m-0 font-medium text-text2">New tag</p>
            <Field label="Tag name" name={`tag-name-${truckId}`} error={created.error}>
              <Input name="name" defaultValue={created.values?.name ?? ""} maxLength={TAG_NAME_MAX} autoComplete="off" />
            </Field>
            <TagColorField defaultValue={isTagColor(createdColor) ? createdColor : "blue"} />
            <div className="flex justify-end">
              <SubmitButton size="sm" variant="secondary">
                Add tag
              </SubmitButton>
            </div>
          </form>
        </div>
      ) : null}
    </span>
  );
}
