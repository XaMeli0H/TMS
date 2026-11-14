import type { ReactNode } from "react";
import { Pill, type PillTone } from "@/components/ui/pill";
import type { StopEstimate } from "@/lib/dispatch/eta";
import { formatDuration } from "@/lib/format/datetime";

/** "−20m" under an hour, "+1h 05m" from an hour on (U+2212 minus). */
function shortBuffer(min: number): string {
  if (Math.abs(min) < 60) return `${min < 0 ? "−" : "+"}${Math.abs(min)}m`;
  return formatDuration(min, { signed: true });
}

/** The card header's risk: "At risk · −20m", "Late", "On time · +1h 05m", "At stop", "No live data". */
export function riskPillText(e: StopEstimate): { text: string; tone: PillTone } {
  if (e.state === "arrived") return { text: "At stop", tone: "ok" };
  if (e.risk === "late") return { text: "Late", tone: "bad" };
  if (e.state !== "estimated") return { text: "No live data", tone: "neutral" };
  if (e.risk === "at_risk") return { text: `At risk · ${shortBuffer(e.bufferMin)}`, tone: "warn" };
  return { text: `On time · ${shortBuffer(e.bufferMin)}`, tone: "ok" };
}

export function RiskPill({ estimate }: { estimate: StopEstimate }): ReactNode {
  const { text, tone } = riskPillText(estimate);
  return <Pill tone={tone}>{text}</Pill>;
}
