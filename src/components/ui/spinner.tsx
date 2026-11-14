import { cx } from "./cx";

export function Spinner({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <span role="status" aria-label={label} className={cx("inline-flex", className)}>
      <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true" className="animate-spin motion-reduce:animate-none">
        <circle cx="8" cy="8" r="6" opacity=".25" />
        <path d="M14 8a6 6 0 0 0-6-6" />
      </svg>
    </span>
  );
}
