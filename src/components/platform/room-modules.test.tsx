import { render, screen } from "@testing-library/react";
import { RoomModules } from "./room-modules";

describe("RoomModules (fix wave W2, item 5)", () => {
  it("presents Accounting as a module of its own (Phase 5), and names the modules that are not built", () => {
    render(<RoomModules value={["loads", "accounting"]} onChange={() => {}} />);
    expect(screen.getByRole("checkbox", { name: "Accounting" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Loads" })).toBeChecked();
    expect(screen.getByText(/Switching Accounting off stops billing on loads for everyone\./)).toBeInTheDocument();
    // Phase 7 and Phase 8: Safety and Maintenance are built; only Payroll is not.
    expect(screen.getByText(/Payroll is not built yet\./)).toBeInTheDocument();
    expect(screen.queryByText(/A module that is not built yet/)).toBeNull();
  });
});
