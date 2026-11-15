import { Pill } from "@/components/ui/pill";
import { formatDate } from "@/lib/format/datetime";
import type { ColumnDef } from "@/lib/grid/types";
import type { ListContext } from "@/lib/masterdata/list";
import { expirationState, expirationStateText, expirationTone } from "@/lib/safety/expirations";
import { ownerTypeWord, paperName } from "@/lib/safety/model";
import type { ExpirationRow } from "@/types/database";

/** The state of a paper as a pill (expired, expiring) or plain "OK". */
export function ExpirationState({ expiresOn, today }: { expiresOn: string; today: string }) {
  const tone = expirationTone(expirationState(expiresOn, today));
  const text = expirationStateText(expiresOn, today);
  return tone ? <Pill tone={tone}>{text}</Pill> : <span className="text-text2">{text}</span>;
}

/** Columns of /safety and its export, in order; sortable keys match EXPIRATION_SORT. */
export function expirationColumns({ today }: ListContext): ColumnDef<ExpirationRow>[] {
  return [
    { key: "owner", header: "Who", width: 200, sortable: true, hideable: false, cell: (r) => <span className="font-semibold">{r.owner_name}</span>, csv: (r) => r.owner_name },
    { key: "type", header: "Type", width: 90, cell: (r) => ownerTypeWord(r.owner_type), csv: (r) => ownerTypeWord(r.owner_type) },
    { key: "kind", header: "Paper", width: 190, sortable: true, cell: (r) => paperName(r.kind, r.title), csv: (r) => paperName(r.kind, r.title) },
    { key: "expires", header: "Expires", width: 120, sortable: true, cell: (r) => formatDate(r.expires_on), csv: (r) => r.expires_on },
    { key: "state", header: "State", width: 170, cell: (r) => <ExpirationState expiresOn={r.expires_on} today={today} />, csv: (r) => expirationStateText(r.expires_on, today) },
    { key: "note", header: "Note", width: 280, cell: (r) => r.note ?? "", csv: (r) => r.note ?? "" },
  ];
}
