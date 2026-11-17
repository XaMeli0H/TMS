import type { ButtonHTMLAttributes, Ref } from "react";
import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

const BASE =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap border font-[550] transition-colors disabled:opacity-60 disabled:pointer-events-none";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-btn-bg border-btn-bg text-btn-fg font-[650] hover:opacity-90",
  secondary: "bg-raised border-line text-text hover:bg-hover",
  ghost: "bg-transparent border-transparent text-text2 hover:bg-hover hover:text-text",
  danger: "bg-raised border-line text-bad hover:bg-pill-bg",
};

// Phone (docs/mobile.md): every button is a 44px touch target.
const SIZES: Record<ButtonSize, string> = {
  md: "rounded-control px-3 py-[7px] max-md:min-h-11 max-md:px-3.5",
  sm: "rounded-small px-[9px] py-1 max-md:min-h-11 max-md:px-3",
};

export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md", extra?: string): string {
  return cx(BASE, VARIANTS[variant], SIZES[size], extra);
}

export function Button({
  variant = "secondary",
  size = "md",
  type = "button",
  className,
  ...rest
}: { variant?: ButtonVariant; size?: ButtonSize; ref?: Ref<HTMLButtonElement> } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={buttonClass(variant, size, className)} {...rest} />;
}
