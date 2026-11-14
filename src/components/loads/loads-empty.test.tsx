import { render, screen } from "@testing-library/react";
import { LoadsEmpty } from "./loads-empty";

const NEW = <a href="/loads?new=1">New load</a>;

describe("LoadsEmpty (fix wave W2, item 4)", () => {
  it("a room without customers or places: the first step, with links to the lists the user may open", () => {
    render(<LoadsEmpty newLoad={NEW} stock={{ customers: false, places: false }} canAdd={{ customers: true, places: true }} />);
    expect(screen.getByText("No loads yet")).toBeInTheDocument();
    expect(screen.getByText("Add a customer and the pickup and delivery places first.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Customers" })).toHaveAttribute("href", "/customers");
    expect(screen.getByRole("link", { name: "Places" })).toHaveAttribute("href", "/places");
    expect(screen.queryByRole("link", { name: "New load" })).toBeNull();
  });

  it("only what is missing, with a link only where the user can add (edit right)", () => {
    render(<LoadsEmpty newLoad={NEW} stock={{ customers: false, places: false }} canAdd={{ customers: true, places: false }} />);
    expect(screen.getByText("Add a customer and the pickup and delivery places first.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Customers" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Places" })).toBeNull();
  });

  it("someone who can add neither is asked to find someone who can (fix round 1, ruling 4)", () => {
    const { unmount } = render(<LoadsEmpty newLoad={NEW} stock={{ customers: false, places: false }} canAdd={{ customers: false, places: false }} />);
    expect(screen.getByText("Ask someone with edit access to add a customer and the places first.")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    unmount();
    render(<LoadsEmpty newLoad={NEW} stock={{ customers: true, places: false }} canAdd={{ customers: true, places: false }} />);
    expect(screen.getByText("Ask someone with edit access to add the places first.")).toBeInTheDocument();
  });

  it("customers and places exist: create the first load", () => {
    render(<LoadsEmpty newLoad={NEW} stock={{ customers: true, places: true }} canAdd={{ customers: true, places: true }} />);
    expect(screen.getByText("Create a load to start planning the trip.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New load" })).toBeInTheDocument();
  });

  it("someone who cannot create loads is told who does", () => {
    render(<LoadsEmpty newLoad={null} stock={null} canAdd={{ customers: true, places: true }} />);
    expect(screen.getByText("Loads appear here once a dispatcher creates one.")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
