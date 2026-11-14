"use client";

import { ErrorView } from "@/components/shell/error-view";

/** Anything under the root layout, including the (app) layout's own session check. */
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView error={error} retry={retry} />;
}
