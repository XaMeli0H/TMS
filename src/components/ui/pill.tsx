import type { ReactNode } from "react";
import { cx } from "./cx";

export type PillTone = "ok" | "warn" | "bad" | "neutral";

const TONES: Record<PillTone, string> = {
  bad: "bg-pill-bg text-pill-fg",
  ok: "bg-[color-mix(in_srgb,var(--ok)_7%,var(--bg))] text-ok",
  warn: "bg-[color-mix(in_srgb,var(--warn)_7%,var(--bg))] text-warn",
  neutral: "bg-hover text-text2",
};

export function Pill({ tone, children }: { tone: PillTone; children: ReactNode }) {
  return <span className={cx("inline-block whitespace-nowrap rounded-pill px-[9px] py-0.5 text-secondary font-semibold", TONES[tone])}>{children}</span>;
}
