"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useId, useInsertionEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { filterOptions, normalizePickerQuery, PICKER_LIMIT, PICKER_MIN_CHARS } from "@/lib/loads/pickers";
import { cx } from "./cx";
import { FADE_IN } from "./motion";
import { Field } from "./field";
import { Icon } from "./icon";
import { FIELD_CLASS } from "./input";

/**
 * One choice. `data` must be serialisable: options cross the server→client boundary.
 * `blocked`: the option is listed but cannot be chosen, and this is why ("Can't
 * assign: CDL expired"); it stays the value when it already is one.
 * `warning`: the option may be chosen, but this is worth knowing ("On hold",
 * "In repair: …"); shown under it in the warn tone (decision 11).
 */
export interface ComboOption {
  value: string;
  label: string;
  detail?: string;
  tone?: "bad" | "warn";
  blocked?: string;
  warning?: string;
  data?: unknown;
  /** A heading shown once, before the first option of each new group (0044: "Addresses from Apple Maps"). */
  group?: string;
  /** Choosing it puts `label` into the input and searches again instead of selecting (an area that narrows the search). */
  refine?: boolean;
}

/** True when `o` may be chosen: not blocked, or already the value. */
const choosable = (o: ComboOption, selected: ComboOption | null) => !o.blocked || o.value === selected?.value;

/**
 * What the list says when there is nothing to choose from at all (an empty
 * room), instead of "No matches": "No customers yet. Add one under
 * Customers." — `under` links to where one is created (only for a user who
 * may), `note` follows ("Your entries here are not kept.").
 */
export interface ComboEmpty {
  text: string;
  under?: { label: string; href: string };
  note?: string;
}

/** A fixed list filtered on the client, or an async search (a server action is fine): debounced 200 ms, from `minChars` (default 2). */
type ComboSource = { options: readonly ComboOption[]; search?: never; minChars?: never } | { search: (q: string) => Promise<ComboOption[]>; minChars?: number; options?: never };

type ComboProps = {
  name: string;
  label: string;
  /** The initial (and, when it changes, the new) value; a form reset returns to it. */
  value: ComboOption | null;
  onChange?: (o: ComboOption | null) => void;
  placeholder?: string;
  disabled?: boolean;
  error?: string;
  /**
   * Nothing to choose from at all. A fixed list shows it while it has no options; an async
   * picker shows it whenever its search has nothing to show, so pass it only when the server
   * has said the room has none. Without it the list says "No matches" as before.
   */
  empty?: ComboEmpty;
  /**
   * Text an empty field starts with, as if typed (a rate confirmation's
   * address, Task 8): opening the list searches it; nothing is posted until
   * an option is picked. Ignored when `value` is set.
   */
  initialText?: string;
} & ComboSource;

/** The sentence of `e`, for the live region. */
const emptySentence = (e: ComboEmpty) => [e.text, e.under ? `Add one under ${e.under.label}.` : null, e.note ?? null].filter(Boolean).join(" ");

const DEBOUNCE_MS = 200;
const MAX_POPUP_PX = 280;
const GAP_PX = 4;
const EDGE_PX = 8;

type Phase = "short" | "pending" | "done" | "error";

/** Equal ignoring case and surrounding or repeated whitespace (no length cap, unlike a search query). */
function sameText(a: string, b: string): boolean {
  const norm = (x: string) => x.replace(/\s+/g, " ").trim().toLowerCase();
  return norm(a) === norm(b);
}

