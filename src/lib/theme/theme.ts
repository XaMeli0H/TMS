import type { ThemeChoice } from "@/types/database";

export type { ThemeChoice };

const CHOICES: readonly ThemeChoice[] = ["system", "light", "dark"];

/** Anything that is not one of the three known choices means "follow the system". */
export function parseThemeChoice(raw: unknown): ThemeChoice {
  return CHOICES.find((c) => c === raw) ?? "system";
}

/** Value for `<html data-theme>`; undefined for "system" so the CSS follows prefers-color-scheme. */
export function htmlThemeAttr(choice: ThemeChoice): "light" | "dark" | undefined {
  return choice === "system" ? undefined : choice;
}
