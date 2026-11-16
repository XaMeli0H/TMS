// Decision 9: same-named rooms in the switcher read apart by their time zone and creation day.
import { render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/shell", () => ({ setActiveOrg: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn() }));

import { RoomSwitcher } from "./room-switcher";

describe("RoomSwitcher", () => {
  it("adds a second line only to rooms that share a name", () => {
    const rooms = [
      { id: "a", name: "Acme Freight", timezone: "America/Chicago", createdAt: "2026-03-05T18:00:00Z" },
      { id: "b", name: "acme freight", timezone: "America/New_York", createdAt: "2026-06-01T18:00:00Z" },
      { id: "c", name: "North Haul", timezone: "America/Denver", createdAt: "2026-01-01T18:00:00Z" },
    ];
    render(<RoomSwitcher current={rooms[2]} rooms={rooms} />);
    expect(screen.getByText("Central · created Mar 5, 2026")).toBeInTheDocument();
    expect(screen.getByText("Eastern · created Jun 1, 2026")).toBeInTheDocument();
    expect(screen.queryByText(/Mountain · created/)).toBeNull();
  });
});
