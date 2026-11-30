import Link from "next/link";
import type { ReactNode } from "react";
import { ArchiveControl } from "@/components/masterdata/archive-control";
import { AuditFeed } from "@/components/masterdata/audit-feed";
import { DetailSection, KeyValues } from "@/components/masterdata/detail-blocks";
import type { DetailCtx, FormCtx } from "@/components/masterdata/master-list-page";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { setPlaceArchived } from "@/lib/actions/places";
import { geocoderProvider } from "@/lib/places/geocode";
import { placePrefill } from "@/lib/places/prefill";
import { PLACE_LIST } from "@/lib/places/list";
import { coordinatesText, overnightParkingText, PLACE_FIELDS, PLACES_TABLE, timezoneLabel } from "@/lib/places/model";
import { zoneKindText } from "@/lib/zones/model";
import { createClient } from "@/lib/supabase/server";
import type { Place } from "@/types/database";
import { PlaceForm } from "./place-form";
import { ZonePill } from "./zone-pill";

/** One place of the active room (RLS permitting), or null: a place of another room is not found. */
async function loadPlace(id: string, organizationId: string): Promise<Place | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("places").select(PLACE_LIST.select).eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (error) {
    console.error("[places] load failed:", error.message);
    throw new Error("place load failed");
  }
  return (data as unknown as Place | null) ?? null;
}

/** The place's DetailPanel for `?id=`. */
export async function renderPlaceDetail(id: string, c: DetailCtx): Promise<ReactNode> {
  const r = await loadPlace(id, c.organizationId);
  if (!r) return null;
  const archived = r.archived_at !== null;
  const coordinates = coordinatesText(r);
  return (
    <DetailPanel
      key={r.id}
      title={
        <>
          <span className="truncate">{r.name}</span>
          {r.zone_kind ? <ZonePill kind={r.zone_kind} /> : null}
          {r.is_banned ? <Pill tone="bad">Banned</Pill> : null}
          {archived ? <Pill tone="neutral">Archived</Pill> : null}
        </>
      }
      closeHref={c.closeHref}
      footer={
        c.canEdit ? (
          <>
            {!archived ? (
              <Link href={c.href({ edit: r.id, new: null })} scroll={false} className={buttonClass("primary")}>
                Edit
              </Link>
            ) : null}
            <ArchiveControl id={r.id} archived={archived} action={setPlaceArchived.bind(null, c.organizationId)} entity="place" name={r.name} table={PLACES_TABLE} c={c} />
          </>
        ) : undefined
      }
    >
      <DetailSection title="Address">
        <p className="m-0 text-text2">
          {r.address_line1}
          <br />
          {`${r.city}, ${r.state}${r.zip ? ` ${r.zip}` : ""}`}
        </p>
      </DetailSection>
      <DetailSection title="Location">
        <KeyValues
          rows={[
            { label: PLACE_FIELDS.timezone.label, value: timezoneLabel(r.timezone) },
            { label: "Coordinates", value: coordinates ?? <Pill tone="warn">Missing</Pill> },
            { label: PLACE_FIELDS.geofence_radius_m.label, value: `${r.geofence_radius_m.toLocaleString("en-US")} m` },
            { label: PLACE_FIELDS.zone_kind.label, value: zoneKindText(r.zone_kind) },
          ]}
        />
        {coordinates ? null : <p className="m-0 mt-2 text-warn">No coordinates. Stops at this place will show no ETA.</p>}
      </DetailSection>
      <DetailSection title="On site">
        <KeyValues
          rows={[
            { label: PLACE_FIELDS.overnight_parking.label, value: overnightParkingText(r.overnight_parking) },
            {
              label: PLACE_FIELDS.tags.label,
              value:
                r.tags.length > 0 ? (
                  <span className="flex flex-wrap gap-1">
                    {r.tags.map((t) => (
                      <Pill key={t} tone="neutral">
                        {t}
                      </Pill>
                    ))}
                  </span>
                ) : (
                  <span className="text-muted">—</span>
                ),
            },
          ]}
        />
      </DetailSection>
      {r.notes ? (
        <DetailSection title="Notes">
          <p className="m-0 whitespace-pre-wrap break-words text-text2">{r.notes}</p>
        </DetailSection>
      ) : null}
      <AuditFeed organizationId={c.organizationId} entityType={PLACES_TABLE.entityType} entityId={r.id} tz={c.displayTz} fields={PLACE_FIELDS} />
    </DetailPanel>
  );
}

/** The create/edit dialog; an edit of a place that is gone or archived renders nothing. */
export async function renderPlaceForm(mode: { kind: "new" } | { kind: "edit"; id: string }, c: FormCtx): Promise<ReactNode> {
  const geocoder = geocoderProvider() !== "none";
  if (mode.kind === "new") return <PlaceForm row={null} closeHref={c.closeHref} geocoder={geocoder} prefill={placePrefill(c.searchParams ?? {})} />;
  const r = await loadPlace(mode.id, c.organizationId);
  if (!r || r.archived_at !== null) return null;
  return <PlaceForm row={r} closeHref={c.closeHref} geocoder={geocoder} />;
}
