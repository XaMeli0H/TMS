import Link from "next/link";
import type { ReactNode } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { ExpiryValue } from "@/components/masterdata/expiry-value";
import { buttonClass } from "@/components/ui/button";
import { setComplianceItemArchived } from "@/lib/actions/safety";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { getComplianceItem, listOwnerItems } from "@/lib/safety/queries";
import { paperName } from "@/lib/safety/model";
import { isUuid } from "@/lib/shell/choices";
import type { ComplianceOwnerType } from "@/types/database";
import { ComplianceForm } from "./compliance-form";

/** The owner of a card's Compliance section: a driver, truck or trailer of the active room, by name. */
export type PaperOwner = { type: ComplianceOwnerType; id: string; name: string };

type Ctx = {
  organizationId: string;
  today: string;
  searchParams: Record<string, string | string[] | undefined>;
  /** withParams of the card's page: href({ paper: "new" }) opens the dialog over the card. */
  href: (patch: Record<string, string | null>) => string;
};

/** What the signed-in person may do with Safety papers in this room: see them (safety view), change them (safety edit). */
async function paperRights(): Promise<{ view: boolean; edit: boolean }> {
  const s = await getSessionContext();
  return { view: !!s && hasModuleAccess(s, "safety", "view"), edit: !!s && hasModuleAccess(s, "safety", "edit") };
}

/**
 * A card's Compliance section (Phase 7): the owner's live Safety papers,
 * soonest first, each with its date and state; Add paper and Edit for safety
 * edit. Nothing at all without safety view (the papers still reach the load
 * card's warnings through load_list).
 */
export async function ComplianceSection({ owner, c, archived }: { owner: PaperOwner; c: Ctx; archived: boolean }): Promise<ReactNode> {
  const rights = await paperRights();
  if (!rights.view) return null;
  const items = await listOwnerItems(c.organizationId, owner.type, owner.id);
  const canEdit = rights.edit && !archived;
  return (
    <DetailSection title="Safety papers">
      {items.length === 0 ? <p className="m-0 text-muted">No Safety papers on file.</p> : null}
      {items.length > 0 ? (
        <ul aria-label="Papers" className="m-0 flex list-none flex-col gap-1.5 p-0">
          {items.map((i) => (
            <li key={i.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-text2" title={i.note ?? undefined}>
                {paperName(i.kind, i.title)}
              </span>
              <ExpiryValue date={i.expires_on} today={c.today} />
              {canEdit ? (
                <Link href={c.href({ paper: i.id, edit: null, new: null })} scroll={false} className="text-secondary text-muted hover:text-text" aria-label={`Edit ${paperName(i.kind, i.title)}`}>
                  Edit
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {canEdit ? (
        <div className="pt-2">
          <Link href={c.href({ paper: "new", edit: null, new: null })} scroll={false} className={buttonClass("secondary", "sm")}>
            Add paper
          </Link>
        </div>
      ) : null}
    </DetailSection>
  );
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * The paper dialog of `?paper=new` or `?paper=<item id>` over a card, for
 * safety edit only; null otherwise, or when the item is not a live paper of
 * this owner in the active room.
 */
async function ComplianceDialog({ owner, c }: { owner: PaperOwner; c: Ctx }): Promise<ReactNode> {
  const v = first(c.searchParams.paper);
  if (!v) return null;
  const rights = await paperRights();
  if (!rights.edit) return null;
  const closeHref = c.href({ paper: null });
  if (v === "new") return <ComplianceForm key="new" item={null} owner={owner} closeHref={closeHref} />;
  if (!isUuid(v)) return null;
  const item = await getComplianceItem(c.organizationId, v);
  const ownerId = item ? (item.driver_id ?? item.truck_id ?? item.trailer_id) : null;
  if (!item || item.archived_at !== null || item.owner_type !== owner.type || ownerId !== owner.id) return null;
  return <ComplianceForm key={item.id} item={item} owner={owner} closeHref={closeHref} archive={setComplianceItemArchived.bind(null, c.organizationId, item.id, true)} />;
}

/** A card's Safety papers (Phase 7): the section and its dialog, as one block of the card. */
export function SafetyPapers({ owner, c, archived }: { owner: PaperOwner; c: Ctx; archived: boolean }) {
  return (
    <>
      <ComplianceSection owner={owner} c={c} archived={archived} />
      <ComplianceDialog owner={owner} c={c} />
    </>
  );
}
