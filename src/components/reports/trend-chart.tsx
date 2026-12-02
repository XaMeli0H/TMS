import { formatCents } from "@/lib/format/money";
import { bucketLabel, type Bucket, type TrendPoint } from "@/lib/reports/period";
import { formatAxisCompact, labelStep } from "@/lib/reports/stats-charts";

const COUNT = new Intl.NumberFormat("en-US");
/**
 * The desktop drawing (720 wide, as it always was) and the phone's (340 wide, shown below 768px:
 * docs/mobile.md): the same bars, with short axis values ("$25K") and x labels thinned so none overlaps.
 */
const DRAWINGS = [
  { phone: false, W: 720, H: 200, PAD: { top: 10, right: 8, bottom: 22, left: 64 }, className: "max-md:hidden" },
  { phone: true, W: 340, H: 180, PAD: { top: 10, right: 6, bottom: 22, left: 42 }, className: "md:hidden" },
] as const;

/** The smallest "nice" amount in cents (1, 2 or 5 × a power of ten dollars) at or above `cents`. */
export function niceCeiling(cents: number): number {
  if (cents <= 0) return 100_000;
  const dollars = Math.ceil(cents / 100);
  const power = 10 ** Math.floor(Math.log10(dollars));
  const step = [1, 2, 5, 10].find((m) => m * power >= dollars)!;
  return step * power * 100;
}

function Drawing({ d, points, max, bucket }: { d: (typeof DRAWINGS)[number]; points: TrendPoint[]; max: number; bucket: Bucket }) {
  const { W, H, PAD } = d;
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const slot = innerW / Math.max(1, points.length);
  const barW = Math.max(1, Math.min(36, slot * 0.7));
  const every = d.phone ? labelStep(points.length, Math.max(1, ...points.map((p) => bucketLabel(p.start, bucket).length)), innerW) : Math.max(1, Math.ceil(points.length / 10));
  const y = (cents: number) => PAD.top + innerH - (cents / max) * innerH;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} data-drawing={d.phone ? "phone" : "desktop"} className={`block h-auto w-full ${d.className}`} aria-hidden="true" focusable="false">
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(max * f)} y2={y(max * f)} className="stroke-line" strokeWidth={1} />
          <text x={PAD.left - 6} y={y(max * f)} dy="0.32em" textAnchor="end" className="fill-muted text-[11px]">
            {d.phone ? formatAxisCompact("cents", max * f) : formatCents(max * f, { cents: false })}
          </text>
        </g>
      ))}
      {points.map((p, i) => {
        const cx = PAD.left + slot * i + slot / 2;
        const top = y(p.revenueCents);
        return (
          <g key={p.start}>
            {p.revenueCents > 0 ? (
              <rect x={cx - barW / 2} y={top} width={barW} height={PAD.top + innerH - top} rx={2} className="fill-d-blue">
                <title>{`${bucketLabel(p.start, bucket)}: ${formatCents(p.revenueCents)}, ${COUNT.format(p.loads)} ${p.loads === 1 ? "load" : "loads"}`}</title>
              </rect>
            ) : null}
            {i % every === 0 ? (
              <text x={cx} y={H - 6} textAnchor="middle" className="fill-muted text-[11px]">
                {bucketLabel(p.start, bucket)}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/**
 * Revenue by bucket as plain SVG bars (no chart library), drawn with the
 * theme's tokens so it reads in light and dark. The drawing is decorative for
 * assistive technology: the table under it carries the same numbers (loads and
 * revenue of each bucket) for screen readers.
 */
export function TrendChart({ points, bucket }: { points: TrendPoint[]; bucket: Bucket }) {
  const max = niceCeiling(Math.max(0, ...points.map((p) => p.revenueCents)));
  const title = { day: "Day", week: "Week of", month: "Month", year: "Year" }[bucket];
  return (
    <figure className="m-0">
      {DRAWINGS.map((d) => (
        <Drawing key={String(d.phone)} d={d} points={points} max={max} bucket={bucket} />
      ))}
      <table className="sr-only">
        <caption>Revenue by {bucket}</caption>
        <thead>
          <tr>
            <th scope="col">{title}</th>
            <th scope="col">Loads</th>
            <th scope="col">Revenue</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.start}>
              <th scope="row">{bucketLabel(p.start, bucket)}</th>
              <td>{COUNT.format(p.loads)}</td>
              <td>{formatCents(p.revenueCents, { cents: "if_any" })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
