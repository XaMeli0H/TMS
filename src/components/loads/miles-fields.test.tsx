import { cleanup, render, screen } from "@testing-library/react";
import type { LoadFormModel } from "@/lib/loads/form-model";

const estimate = vi.fn(async () => ({ loaded_mi: 1, empty_mi: 1 }));
vi.mock("@/lib/actions/load-route", () => ({ estimateLoadRoute: (...a: unknown[]) => estimate(...(a as [])) }));

import { MilesFields } from "./miles-fields";

const model = (o: Partial<LoadFormModel> = {}): LoadFormModel => ({
  customer: null,
  driver_id: "",
  co_driver_id: "",
  truck_id: "",
  trailer_id: "",
  equipmentTouched: false,
  stops: [],
  charges: [],
  loaded_mi: "1240",
  empty_mi: "85",
  loadedTouched: false,
  emptyTouched: false,
  loadedHint: null,
  emptyHint: null,
  est: null,
  estState: "pending",
  closed: false,
  nextKey: 1,
  ...o,
});
const options = { drivers: [], trucks: [], trailers: [], members: [] };

afterEach(cleanup);

describe("MilesFields", () => {
  it("0046: a trip load's miles are read-only, marked as the trip's, and not estimated", async () => {
    const { container } = render(<MilesFields model={model()} update={() => {}} options={options} error={() => undefined} loadId="L" tripNumber="T-2612-00004" />);
    const loaded = screen.getByLabelText("Loaded miles");
    expect(loaded).toHaveAttribute("readonly");
    expect(loaded).toHaveValue("1240");
    expect(screen.getByLabelText("Empty miles")).toHaveAttribute("readonly");
    expect(screen.getAllByText("From trip T-2612-00004")).toHaveLength(2);
    expect(container.querySelector('input[type="hidden"][name="loaded_mi"]')).toHaveValue("1240");
    await new Promise((r) => setTimeout(r, 700));
    expect(estimate).not.toHaveBeenCalled();
  });

  it("a load outside a trip keeps editable miles", () => {
    render(<MilesFields model={model({ estState: "idle" })} update={() => {}} options={options} error={() => undefined} loadId="L" />);
    expect(screen.getByLabelText("Loaded miles")).not.toHaveAttribute("readonly");
    expect(screen.queryByText(/From trip/)).toBeNull();
  });
});
