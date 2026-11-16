// "Add trucks from the provider": the result is held above the Trucks
// section's boundary, so the remount that follows the add (the feed restart
// writes the connection row, a new boundary key) keeps "Added N trucks".
import { act, fireEvent, render, screen } from "@testing-library/react";

const addTrucksFromProvider = vi.fn();
/** A thrown refusal, kept out of the vi.fn so the mock's own bookkeeping holds no rejected promise. */
let refuse: ActionError | null = null;
vi.mock("@/lib/actions/telematics", () => ({
  addTrucksFromProvider: async (...a: unknown[]) => {
    if (refuse) throw refuse;
    return addTrucksFromProvider(...a);
  },
}));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => undefined }));

import { ActionError } from "@/lib/actions/action-error";
import type { FleetImportPlan } from "@/lib/telematics/fleet-import";
import { AddedTrucksNotice, FleetImport } from "./fleet-import";

const plan: FleetImportPlan = {
  create: [
    { externalId: "v-1", name: "201", unit: "201", vin: null, make: null, model: null, year: null, label: null, plate: null, sharedVinWith: null },
    { externalId: "v-2", name: "202", unit: "202", vin: null, make: null, model: null, year: null, label: null, plate: null, sharedVinWith: null },
  ],
  skipped: [],
  vehicles: 2,
  matched: 0,
};
const EMPTY: FleetImportPlan = { create: [], skipped: [], vehicles: 2, matched: 2 };

/** The page's shape: the notice above a boundary keyed by the connection's updated_at; no plan, no section (as TrucksSection). */
function page(key: string, p: FleetImportPlan | null = plan) {
  return (
    <AddedTrucksNotice>
      <div key={key}>{p ? <FleetImport plan={p} /> : <p>2 of 2 trucks matched</p>}</div>
    </AddedTrucksNotice>
  );
}

async function submit(container: HTMLElement) {
  await act(async () => {
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
  });
}

describe("FleetImport", () => {
  beforeEach(() => {
    addTrucksFromProvider.mockReset();
    refuse = null;
  });

  it("shows Added N trucks after success, and keeps it when the section remounts with the new list", async () => {
    addTrucksFromProvider.mockResolvedValue({ added: 2, skipped: 1 });
    const { container, rerender } = render(page("v1"));
    await submit(container);
    expect(screen.getByRole("status").textContent).toBe("Added 2 trucks. 1 skipped.");
    rerender(page("v2", { ...EMPTY, skipped: [{ externalId: "v-9", name: "Spare", reason: "no_unit", other: null }] }));
    expect(screen.getByRole("status").textContent).toBe("Added 2 trucks. 1 skipped.");
    expect(screen.getByText("No vehicles can be added.")).toBeTruthy();
  });

  it("keeps the notice when the result arrives with the re-rendered page: new boundary key, nothing left to add", async () => {
    // The real sequence: the action's result and the revalidated server tree land in one render,
    // so the form that submitted is already gone when the result comes back.
    let finish: (s: unknown) => void = () => undefined;
    addTrucksFromProvider.mockImplementation(() => new Promise((ok) => (finish = ok)));
    const { container, rerender } = render(page("2026-11-15T10:00:00Z"));
    await submit(container);
    rerender(page("2026-11-15T10:00:05Z", null));
    expect(container.querySelector("form")).toBeNull();
    await act(async () => {
      finish({ added: 50, skipped: 3 });
    });
    expect(screen.getByRole("status").textContent).toBe("Added 50 trucks. 3 skipped.");
    expect(screen.getByText("2 of 2 trucks matched")).toBeTruthy();
    // A later server re-render (a sync, say) keeps it too.
    rerender(page("2026-11-15T10:01:00Z", null));
    expect(screen.getByRole("status").textContent).toBe("Added 50 trucks. 3 skipped.");
  });

  it("says how every provider vehicle is accounted for, and why each one cannot be added", () => {
    render(
      page("v1", {
        ...plan,
        vehicles: 52,
        matched: 48,
        create: [plan.create[0], { ...plan.create[1], sharedVinWith: "303" }],
        skipped: [
          { externalId: "v-3", name: "Spare", reason: "no_unit", other: null },
          { externalId: "v-4", name: "301 Ivan", reason: "same_unit", other: "301 Petro" },

        ],
      }),
    );
    expect(screen.getByText("52 vehicles at the provider: 48 matched, 2 can be added, 2 cannot.")).toBeTruthy();
    expect(screen.getByText("Same number as another vehicle (301 Petro)")).toBeTruthy();
    expect(screen.getByText("VIN shared with 303, added without VIN")).toBeTruthy();
    expect(screen.getByText("No number in the name")).toBeTruthy();
  });

  it("an add whose later step failed says both", async () => {
    addTrucksFromProvider.mockResolvedValue({ added: 1, skipped: 0, error: "audit_failed" });
    const { container } = render(page("v1"));
    await submit(container);
    expect(screen.getByRole("status").textContent).toBe("Added 1 truck. The change was saved but not recorded in the history. Tell your admin.");
  });

  it("a refusal stays on the form as its error, with no notice", async () => {
    refuse = new ActionError("forbidden");
    render(page("v1"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add 2 trucks" }));
    });
    expect((await screen.findByRole("alert")).textContent).toBe("You don't have access to this.");
    expect(screen.queryByRole("status")).toBeNull();
  });
});
