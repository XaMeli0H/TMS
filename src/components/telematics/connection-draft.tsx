"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

type Draft = { dirty: boolean; setDirty: (dirty: boolean) => void };

/** Outside a ConnectionDraft nothing is unsaved. */
const DraftContext = createContext<Draft>({ dirty: false, setDirty: () => {} });

/**
 * Whether the connection form has unsaved changes, shared with the Test
 * section on the same page (fix wave C-5): "Save changes first." is said only
 * while there is something to save.
 */
export function ConnectionDraft({ children }: { children: ReactNode }) {
  const [dirty, setDirty] = useState(false);
  return <DraftContext.Provider value={{ dirty, setDirty }}>{children}</DraftContext.Provider>;
}

export function useConnectionDraft(): Draft {
  return useContext(DraftContext);
}

/** The connection form reports whether it has unsaved changes. */
export function useReportDraft(dirty: boolean): void {
  const { setDirty } = useContext(DraftContext);
  useEffect(() => {
    setDirty(dirty);
  }, [dirty, setDirty]);
}
