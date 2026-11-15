"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { cx } from "./cx";

/** Lines a long text shows in a side card before "Show more". */
export const CLAMP_LINES = 6;

/**
 * Long free text in a side card (a description, a note): at most six lines,
 * then "Show more" / "Show less", so the card's actions stay near the top
 * (fix wave 1115, item 6). The toggle appears only when the text is cut.
 * Line breaks the person typed are kept.
 */
export function ClampedText({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    setCut(el.scrollHeight > el.clientHeight + 1);
  }, [text, open]);

  return (
    <div>
      <p ref={ref} className={cx("m-0 whitespace-pre-wrap break-words", !open && "line-clamp-6", className)}>
        {text}
      </p>
      {cut || open ? (
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="mt-1 cursor-pointer border-0 bg-transparent p-0 text-secondary text-muted underline underline-offset-2 hover:text-text">
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  );
}
