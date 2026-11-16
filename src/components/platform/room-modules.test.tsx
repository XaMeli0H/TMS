import { render, screen } from "@testing-library/react";
import { RoomModules } from "./room-modules";

describe("RoomModules (fix wave W2, item 5)", () => {
  it("presents Accounting as a module of its own (Phase 5), and names no module as not built once every one is", () => {
    render(<RoomModules value={["loads", "accounting"]} onChange={() => {}} />);
    expect(screen.getByRole("checkbox", { name: "Accounting" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Loads" })).toBeChecked();
    expect(screen.getByText(/Switching Accounting off stops billing on loads for everyone\./)).toBeInTheDocument();
    // Phase 10: Payroll is built too, so no module is named as not built.
    expect(screen.getByRole("checkbox", { name: "Payroll" })).not.toBeChecked();
    expect(screen.queryByText(/not built yet/)).toBeNull();
    expect(screen.queryByText(/A module that is not built yet/)).toBeNull();
  });
});
