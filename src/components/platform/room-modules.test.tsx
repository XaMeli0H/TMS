import { render, screen } from "@testing-library/react";
import { RoomModules } from "./room-modules";

describe("RoomModules (fix wave W2, item 5)", () => {
  it("presents Accounting as the billing right it is, and names the modules that are not built", () => {
    render(<RoomModules value={["loads", "accounting"]} onChange={() => {}} />);
    expect(screen.getByRole("checkbox", { name: "Accounting · billing status on loads" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Loads" })).toBeChecked();
    expect(screen.getByText(/Switching Accounting off stops billing on loads for everyone\./)).toBeInTheDocument();
    expect(screen.getByText(/Payroll, Safety, Maintenance and Reports are not built yet\./)).toBeInTheDocument();
    expect(screen.queryByText(/A module that is not built yet/)).toBeNull();
  });
});
