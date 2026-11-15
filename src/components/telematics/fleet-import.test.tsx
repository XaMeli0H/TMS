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
    { externalId: "v-1", name: "201", unit: "201", vin: null, make: null, model: null, year: null, label: null },
    { externalId: "v-2", name: "202", unit: "202", vin: null, make: null, model: null, year: null, label: null },
  ],
  skipped: [],
};

function page(key: string, p: FleetImportPlan = plan) {
  return (
    <AddedTrucksNotice>
      <div key={key}>
        <FleetImport plan={p} />
      </div>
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
    rerender(page("v2", { create: [], skipped: [] }));
    expect(screen.getByRole("status").textContent).toBe("Added 2 trucks. 1 skipped.");
    expect(screen.getByText("No vehicles can be added.")).toBeTruthy();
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
