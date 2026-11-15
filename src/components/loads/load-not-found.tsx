import type { ReactNode } from "react";
import { DetailPanel } from "@/components/shell/detail-panel";
import { errorMessage } from "@/lib/errors/messages";
import { LOAD_DIALOG_PARAMS, loadHref } from "@/lib/loads/urls";

type SearchParams = Record<string, string | string[] | undefined>;

/** Closing removes `id` and every dialog of the load. */
const CLOSE: Record<string, null> = { id: null, ...Object.fromEntries(LOAD_DIALOG_PARAMS.map((k) => [k, null])) };

/**
 * In place of the card when `?id=` names no load of this room (fix wave E-3): one sentence for a
 * load that does not exist, another company's load and a malformed id alike, so nothing tells
 * them apart; the panel's Close clears the id.
 */
export function LoadNotFound({ pathname, searchParams }: { pathname: string; searchParams: SearchParams }): ReactNode {
  return (
    <DetailPanel key="missing" title="Load not found" closeHref={loadHref(pathname, searchParams, CLOSE)}>
      <p className="m-0 text-text2">{errorMessage("load_not_found")}</p>
    </DetailPanel>
  );
}
