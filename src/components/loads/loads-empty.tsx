import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

/**
 * The loads list when the room has no loads at all: the first step. An
 * editor in a room without customers or places is sent to add them first
 * (a load needs a customer, a pickup and a delivery), with links only to the
 * lists where they can add (edit right); someone who can add none of the
 * missing ones is asked to find someone who can. Otherwise New load. `stock`
 * is null for someone who cannot create loads (the pickers' searches need
 * loads edit).
 */
export function LoadsEmpty({
  newLoad,
  stock,
  canAdd,
}: {
  newLoad: ReactNode;
  stock: { customers: boolean; places: boolean } | null;
  canAdd: { customers: boolean; places: boolean };
}): ReactNode {
  if (!newLoad || !stock) return <EmptyState title="No loads yet" body="Loads appear here once a dispatcher creates one." />;
  if (stock.customers && stock.places) return <EmptyState title="No loads yet" body="Create a load to start planning the trip." action={newLoad} />;
  const links = [
    !stock.customers && canAdd.customers ? { href: "/customers", label: "Customers" } : null,
    !stock.places && canAdd.places ? { href: "/places", label: "Places" } : null,
  ].filter((l): l is { href: string; label: string } => l !== null);
  if (links.length === 0) {
    const missing = [!stock.customers ? "a customer" : null, !stock.places ? "the places" : null].filter(Boolean).join(" and ");
    return <EmptyState title="No loads yet" body={`Ask someone with edit access to add ${missing} first.`} />;
  }
  const missing = [!stock.customers ? "a customer" : null, !stock.places ? "the pickup and delivery places" : null].filter(Boolean).join(" and ");
  return (
    <EmptyState
      title="No loads yet"
      body={`Add ${missing} first.`}
      action={
        <div className="flex justify-center gap-2">
          {links.map((l) => (
            <Link key={l.href} href={l.href} className={buttonClass("secondary")}>
              {l.label}
            </Link>
          ))}
        </div>
      }
    />
  );
}
