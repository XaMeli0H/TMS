import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MODULES, type ModuleAccess, type ModuleKey } from "@/lib/rights/modules";
import { FULL_ACCESS_WARNING, type LevelChoice } from "@/lib/team/rules";
import { RightsMatrix } from "./rights-matrix";

const rows = MODULES.map((m) => ({ key: m.key, label: m.label }));
const allowed = Object.fromEntries(MODULES.map((m) => [m.key, { none: true, view: true, edit: m.key !== "payroll" }])) as Record<ModuleKey, Record<LevelChoice, boolean>>;

function Harness({ start = {} }: { start?: ModuleAccess }) {
  const [value, setValue] = useState<ModuleAccess>(start);
  return <RightsMatrix rows={rows} value={value} onChange={setValue} allowed={allowed} />;
}

// Phone (docs/mobile.md): each radio sits in a label that is the segment's 44px target and says its choice.
describe("RightsMatrix on a phone", () => {
  it("wraps every choice in a label that names it, so a tap on the segment picks it", () => {
    render(<Harness />);
    const edit = screen.getByRole("radio", { name: "Loads: Edit" });
    const segment = edit.closest("label")!;
    expect(segment).toHaveTextContent("Edit");
    expect(segment.className).toContain("max-md:min-h-11");
    // The label is no box on a desktop.
    expect(segment.className.split(" ")).toContain("contents");
    fireEvent.click(segment);
    expect(edit).toBeChecked();
  });

  it("dims a choice the actor may not give", () => {
    render(<Harness />);
    expect(screen.getByRole("radio", { name: "Payroll: Edit" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Payroll: Edit" }).closest("label")!.className).toContain("max-md:opacity-50");
  });

  it("puts the full-access warning right under the Settings row for a phone, and keeps the desktop one under the matrix", () => {
    render(<Harness />);
    expect(screen.queryByText(FULL_ACCESS_WARNING)).toBeNull();
    const adminEdit = rows.find((r) => r.key === "admin")!;
    fireEvent.click(screen.getByRole("radio", { name: `${adminEdit.label}: Edit` }));
    const [phone, desktop] = screen.getAllByText(FULL_ACCESS_WARNING);
    // The phone copy is a row of the table, after the Settings row; the desktop copy is the status under it.
    const adminRow = screen.getByRole("radio", { name: `${adminEdit.label}: Edit` }).closest("tr")!;
    expect(adminRow.nextElementSibling).toContainElement(phone);
    expect(phone.closest("tr")!.className).toContain("hidden");
    expect(desktop).toHaveAttribute("role", "status");
    expect(desktop.className).toContain("max-md:hidden");
  });
});