/**
 * Searchable picker (WAI-ARIA combobox with a listbox popup). Posts a hidden
 * input `name` = the value's `value` (nothing when disabled, like a native
 * select). The text field has no name and never submits anything.
 *
 * Keys: typing opens and filters; ArrowDown/ArrowUp move the active option
 * (wrapping; on a closed list they open it); Enter selects when the list is
 * open and is left to the form when it is closed (a `blocked` option is
 * listed with its reason, marked aria-disabled, and neither Enter nor a click
 * chooses it, unless it is the value already); Esc cancels: it closes the
 * list and restores the value's label, also over erased text, and never
 * clears the value (with nothing to undo it is left to a surrounding
 * dialog); Tab leaves without changing the value.
 *
 * The text and the posted value never disagree at the moment of submit:
 * - Every way of closing the list without choosing (Enter with nothing
 *   active, a click on the field, Tab, blur) settles the field: erased text
 *   clears the value (`onChange(null)`), other text is restored to the
 *   value's label, and a scheduled or pending search is cancelled. Esc also
 *   cancels the search but always restores the label (see above). Enter with
 *   the list open never submits, also while a search is pending: it settles.
 * - A submit of the owning form (Enter, a submit button, requestSubmit) with
 *   unsettled text is settled first, in a capturing `submit` listener that
 *   runs before React's own handling. Erased text clears the value and the
 *   submission continues: the field shows nothing and posts nothing, which is
 *   exactly what the user asked for. Other text is restored to the label and
 *   that one submission is stopped (`preventDefault`, and the event does not
 *   reach React's onSubmit or form action): the user saw "1033" but the
 *   field holds 1041, so posting either would save something not on screen
 *   at the moment of the click; they see "1041" and submit again on purpose.
 *   Text equal to the label ignoring case and surrounding or repeated spaces
 *   ("tql", "  TQL ") counts as settled: the label is restored silently and
 *   the submission continues.
 * - The guard stops a form's `onSubmit` and its action, but a form's
 *   `onSubmitCapture` runs before the guard (React's root capture listener
 *   fires first): a form that needs to know whether a submission went ahead
 *   uses `onSubmit` or its action.
 * - A parent may submit the form from inside `onChange` (an auto-submitting
 *   filter): the picker updates its hidden input and the state the guard
 *   reads before it calls `onChange`, so that submission posts the new value,
 *   once, and is not stopped.
 *
 * The popup is `position: fixed` under the field (above it when there is
 * more room there), so a dialog's overflow does not clip it, and it scrolls
 * within its own height inside the viewport.
 */
export function Combobox(props: ComboProps): ReactNode {
  const field = (describedBy?: string) => (
    <Field label={props.label} name={props.name} error={props.error}>
      <ComboControl {...props} aria-describedby={describedBy} />
    </Field>
  );
  // Nothing to choose from at all, and the user may add one: the link is also the field's hint, below
  // the field and outside the popup, so the keyboard and a screen reader can reach it (fix round 1).
  const e = props.empty;
  const hint = e?.under && (typeof props.search === "function" || (props.options ?? []).length === 0) ? e.under : null;
  if (!hint) return field();
  const hintId = `${props.name}-empty-hint`;
  return (
    <div className="flex flex-col gap-1">
      {field([props.error ? `${props.name}-error` : null, hintId].filter(Boolean).join(" "))}
      <p id={hintId} className="m-0 text-secondary text-muted">
        Add one under{" "}
        <Link href={hint.href} className="font-[550] text-text2 underline underline-offset-2 hover:text-text">
          {hint.label}
        </Link>
        .{e?.note ? ` ${e.note}` : null}
      </p>
    </div>
  );
}

