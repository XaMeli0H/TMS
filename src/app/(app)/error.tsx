"use client";

import { ErrorView } from "@/components/shell/error-view";

/** A page inside the shell failed: the shell stays, the page area explains. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView error={error} retry={retry} inShell />;
}
