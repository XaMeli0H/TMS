import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { barTotal, formatAxis, formatValue, isEmpty, niceRange, niceScale, type BarChart, type Chart, type LineChart, type SeriesTone } from "@/lib/reports/stats-charts";

// The Stats tab's charts (Phase 6b): plain SVG as trend-chart.tsx draws it, in
// the theme's series tokens (globals.css, "Stats charts"). The drawing is
// decorative for assistive technology: the table under it carries the same
// numbers. Series are told apart by colour, by a legend in stacking order, by
// a page-coloured line between stacked segments, and for lines by a dash
// pattern (a label at the line's end sat on the neighbouring line, so the
// legend names them); last week's bars are the same series in lighter tints (QA MON-10).

const W = 640;
const H = 220;
const PAD = { top: 16, right: 12, bottom: 22, left: 64 };
const INNER_W = W - PAD.left - PAD.right;
const INNER_H = H - PAD.top - PAD.bottom;

const FILL: Record<string, string> = {
  1: "fill-series-1",
  2: "fill-series-2",
  3: "fill-series-3",
  4: "fill-series-4",
  5: "fill-series-5",
  6: "fill-series-6",
  other: "fill-series-other",
};
/** Last week's bars (a faded group): the same series, lighter (globals.css, the series' tints). */
const FILL_TINT: Record<string, string> = {
  1: "fill-series-1-tint",
  2: "fill-series-2-tint",
  3: "fill-series-3-tint",
  4: "fill-series-4-tint",
  5: "fill-series-5-tint",
  6: "fill-series-6-tint",
  other: "fill-series-other-tint",
};
const STROKE: Record<string, string> = {
  1: "stroke-series-1",
  2: "stroke-series-2",
  3: "stroke-series-3",
  4: "stroke-series-4",
  5: "stroke-series-5",
  6: "stroke-series-6",
  other: "stroke-series-other",
};
const SWATCH: Record<string, string> = {
  1: "bg-series-1",
  2: "bg-series-2",
  3: "bg-series-3",
  4: "bg-series-4",
  5: "bg-series-5",
  6: "bg-series-6",
  other: "bg-series-other",
};
const SWATCH_TINT: Record<string, string> = {
  1: "bg-series-1-tint",
  2: "bg-series-2-tint",
  3: "bg-series-3-tint",
  4: "bg-series-4-tint",
  5: "bg-series-5-tint",
  6: "bg-series-6-tint",
  other: "bg-series-other-tint",
};
/** Dash patterns of the lines, by series position: solid, dashed, dotted, dash-dot. */
const DASH = [undefined, "7 4", "2 3", "9 3 2 3"];

const tone = (t: SeriesTone) => String(t);

function Axis({ ticks, top, unit, bottom = 0 }: { ticks: number[]; top: number; unit: Chart["unit"]; bottom?: number }) {
  const y = (v: number) => PAD.top + INNER_H - ((v - bottom) / (top - bottom)) * INNER_H;
  return (
    <>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="stroke-line" strokeWidth={1} />
          <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted text-[11px]">
            {formatAxis(unit, t)}
          </text>
        </g>
      ))}
    </>
  );
}

function XLabels({ chart }: { chart: Chart }) {
  const slot = INNER_W / Math.max(1, chart.categories.length);
  const every = Math.max(1, Math.ceil(chart.categories.length / 13));
  return (
    <>
      {chart.categories.map((c, i) =>
        i % every === 0 ? (
          <text key={c.key} x={PAD.left + slot * i + slot / 2} y={H - 6} textAnchor="middle" className="fill-muted text-[11px]">
            {c.label}
          </text>
        ) : null,
      )}
    </>
  );
}

