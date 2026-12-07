/**
 * dnd-kit draws its screen-reader text next to the context; inside a table that would be a div among rows or
 * cells. Taking it to the body fixes the markup. Nothing is drawn before the first effect, so the server and the
 * first client render agree.
 */
export function dndAccessibility() {
  return typeof document === "undefined" ? undefined : { container: document.body };
}
