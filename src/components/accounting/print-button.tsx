"use client";

import { Button } from "@/components/ui/button";

/** The browser's print dialog (Save as PDF); the caller hides it in print. */
export function PrintButton() {
  return (
    <Button variant="primary" onClick={() => window.print()}>
      Print
    </Button>
  );
}
