import { Fragment, type ReactNode } from "react";

/** The mockup's `.sec` heading with its content: one block of a record's detail panel. */
export function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="m-0 mb-1.5 text-label font-normal uppercase tracking-[.07em] text-muted">{title}</h3>
      {children}
    </section>
  );
}

/** The mockup's `.kv`: label on the left, value on the right. */
export function KeyValues({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="num m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-[5px]">
      {rows.map((r) => (
        <Fragment key={r.label}>
          <dt className="min-w-0 text-text2">{r.label}</dt>
          <dd className="m-0 max-w-[200px] break-words text-right">{r.value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
