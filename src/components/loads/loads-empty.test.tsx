import { render, screen } from "@testing-library/react";
import { LoadsEmpty } from "./loads-empty";

const NEW = <a href="/loads?new=1">New load</a>;

describe("LoadsEmpty (fix wave W2, item 4)", () => {
  it("a room without customers or places: the first step, with links to the lists the user may open", () => {
    render(<LoadsEmpty newLoad={NEW} stock={{ customers: false, places: false }} canOpen={{ customers: true, places: true }} />);
    expect(screen.getByText("No loads yet")).toBeInTheDocument();
    expect(screen.getByText("Add a customer and the pickup and delivery places first.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Customers" })).toHaveAttribute("href", "/customers");
    expect(screen.getByRole("link", { name: "Places" })).toHaveAttribute("href", "/places");
    expect(screen.queryByRole("link", { name: "New load" })).toBeNull();
  });

  it("only what is missing, and no link to a list the user cannot open", () => {
    render(<LoadsEmpty newLoad={NEW} stock={{ customers: true, places: false }} canOpen={{ customers: true, places: false }} />);
    expect(screen.getByText("Add the pickup and delivery places first.")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("customers and places exist: create the first load", () => {
    render(<LoadsEmpty newLoad={NEW} stock={{ customers: true, places: true }} canOpen={{ customers: true, places: true }} />);
    expect(screen.getByText("Create a load to start planning the trip.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New load" })).toBeInTheDocument();
  });

  it("someone who cannot create loads is told who does", () => {
    render(<LoadsEmpty newLoad={null} stock={null} canOpen={{ customers: true, places: true }} />);
    expect(screen.getByText("Loads appear here once a dispatcher creates one.")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
