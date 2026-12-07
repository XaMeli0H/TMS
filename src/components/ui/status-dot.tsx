import { cx } from "./cx";

export type StatusTone = "ok" | "warn" | "bad" | "blue" | "teal" | "violet" | "orange" | "pink" | "idle";

const TONES: Record<StatusTone, string> = {
  ok: "bg-d-ok",
  warn: "bg-d-warn",
  bad: "bg-d-bad",
  blue: "bg-d-blue",
  teal: "bg-d-teal",
  violet: "bg-d-violet",
  orange: "bg-d-orange",
  pink: "bg-d-pink",
  idle: "bg-d-idle",
};

/** Decorative: colour alone says nothing to a screen reader, so always put the status in text next to it. */
export function StatusDot({ tone }: { tone: StatusTone }) {
  return <span aria-hidden="true" className={cx("inline-block size-[7px] flex-none rounded-pill", TONES[tone])} />;
}
