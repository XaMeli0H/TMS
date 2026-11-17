import type { ComboOption } from "@/components/ui/combobox";

/**
 * The line under a crew picker once a unit with a `warning` is chosen
 * (decision 11: a truck on hold, a unit in repair or needing repair): "Truck
 * 1043: On hold". It blocks nothing; the assignment goes through.
 */
export function CrewWarning({ what, option }: { what: "Truck" | "Trailer"; option: ComboOption | null }) {
  if (!option?.warning) return null;
  return (
    <p data-crew-warning className="m-0 -mt-2 text-secondary text-warn [overflow-wrap:anywhere]">
      {`${what} ${option.label.split(" · ")[0]}: ${option.warning}`}
    </p>
  );
}