function Bars({ chart }: { chart: BarChart }) {
  let max = 0;
  chart.categories.forEach((_, i) => chart.groups.forEach((_, g) => (max = Math.max(max, barTotal(chart, i, g)))));
  const { top, ticks } = niceScale(max, chart.unit);
  const slot = INNER_W / Math.max(1, chart.categories.length);
  const groupW = (slot * 0.78) / chart.groups.length;
  const barW = Math.max(2, Math.min(34, groupW - 2));
  const y = (v: number) => PAD.top + INNER_H - (v / top) * INNER_H;
  const showTotals = chart.categories.length * chart.groups.length <= 28;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" aria-hidden="true" focusable="false">
      <Axis ticks={ticks} top={top} unit={chart.unit} />
      {chart.categories.map((c, i) => {
        const left = PAD.left + slot * i + (slot - groupW * chart.groups.length) / 2;
        return (
          <g key={c.key}>
            {chart.groups.map((g, gi) => {
              const x = left + groupW * gi + (groupW - barW) / 2;
              let acc = 0;
              const total = barTotal(chart, i, gi);
              return (
                <g key={g.key} data-group={g.key} data-faded={g.faded || undefined}>
                  {chart.series.map((s, si) => {
                    const v = chart.values[i][gi][si];
                    if (v <= 0) return null;
                    const y1 = y(acc + v);
                    const h = y(acc) - y1;
                    acc += v;
                    return (
                      <rect key={s.key} x={x} y={y1} width={barW} height={h} className={cx((g.faded ? FILL_TINT : FILL)[tone(s.tone)], "stroke-bg")} strokeWidth={chart.series.length > 1 ? 1 : 0}>
                        <title>{`${c.title}${g.label ? ` · ${g.label}` : ""} · ${s.label}: ${formatValue(chart.unit, v)}`}</title>
                      </rect>
                    );
                  })}
                  {showTotals && total > 0 ? (
                    <text x={x + barW / 2} y={y(total) - 3} textAnchor="middle" className="fill-text2 text-[10px]">
                      {formatAxis(chart.unit, total)}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </g>
        );
      })}
      <XLabels chart={chart} />
    </svg>
  );
}

function Lines({ chart }: { chart: LineChart }) {
  const all = chart.values.flat().map((v) => v ?? 0);
  // A line may go below zero (fuel-adjusted revenue), so the scale covers the whole span.
  const { bottom, top, ticks } = niceRange(Math.min(0, ...all), Math.max(0, ...all), chart.unit);
  const slot = INNER_W / Math.max(1, chart.categories.length);
  const x = (i: number) => PAD.left + slot * i + slot / 2;
  const y = (v: number) => PAD.top + INNER_H - ((v - bottom) / (top - bottom)) * INNER_H;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full overflow-visible" aria-hidden="true" focusable="false">
      <Axis ticks={ticks} top={top} bottom={bottom} unit={chart.unit} />
      {chart.series.map((s, si) => {
        const vals = chart.values[si];
        // Runs of defined values: a week without miles breaks the line.
        const runs: number[][] = [];
        vals.forEach((v, i) => {
          if (v === null) return;
          const last = runs.at(-1);
          if (last && last.at(-1) === i - 1) last.push(i);
          else runs.push([i]);
        });
        return (
          <g key={s.key}>
            {runs.map((r) => (
              <polyline
                key={r[0]}
                points={r.map((i) => `${x(i)},${y(vals[i]!)}`).join(" ")}
                fill="none"
                className={STROKE[tone(s.tone)]}
                strokeWidth={2}
                strokeDasharray={DASH[si % DASH.length]}
              />
            ))}
            {vals.map((v, i) =>
              v === null ? null : (
                <circle key={i} cx={x(i)} cy={y(v)} r={3} className={cx(FILL[tone(s.tone)], "stroke-bg")} strokeWidth={1}>
                  <title>{`${chart.categories[i].title} · ${s.label}: ${formatValue(chart.unit, v)}`}</title>
                </circle>
              ),
            )}
          </g>
        );
      })}
      <XLabels chart={chart} />
    </svg>
  );
}

function Legend({ chart }: { chart: Chart }) {
  const weeks = chart.kind === "bars" && chart.groups.some((g) => g.faded);
  if (chart.series.length < 2 && !weeks) return null;
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-secondary text-text2" aria-hidden="true">
      {chart.series.map((s, i) => (
        <li key={s.key} className="flex items-center gap-1.5">
          {chart.kind === "lines" ? (
            <svg width="18" height="8" className="block" focusable="false">
              <line x1="1" x2="17" y1="4" y2="4" className={STROKE[tone(s.tone)]} strokeWidth={2} strokeDasharray={DASH[i % DASH.length]} />
            </svg>
          ) : (
            <>
              {weeks ? <span className={cx("inline-block size-2.5 rounded-[2px]", SWATCH_TINT[tone(s.tone)])} /> : null}
              <span className={cx("inline-block size-2.5 rounded-[2px]", SWATCH[tone(s.tone)])} />
            </>
          )}
          {s.label}
        </li>
      ))}
      {weeks ? <li className="text-muted">Left bar: last week (lighter) · right bar: this week</li> : null}
    </ul>
  );
}

/** The table of a chart's numbers, for screen readers (and the end-to-end checks). */
function DataTable({ chart, caption, firstColumn }: { chart: Chart; caption: string; firstColumn: string }) {
  const cols: { key: string; header: string; value: (i: number) => number | null }[] = [];
  if (chart.kind === "bars") {
    chart.groups.forEach((g, gi) => {
      const pre = chart.groups.length > 1 ? `${g.label}: ` : "";
      chart.series.forEach((s, si) => cols.push({ key: `${g.key}-${s.key}`, header: `${pre}${s.label}`, value: (i) => chart.values[i][gi][si] }));
      if (chart.series.length > 1) cols.push({ key: `${g.key}-total`, header: `${pre}Total`, value: (i) => barTotal(chart, i, gi) });
    });
  } else {
    chart.series.forEach((s, si) => cols.push({ key: s.key, header: s.label, value: (i) => chart.values[si][i] }));
  }
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{firstColumn}</th>
          {cols.map((c) => (
            <th key={c.key} scope="col">
              {c.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {chart.categories.map((cat, i) => (
          <tr key={cat.key}>
            <th scope="row">{cat.title}</th>
            {cols.map((c) => (
              <td key={c.key}>{formatValue(chart.unit, c.value(i))}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * One chart of the Stats tab: its heading, legend, drawing and table, a line
 * of totals under it (`footer`), and the CSV link of a weekly chart. Without
 * a value above zero it says "No data for this period".
 */
export function StatsChart(p: { id: string; title: string; chart: Chart; firstColumn: string; footer?: ReactNode; exportHref?: string }) {
  const { id, title, chart } = p;
  const empty = isEmpty(chart);
  return (
    <section aria-labelledby={id} data-chart={id} className="flex min-w-0 flex-col gap-2 rounded-panel border border-line bg-raised px-3.5 py-3">
      <div className="flex items-baseline gap-3">
        <h3 id={id} className="m-0 flex-1 text-[13px] font-[650]">
          {title}
        </h3>
        {p.exportHref && !empty ? (
          <a href={p.exportHref} download className="text-muted hover:text-text" aria-label={`Export ${title}`}>
            Export
          </a>
        ) : null}
      </div>
      {empty ? (
        <p className="m-0 py-8 text-center text-muted">No data for this period</p>
      ) : (
        <>
          <Legend chart={chart} />
          {chart.kind === "bars" ? <Bars chart={chart} /> : <Lines chart={chart} />}
          <DataTable chart={chart} caption={title} firstColumn={p.firstColumn} />
        </>
      )}
      {p.footer ? <div className="num text-secondary text-text2">{p.footer}</div> : null}
    </section>
  );
}
