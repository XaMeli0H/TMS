import { cx } from "@/components/ui/cx";
import { TAG_COLORS, TAG_DOT_CLASS, type TagColor } from "@/lib/fleet/tags";

const colorName = (c: TagColor) => c.charAt(0).toUpperCase() + c.slice(1);

/** The nine tag colours as radio buttons named by colour; the form field is `color`. */
export function TagColorField({ defaultValue }: { defaultValue: TagColor }) {
  return (
    <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-1.5">
      {TAG_COLORS.map((c) => (
        <label key={c} className="inline-flex cursor-pointer">
          <input type="radio" name="color" value={c} aria-label={colorName(c)} defaultChecked={c === defaultValue} className="peer sr-only" />
          <span aria-hidden="true" className={cx("size-5 rounded-full ring-offset-2 ring-offset-raised peer-checked:ring-2 peer-checked:ring-text peer-focus-visible:ring-2 peer-focus-visible:ring-text", TAG_DOT_CLASS[c])} />
        </label>
      ))}
    </div>
  );
}
