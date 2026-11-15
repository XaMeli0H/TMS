import type { ReactNode } from "react";

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-[4px] border border-line px-[5px] font-[inherit] text-[11px] text-muted">{children}</kbd>;
}