/** The control itself; `Field` hands it `id`, `aria-describedby` and `aria-invalid`. */
function ComboControl(
  props: ComboProps & { id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean },
): ReactNode {
  const { name, label, value, onChange, placeholder, disabled, id } = props;
  const isAsync = typeof props.search === "function";
  const minChars = props.minChars ?? PICKER_MIN_CHARS;
  const uid = useId();
  const inputId = id ?? name;
  const listId = `${uid}-listbox`;
  const optionId = (i: number) => `${uid}-opt-${i}`;

  const [selected, setSelected] = useState<ComboOption | null>(value);
  const startText = value ? value.label : (props.initialText ?? "");
  const [text, setText] = useState(startText);
  // The text the list is filtered by: follows `text` except during IME composition.
  const [query, setQuery] = useState(startText);
  // True once the user has typed since the last selection: an untouched field lists everything.
  const [typed, setTyped] = useState(!value && startText !== "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [results, setResults] = useState<ComboOption[]>([]);
  const [phase, setPhase] = useState<Phase>("short");
  const [, setResetTick] = useState(0);

  // A new value from the parent (controlled use, or a remount's default) wins.
  const valueKey = value ? `${value.value}\u0000${value.label}` : "";
  const [seenKey, setSeenKey] = useState(valueKey);
  if (valueKey !== seenKey) {
    setSeenKey(valueKey);
    setSelected(value);
    setText(value?.label ?? "");
    setQuery(value?.label ?? "");
    setTyped(false);
    setOpen(false);
    setActive(-1);
  }

  const inputRef = useRef<HTMLInputElement>(null);
  const hiddenRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  const lastQuery = useRef<string | null>(null);
  const searchRef = useRef(props.search);
  useEffect(() => {
    searchRef.current = props.search;
  });
  // The value adopted by the latest committed render, and the field's current state, for the
  // form's native listeners. Insertion effects run in the commit's mutation phase, before
  // React resets a form after its action (that reset runs at the end of the same phase), so a
  // value that changes in the same commit as the reset is already here when `reset` fires.
  const valueRef = useRef(value);
  const live = useRef({ text, selected, disabled, onChange });
  useInsertionEffect(() => {
    valueRef.current = value;
    live.current = { text, selected, disabled, onChange };
  });

  // Unmount: no timer fires, no answer lands.
  useEffect(
    () => () => {
      seq.current += 1;
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const normalized = typed ? normalizePickerQuery(query) : "";
  const shown: ComboOption[] = isAsync ? (phase === "done" && normalized.length >= minChars ? results : []) : filterOptions(props.options ?? [], typed ? query : "");

  /** Starts (debounced) the search for `raw`; a shorter query never reaches the server. */
  const schedule = useCallback(
    (raw: string) => {
      if (!isAsync) return;
      const q = normalizePickerQuery(raw);
      if (q === lastQuery.current && (phase === "pending" || phase === "done")) return;
      if (timer.current) clearTimeout(timer.current);
      const mine = ++seq.current;
      lastQuery.current = q;
      setResults([]);
      if (q.length < minChars) {
        lastQuery.current = null;
        setPhase("short");
        return;
      }
      setPhase("pending");
      timer.current = setTimeout(() => {
        timer.current = null;
        const search = searchRef.current;
        if (!search) return;
        let p: Promise<ComboOption[]>;
        try {
          p = Promise.resolve(search(q));
        } catch (e) {
          p = Promise.reject(e);
        }
        p.then(
          (rows) => {
            if (mine !== seq.current) return;
            // The cap holds for the room's own rows; grouped suggestions (0044) come after them, capped by their source.
            const all = Array.isArray(rows) ? rows : [];
            setResults([...all.filter((r) => !r.group).slice(0, PICKER_LIMIT), ...all.filter((r) => r.group)]);
            setPhase("done");
          },
          () => {
            if (mine !== seq.current) return;
            lastQuery.current = null;
            setPhase("error");
          },
        );
      }, DEBOUNCE_MS);
    },
    [isAsync, minChars, phase],
  );

  const close = () => {
    setOpen(false);
    setActive(-1);
  };

  /** No scheduled search fires and no pending answer lands. */
  const cancelSearch = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    seq.current += 1;
    lastQuery.current = null;
    if (isAsync) {
      setPhase("short");
      setResults([]);
    }
  };

  /**
   * Takes `o` as the value. The picker is consistent before the parent hears of it: the hidden
   * input and the state the submit guard reads are updated synchronously, then `onChange` runs,
   * so a parent that submits the form from inside `onChange` posts `o` once and is not stopped.
   */
  const choose = (o: ComboOption | null) => {
    const changed = (o?.value ?? null) !== (live.current.selected?.value ?? null);
    const label = o?.label ?? "";
    setSelected(o);
    setText(label);
    setQuery(label);
    setTyped(false);
    close();
    live.current = { ...live.current, text: label, selected: o };
    if (hiddenRef.current && !disabled) hiddenRef.current.value = o?.value ?? "";
    if (changed) onChange?.(o);
  };

  /** A refine option (0044): its text goes into the field (a space after it, to go on typing) and is searched again; the value stays. */
  const refine = (o: ComboOption) => {
    const t = `${o.label} `;
    setText(t);
    setQuery(t);
    setTyped(true);
    setActive(-1);
    live.current = { ...live.current, text: t };
    schedule(t);
    inputRef.current?.focus();
  };
  /** An option was taken (click or Enter): a refine option searches, any other is chosen. */
  const take = (o: ComboOption) => (o.refine ? refine(o) : choose(o));

  const restoreText = () => {
    setText(selected?.label ?? "");
    setQuery(selected?.label ?? "");
    setTyped(false);
  };

  /** Leaves the list without choosing: erased text clears the value, other text is restored. */
  const settle = () => {
    close();
    cancelSearch();
    if (normalizePickerQuery(text) === "" && selected) choose(null);
    else restoreText();
  };

  const openList = () => {
    if (disabled) return;
    setOpen(true);
    // An untouched async field asks for text; it does not search for the value's own label.
    if (isAsync && !typed) {
      lastQuery.current = null;
      setPhase("short");
      setResults([]);
    } else if (isAsync && lastQuery.current === null) schedule(query);
  };

  // React resets a form after its action runs: go back to the value prop, like an uncontrolled field to its default.
  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const onReset = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      seq.current += 1;
      lastQuery.current = null;
      const v = valueRef.current;
      setSelected(v);
      setText(v?.label ?? "");
      setQuery(v?.label ?? "");
      setTyped(false);
      setOpen(false);
      setActive(-1);
      setResetTick((t) => t + 1);
    };
    // A submit with unsettled text: see the header comment.
    const onSubmit = (e: Event) => {
      const { text: t, selected: sel, disabled: off, onChange: notify } = live.current;
      if (off) return;
      const label = sel?.label ?? "";
      if (t === label) return;
      // Every unsettled submit closes the list and cancels a scheduled or pending search.
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      seq.current += 1;
      lastQuery.current = null;
      setOpen(false);
      setActive(-1);
      setTyped(false);
      if (sameText(t, label)) {
        // Only case or spacing differ: the label is restored silently and the submission continues.
        setText(label);
        setQuery(label);
        live.current = { ...live.current, text: label };
        return;
      }
      if (normalizePickerQuery(t) === "") {
        // Posts the empty field: the hidden input is emptied now, before the form data is read.
        const h = hiddenRef.current;
        if (h) h.value = "";
        setText("");
        setQuery("");
        if (sel) {
          setSelected(null);
          live.current = { ...live.current, text: "", selected: null };
          notify?.(null);
        }
        return;
      }
      setText(label);
      setQuery(label);
      live.current = { ...live.current, text: label };
      e.preventDefault();
      e.stopPropagation();
    };
    form.addEventListener("reset", onReset);
    form.addEventListener("submit", onSubmit, true);
    return () => {
      form.removeEventListener("reset", onReset);
      form.removeEventListener("submit", onSubmit, true);
    };
  }, []);

  // The active option stays visible in the scrolled list.
  useEffect(() => {
    if (!open || active < 0) return;
    const el = document.getElementById(optionId(active));
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- optionId is derived from the stable uid
  }, [open, active]);

  // Fixed placement next to the field, kept there while anything scrolls or the window resizes.
  const [place, setPlace] = useState<CSSProperties>({});
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const wrap = wrapRef.current;
      if (!wrap) return;
      const r = wrap.getBoundingClientRect();
      const vh = window.innerHeight;
      // The visible part of the page: on a phone the on-screen keyboard covers the bottom of the layout
      // viewport (docs/mobile.md), so the room below the field ends where the visual viewport does.
      const vv = window.visualViewport;
      const visibleTop = vv ? vv.offsetTop : 0;
      const visibleBottom = vv ? Math.min(vh, vv.offsetTop + vv.height) : vh;
      const below = visibleBottom - r.bottom - GAP_PX - EDGE_PX;
      const above = r.top - visibleTop - GAP_PX - EDGE_PX;
      const wanted = Math.min(MAX_POPUP_PX, popupRef.current?.scrollHeight || MAX_POPUP_PX);
      const up = below < wanted && above > below;
      setPlace(
        up
          ? { left: r.left, width: r.width, bottom: vh - r.top + GAP_PX, maxHeight: Math.max(0, Math.min(MAX_POPUP_PX, above)) }
          : { left: r.left, width: r.width, top: r.bottom + GAP_PX, maxHeight: Math.max(0, Math.min(MAX_POPUP_PX, below)) },
      );
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, shown.length, phase]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
    const n = shown.length;
    switch (e.key) {
      case "ArrowDown": {
        e.preventDefault();
        if (!open) {
          openList();
          setActive(!isAsync || typed ? (n > 0 ? 0 : -1) : -1);
        } else setActive(n === 0 ? -1 : (active + 1) % n);
        return;
      }
      case "ArrowUp": {
        e.preventDefault();
        if (!open) {
          openList();
          setActive(!isAsync || typed ? n - 1 : -1);
        } else setActive(n === 0 ? -1 : active <= 0 ? n - 1 : active - 1);
        return;
      }
      case "Enter": {
        // Closed and settled: the form's own Enter behaviour (the submit listener settles the rest).
        if (!open && timer.current === null && phase !== "pending") return;
        e.preventDefault();
        if (open && active >= 0 && active < n) {
          // A blocked option is not chosen; the list stays open on it (its reason is on screen).
          if (choosable(shown[active], selected)) take(shown[active]);
        } else settle();
        return;
      }
      case "Escape": {
        // Cancel: back out of the edit. Never clears the value, never calls onChange.
        if (open || text !== (selected?.label ?? "")) {
          e.preventDefault();
          e.stopPropagation();
          close();
          cancelSearch();
          restoreText();
        }
        return;
      }
      case "Tab": {
        settle();
        return;
      }
    }
  };

  const onBlur = () => settle();

  // What the list says besides its options (shown in the popup, announced by the live region).
  // Nothing to choose from at all (`empty`) wins over the other messages while nothing is shown.
  const none = props.empty && shown.length === 0 && (isAsync || (props.options ?? []).length === 0) ? props.empty : null;
  let message: string | null = null;
  if (none) message = emptySentence(none);
  else if (isAsync) {
    if (normalized.length < minChars) message = `Type at least ${minChars} characters`;
    else if (phase === "pending") message = "Searching…";
    else if (phase === "error") message = "Could not search. Try again.";
    else if (shown.length === 0) message = "No matches";
  } else if (shown.length === 0) message = "No matches";
  const capped = shown.filter((o) => !o.group).length >= PICKER_LIMIT;
  const announcement = !open ? "" : (message ?? (shown.length === 1 ? "1 result" : `${shown.length} results${capped ? ", type more to narrow" : ""}`));

  return (
    <div ref={wrapRef} className="relative">
      <input
        ref={inputRef}
        id={inputId}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 && active < shown.length ? optionId(active) : undefined}
        aria-describedby={props["aria-describedby"]}
        aria-invalid={props["aria-invalid"]}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        disabled={disabled}
        value={text}
        className={cx(FIELD_CLASS, "pr-14")}
        onChange={(e) => {
          const v = e.target.value;
          setText(v);
          setTyped(true);
          setActive(-1);
          if (!disabled) setOpen(true);
          if (composing.current) return;
          setQuery(v);
          schedule(v);
        }}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={(e) => {
          composing.current = false;
          const v = e.currentTarget.value;
          setText(v);
          setQuery(v);
          setTyped(true);
          schedule(v);
        }}
        onKeyDown={onKeyDown}
        onClick={() => (open ? settle() : openList())}
        onBlur={onBlur}
      />
      <input ref={hiddenRef} type="hidden" name={name} value={selected?.value ?? ""} disabled={disabled} />
      {selected && !disabled ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Clear ${label}`}
          className="absolute right-7 top-1/2 inline-flex -translate-y-1/2 rounded-small p-0.5 text-muted hover:bg-hover hover:text-text max-md:right-8 max-md:p-2"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            choose(null);
            inputRef.current?.focus();
          }}
        >
          <Icon name="x" />
        </button>
      ) : null}
      <Icon name="chevron-down" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
      <div
        ref={popupRef}
        data-testid="combobox-popup"
        hidden={!open}
        style={place}
        className={cx("fixed z-50 overflow-auto rounded-control border border-line bg-raised py-1 text-text shadow-pop", FADE_IN)}
        // Pressing inside the popup (an option, its scrollbar) must not blur the field before the click lands.
        onMouseDown={(e) => e.preventDefault()}
      >
        <ul id={listId} role="listbox" aria-label={label} className="m-0 list-none p-0">
          {/* Options exist only while the list is open: a closed picker keeps no hidden rows in the page. */}
          {(open ? shown : []).map((o, i) => {
            const off = !choosable(o, selected);
            const heading = o.group && o.group !== shown[i - 1]?.group ? o.group : null;
            return (
            <Fragment key={o.value}>
            {heading ? (
              <li role="presentation" className="mt-1 border-t border-line2 px-2.5 pb-0.5 pt-1.5 text-secondary font-[550] text-muted">
                {heading}
              </li>
            ) : null}
            <li
              id={optionId(i)}
              role="option"
              aria-selected={o.value === selected?.value}
              aria-disabled={off ? true : undefined}
              className={cx("flex items-center gap-2 px-2.5 py-1.5 max-md:min-h-11", off ? "cursor-not-allowed" : "cursor-pointer", i === active && "bg-hover")}
              onMouseMove={() => {
                if (i !== active) setActive(i);
              }}
              onClick={() => {
                if (!off) take(o);
              }}
            >
              <span className="min-w-0 flex-1">
                <span className={cx("block truncate", off && "text-muted")}>{o.label}</span>
                {o.detail ? (
                  <span className={cx("block truncate text-secondary", o.tone === "bad" ? "text-bad" : o.tone === "warn" ? "text-warn" : "text-muted")}>{o.detail}</span>
                ) : null}
                {off ? <span className="block truncate text-secondary text-bad">{o.blocked}</span> : o.warning ? <span className="block truncate text-secondary text-warn">{o.warning}</span> : null}
              </span>
              {o.value === selected?.value ? <Icon name="check" className="shrink-0 text-muted" /> : null}
            </li>
            </Fragment>
            );
          })}
        </ul>
        {none ? (
          <div aria-hidden="true" className="px-2.5 py-1.5 text-muted">
            {none.text}
            {none.under ? (
              <>
                {" Add one under "}
                <Link href={none.under.href} tabIndex={-1} className="font-[550] text-text2 underline underline-offset-2 hover:text-text">
                  {none.under.label}
                </Link>
                .
              </>
            ) : null}
            {none.note ? ` ${none.note}` : null}
          </div>
        ) : message ? (
          <div aria-hidden="true" className="px-2.5 py-1.5 text-muted">
            {message}
          </div>
        ) : capped ? (
          <div aria-hidden="true" className="border-t border-line2 px-2.5 py-1.5 text-secondary text-muted">
            Showing the first {PICKER_LIMIT}. Type more to narrow.
          </div>
        ) : null}
      </div>
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </div>
  );
}
