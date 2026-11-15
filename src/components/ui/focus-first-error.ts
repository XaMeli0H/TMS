import { useEffect, type RefObject } from "react";

/**
 * After a refused save, focus goes to the first control marked invalid
 * (`aria-invalid="true"`, as Field and Combobox mark them) in DOM order; with
 * none (a form-level error, or errors shown only as text) to the first alert
 * in the form. Runs only when `state` changes to an answer that `failed`:
 * never on the first render, after a successful save or on another re-render.
 * The master-data dialog does the same (its own effect); the platform's room form uses this (m3).
 */
export function useFocusFirstError<S>(formRef: RefObject<HTMLFormElement | null>, state: S, failed: (state: S) => boolean): void {
  const refused = failed(state);
  useEffect(() => {
    const form = formRef.current;
    if (!form || !refused) return;
    const target = form.querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)') ?? form.querySelector<HTMLElement>('[role="alert"]');
    if (!target) return;
    if (target.getAttribute("role") === "alert" && !target.hasAttribute("tabindex")) target.tabIndex = -1;
    target.focus();
    // `state` is a dependency on purpose: each new refused answer moves focus again, also an equal one.
  }, [state, refused, formRef]);
}
