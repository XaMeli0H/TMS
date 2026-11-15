import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";

type ControlProps = { id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean };

/**
 * Label, control, hint and error. A single element child gets `id`, `aria-describedby` and
 * `aria-invalid` unless it sets them, and the label points at the resolved id. For any other child
 * the label has no `htmlFor`: the child must label itself.
 */
export function Field({ label, name, error, hint, children }: { label: string; name: string; error?: string; hint?: string; children: ReactNode }) {
  const describedBy = [error ? `${name}-error` : null, hint ? `${name}-hint` : null].filter(Boolean).join(" ") || undefined;
  let control = children;
  let controlId: string | undefined;
  if (isValidElement<ControlProps>(children)) {
    controlId = children.props.id ?? name;
    control = cloneElement(children as ReactElement<ControlProps>, {
      id: controlId,
      "aria-describedby": children.props["aria-describedby"] ?? describedBy,
      "aria-invalid": children.props["aria-invalid"] ?? (error ? true : undefined),
    });
  }
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={controlId} className="font-medium text-text2">
        {label}
      </label>
      {control}
      {hint ? (
        <p id={`${name}-hint`} className="m-0 text-secondary text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${name}-error`} role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
