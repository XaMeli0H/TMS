import Link from "next/link";
import type { ReactNode } from "react";
import { ArchiveDialog } from "@/components/masterdata/archive-dialog";
import { DetailSection, KeyValues } from "@/components/masterdata/detail-blocks";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { setComplianceItemArchived } from "@/lib/actions/safety";
import { formatDate } from "@/lib/format/datetime";
import { ownerHref, ownerLabel, ownerTypeWord, paperName } from "@/lib/safety/model";
import { getExpiration } from "@/lib/safety/queries";
import type { ExpirationRow } from "@/types/database";
import { ExpirationState } from "./expiration-columns";
import { ClampedText } from "@/components/ui/clamped-text";

type Ctx = {
  organizationId: string;
  today: string;
  canEdit: boolean;
  closeHref: string;
  searchParams: Record<string, string | string[] | undefined>;
  href: (patch: Record<string, string | null>) => string;
};

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** What to say about where a master-data paper is changed. */
function recordHint(r: ExpirationRow): string {
  return r.owner_type === "driver" ? "Change this date on the driver's card." : `Change this date on the ${r.owner_type}'s card.`;
}

/**
 * The panel of one row of the expirations list (`?id=`): whose paper (a link
 * to the card), which, its date and state, the note. A Safety paper has Edit
 * and Archive for safety edit; a master-data paper (CDL, medical card,
 * inspection, registration) is changed on its owner's card. Null when the id
 * is not a row of the active room.
 */
export async function renderExpirationDetail(id: string, c: Ctx): Promise<ReactNode> {
  const r = await getExpiration(c.organizationId, id);
  if (!r) return null;
  const item = r.source === "item" && r.item_id !== null;
  const archiving = item && c.canEdit && first(c.searchParams.archive) === "1";
  return (
    <DetailPanel
      key={r.id}
      title={<span className="truncate">{paperName(r.kind, r.title)}</span>}
      closeHref={c.closeHref}
      footer={
        item && c.canEdit ? (
          <>
            <Link href={c.href({ paper: r.item_id, archive: null })} scroll={false} className={buttonClass("primary")}>
              Edit
            </Link>
            <Link href={c.href({ archive: "1", paper: null })} scroll={false} className={buttonClass("danger")}>
              Archive
            </Link>
          </>
        ) : undefined
      }
    >
      <p className="m-0 text-text2">{ownerLabel(r.owner_type, r.owner_name)}</p>
      <DetailSection title="Paper">
        <KeyValues
          rows={[
            { label: ownerTypeWord(r.owner_type), value: <Link href={ownerHref(r.owner_type, r.owner_id)}>{r.owner_type === "driver" ? r.owner_name : r.owner_number}</Link> },
            { label: "Expires", value: formatDate(r.expires_on) },
            { label: "State", value: <ExpirationState expiresOn={r.expires_on} today={c.today} /> },
          ]}
        />
      </DetailSection>
      {r.note ? (
        <DetailSection title="Note">
          <ClampedText text={r.note} className="text-text2" />
        </DetailSection>
      ) : null}
      {!item ? <p className="m-0 text-secondary text-muted">{recordHint(r)}</p> : null}
      {archiving ? (
        <ArchiveDialog
          key={`archive-${r.id}`}
          id={r.item_id!}
          title={`Archive ${paperName(r.kind, r.title)} · ${ownerLabel(r.owner_type, r.owner_name)}`}
          consequence="It leaves this list, the card and the load warnings."
          refusal={null}
          action={setComplianceItemArchived.bind(null, c.organizationId)}
          closeHref={c.href({ archive: null, id: null })}
        />
      ) : null}
    </DetailPanel>
  );
}
