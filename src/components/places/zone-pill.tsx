import { Pill } from "@/components/ui/pill";
import { type ZoneKind, zoneKindText } from "@/lib/zones/model";

/** The kind of a zone as a pill: Restricted is the bad tone, the others neutral. */
export function ZonePill({ kind }: { kind: ZoneKind }) {
  return <Pill tone={kind === "restricted" ? "bad" : "neutral"}>{zoneKindText(kind)}</Pill>;
}
