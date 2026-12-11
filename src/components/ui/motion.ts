// Motion: the app's enter animations in one place (keyframes in src/app/globals.css).
//
// Rules: short (120–180 ms), ease-out, and always behind motion-safe, so "reduce motion" in the
// system turns them off. Only entering is animated: a closed card, window or menu leaves the page at
// once, as before. Whatever is placed by measuring itself (menus, popups) or measured right after it
// opens on a phone (the full-screen card) only fades: its box never moves or changes size.

/** A menu or a popup beside its anchor. */
export const FADE_IN = "motion-safe:animate-[fade-in_120ms_ease-out]";

// A window on a computer rises in from globals.css (`dialog[open]:modal`), not from a class here: the window's class
// list is pinned by dialog.test.tsx. A phone's sheets have their own: sheet-up and sheet-full in dialog.tsx.

/** A message over a window (the "discard changes" question). */
export const POP_IN = "motion-safe:animate-[pop-in_140ms_ease-out]";

/** The card of the selected record: slides in from the right on a computer, fades in on a phone. */
export const PANEL_IN = "md:motion-safe:animate-[panel-in_180ms_ease-out] max-md:motion-safe:animate-[fade-in_160ms_ease-out]";

/** A hover or selection colour change. */
export const COLOR_EASE = "transition-colors duration-100";

/** The page's fade when another page arrives (PageMotion). */
export const PAGE_FADE_MS = 160;
