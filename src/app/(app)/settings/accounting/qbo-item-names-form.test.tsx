import { act, fireEvent, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";

vi.mock("@/lib/actions/accounting", () => ({ saveQboItemNames: vi.fn(async () => ({})) }));

import { saveQboItemNames } from "@/lib/actions/accounting";
import { QboItemNamesForm } from "./qbo-item-names-form";

const ROOM = "99999999-9999-4999-8999-999999999999";
const STORED = { qbo_item_names: { linehaul: "Freight income" }, updated_at: "2026-11-15T10:00:00.123Z" };

function show(p: { settings?: typeof STORED | null; readOnly?: boolean } = {}) {
  return render(
    <RoomScope roomId={ROOM}>
      <QboItemNamesForm settings={p.settings === undefined ? STORED : p.settings} readOnly={p.readOnly ?? false} />
    </RoomScope>,
  );
}

const submit = async () =>
  act(async () => {
    fireEvent.submit(screen.getByRole("form", { name: "QuickBooks item names" }));
  });

describe("Settings → Accounting: QuickBooks item names", () => {
  it("one field per line kind with its default as the placeholder; posts the names with the row's version and the room", async () => {
    show();
    const form = screen.getByRole("form", { name: "QuickBooks item names" });
    expect(form.querySelectorAll("input[name^='qbo_item_']")).toHaveLength(13);
    expect(screen.getByLabelText("Linehaul")).toHaveValue("Freight income");
    expect(screen.getByLabelText("Fuel surcharge")).toHaveValue("");
    expect(screen.getByLabelText("Fuel surcharge")).toHaveAttribute("placeholder", "Fuel surcharge");
    for (const label of ["Detention", "Lumper", "Storage", "Layover", "TONU", "Extra stop", "Extra mileage", "Tarping", "Driver assist", "Permit", "Misc"]) expect(screen.getByLabelText(label)).toHaveAttribute("placeholder", label);
    fireEvent.change(screen.getByLabelText("Misc"), { target: { value: "Accessorial" } });
    await submit();
    const posted = Object.fromEntries(vi.mocked(saveQboItemNames).mock.calls.at(-1)![1] as FormData);
    expect(posted).toMatchObject({ qbo_item_linehaul: "Freight income", qbo_item_misc: "Accessorial", qbo_item_fuel_surcharge: "", updated_at: STORED.updated_at, room_id: ROOM });
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
  });

  it("before the first save: empty fields and an empty version", async () => {
    show({ settings: null });
    expect(screen.getByLabelText("Linehaul")).toHaveValue("");
    await submit();
    expect(Object.fromEntries(vi.mocked(saveQboItemNames).mock.calls.at(-1)![1] as FormData)).toMatchObject({ updated_at: "" });
  });

  it("a field error lands under its field and keeps what was typed", async () => {
    vi.mocked(saveQboItemNames).mockResolvedValueOnce({ fieldErrors: { qbo_item_storage: "qbo_item_name_too_long" }, values: { qbo_item_storage: "Too long" } });
    show();
    await submit();
    expect(screen.getByLabelText("Storage")).toHaveValue("Too long");
    expect(screen.getByLabelText("Storage")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Keep the name under 100 characters.")).toBeInTheDocument();
  });

  it("a guard refusal is the form's own error", async () => {
    const { ActionError } = await import("@/lib/actions/action-error");
    vi.mocked(saveQboItemNames).mockRejectedValueOnce(new ActionError("forbidden"));
    show();
    await submit();
    expect(screen.getByRole("alert")).toHaveTextContent("You don't have access to this.");
  });

  it("read-only without admin edit", () => {
    show({ readOnly: true });
    expect(screen.getByLabelText("Linehaul")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save item names" })).toBeNull();
  });
});
