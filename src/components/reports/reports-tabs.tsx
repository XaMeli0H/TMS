import { Tabs } from "@/components/ui/tabs";

/** The two views of Reports: Overview (/reports) and Stats (/reports/stats, Phase 6b). */
export function ReportsTabs({ active }: { active: "overview" | "stats" }) {
  return (
    <Tabs
      label="Reports views"
      active={active}
      items={[
        { key: "overview", label: "Overview", href: "/reports" },
        { key: "stats", label: "Stats", href: "/reports/stats" },
      ]}
    />
  );
}
