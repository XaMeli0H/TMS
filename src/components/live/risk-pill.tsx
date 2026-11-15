import type { ReactNode } from "react";
import { Pill, type PillTone } from "@/components/ui/pill";
import type { StopEstimate } from "@/lib/dispatch/eta";
import { queuedText } from "@/lib/dispatch/trip";
import { formatDuration } from "@/lib/format/datetime";

/**
 * The card header's risk: "At risk · −0h 20m", "Late", "On time · +1h 05m",
 * "At stop", "No live data", "After 2611-00016". The buffer is written as in
 * the loads list and the risk list (formatDuration, signed).
 */
export function riskPillText(e: StopEstimate): { text: string; tone: PillTone } {
  if (e.state === "arrived") return { text: "At stop", tone: "ok" };
  if (e.state === "queued") return { text: queuedText(e), tone: "neutral" };
  if (e.risk === "late") return { text: "Late", tone: "bad" };
  if (e.state !== "estimated") return { text: "No live data", tone: "neutral" };
  const buffer = formatDuration(e.bufferMin, { signed: true });
  if (e.risk === "at_risk") return { text: `At risk · ${buffer}`, tone: "warn" };
  return { text: `On time · ${buffer}`, tone: "ok" };
}

export function RiskPill({ estimate }: { estimate: StopEstimate }): ReactNode {
  const { text, tone } = riskPillText(estimate);
  return <Pill tone={tone}>{text}</Pill>;
}
