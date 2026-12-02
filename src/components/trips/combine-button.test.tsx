import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { GridSelection, RowCheck } from "@/components/grid/grid-selection";
import { RoomScope } from "@/components/shell/room-scope";

const combine = vi.fn<(p: unknown, f: FormData) => Promise<{ error: string }>>(async () => ({ error: "trip_crew_mismatch" }));
vi.mock("@/lib/actions/trips", () => ({ combineLoadsInTrip: (p: unknown, f: FormData) => combine(p, f) }));

import { CombineButton } from "./combine-button";

const ROOM_ID = "11111111-1111-4111-8111-111111111111";
const IDS = ["a", "b", "c", "d", "e", "f"];

function show() {
  render(
    <RoomScope roomId={ROOM_ID}>
      <GridSelection rowIds={IDS}>
        {IDS.map((id) => (
          <RowCheck key={id} id={id} label={`load ${id}`} order={IDS} />
        ))}
        <CombineButton />
      </GridSelection>
    </RoomScope>,
  );
}
const check = (id: string) => fireEvent.click(screen.getByRole("checkbox", { name: `Select load ${id}` }));

afterEach(cleanup);

describe("CombineButton", () => {
  it("is enabled for 2 to 5 checked loads only", () => {
    show();
    const button = () => screen.getByRole("button", { name: "Combine in trip" });
    check("a");
    expect(button()).toBeDisabled();
    check("b");
    expect(button()).toBeEnabled();
    ["c", "d", "e"].forEach(check);
    expect(button()).toBeEnabled();
    check("f");
    expect(button()).toBeDisabled();
  });

  it("posts the checked ids and shows a refusal inline", async () => {
    show();
    check("a");
    check("b");
    fireEvent.click(screen.getByRole("button", { name: "Combine in trip" }));
    expect(await screen.findByText("The loads have different drivers or trucks")).toBeInTheDocument();
    expect(combine.mock.calls[0][1].getAll("ids")).toEqual(["a", "b"]);
  });
});
