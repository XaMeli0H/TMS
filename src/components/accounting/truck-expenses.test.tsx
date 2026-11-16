import { cleanup, render, screen, within } from "@testing-library/react";

const sums = vi.fn();
vi.mock("@/lib/expenses/queries", () => ({ getTruckExpenseSums: (...a: unknown[]) => sums(...a) }));

import { TruckExpenses } from "./truck-expenses";

const ORG = "11111111-1111-4111-8111-111111111111";
const TRUCK = "22222222-2222-4222-8222-222222222222";
const TODAY = "2026-11-16";

const show = async (canView = true) => render((await TruckExpenses({ organizationId: ORG, truckId: TRUCK, today: TODAY, canView })) ?? <></>);
const section = () => screen.getByRole("heading", { level: 3, name: "Expenses, last 90 days" }).closest("section")!;

afterEach(() => {
  cleanup();
  sums.mockReset();
});

describe("TruckExpenses (the truck card's Expenses block)", () => {
  it("reads the room's truck over the last 90 days, today included", async () => {
    sums.mockResolvedValue([]);
    await show();
    expect(sums).toHaveBeenCalledWith(ORG, TRUCK, "2026-08-19", TODAY);
  });

  it("lists each kind's amount and the total in the card's key-value column, and links to the filtered list", async () => {
    sums.mockResolvedValue([
      { kind: "fuel", amount_cents: 61_250 },
      { kind: "toll", amount_cents: 1_840 },
      { kind: "fuel", amount_cents: 58_010 },
    ]);
    await show();
    const block = section();
    // Kinds in the model's order, then the total; amounts in the right-aligned tabular column.
    expect(within(block).getAllByRole("term").map((t) => t.textContent)).toEqual(["Fuel", "Toll", "Total"]);
    expect(within(block).getAllByRole("definition").map((d) => d.textContent)).toEqual(["$1,192.60", "$18.40", "$1,211.00"]);
    expect(block.querySelector("dl")).toHaveClass("num");
    expect(within(block).getByText("$1,211.00")).toHaveClass("font-semibold");
    // The Expenses tab of this truck and these 90 days.
    const link = within(block).getByRole("link", { name: "Open these expenses" });
    const href = new URL(link.getAttribute("href")!, "http://x");
    expect(href.pathname).toBe("/accounting/expenses");
    expect(href.searchParams.get("truck")).toBe(TRUCK);
    expect(href.searchParams.get("from")).toBe("2026-08-19");
    expect(href.searchParams.get("to")).toBe(TODAY);
    expect(href.searchParams.get("kind")).toBeNull();
  });

  it("says so when the truck had none, without a link to an empty list", async () => {
    sums.mockResolvedValue([]);
    await show();
    const block = section();
    expect(within(block).getByText("No expenses in the last 90 days.")).toHaveClass("text-muted");
    expect(within(block).queryByRole("link")).toBeNull();
    expect(block.querySelector("dl")).toBeNull();
  });

  it("is not there without the accounting view, and reads nothing", async () => {
    sums.mockResolvedValue([{ kind: "fuel", amount_cents: 100 }]);
    const { container } = await show(false);
    expect(container.textContent).toBe("");
    expect(sums).not.toHaveBeenCalled();
  });
});
