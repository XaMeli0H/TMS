"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

const Selection = createContext<{ ids: readonly string[]; toggle: (id: string) => void }>({ ids: [], toggle: () => {} });

/** Holds the invoices of the page chosen for the factoring file. Key it by the page, so another one starts empty. */
export function FactorSelection({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<readonly string[]>([]);
  const toggle = (id: string) => setIds((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));
  return <Selection.Provider value={{ ids, toggle }}>{children}</Selection.Provider>;
}

/** The checkbox of one invoice. */
export function FactorPick({ id, number }: { id: string; number: string }) {
  const { ids, toggle } = useContext(Selection);
  return <Checkbox label={<span className="sr-only">Choose {number}</span>} checked={ids.includes(id)} onChange={() => toggle(id)} className="mr-2" />;
}

/** The factoring file of the chosen invoices (a page holds 50, the file takes 100). */
export function FactorDownload() {
  const { ids } = useContext(Selection);
  if (ids.length === 0) return null;
  return (
    <a href={`/accounting/factor-export?ids=${ids.join(",")}`} download className={buttonClass("secondary", "sm")}>
      Download for factoring ({ids.length})
    </a>
  );
}
