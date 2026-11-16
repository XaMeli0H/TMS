import { act, fireEvent, render, screen } from "@testing-library/react";
import { ActionError } from "@/lib/actions/action-error";
import { TRUCKS_TABLE } from "@/lib/trucks/model";
import { CUSTOMERS_TABLE } from "@/lib/customers/model";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, unstable_rethrow: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/masterdata/mutate", () => ({ activeLoadOf: vi.fn() }));

import { activeLoadOf } from "@/lib/masterdata/mutate";
import { ARCHIVE_CONSEQUENCE, ArchiveControl } from "./archive-control";
import type { DetailCtx } from "./master-list-page";
import { withParams } from "@/lib/shell/params";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

const ID = "00000000-0000-4000-8000-000000000001";
const ORG = "00000000-0000-4000-8000-00000000000a";

function ctx(searchParams: Record<string, string>): DetailCtx {
  return {
    organizationId: ORG,
    canEdit: true,
    tz: "America/Chicago",
    displayTz: "America/Chicago",
    today: "2026-11-16",
    closeHref: "/trucks",
    searchParams,
    href: (patch) => withParams("/trucks", searchParams, patch),
  };
}

async function show(p: { archived?: boolean; params?: Record<string, string>; action?: (id: string, archived: boolean) => Promise<void>; table?: typeof TRUCKS_TABLE; entity?: "truck" | "customer" }) {
  const node = await ArchiveControl({
    id: ID,
    archived: p.archived ?? false,
    action: p.action ?? vi.fn(async () => {}),
    entity: p.entity ?? "truck",
    name: p.entity === "customer" ? "TQL" : "1041",
    table: p.table ?? TRUCKS_TABLE,
    c: ctx(p.params ?? { id: ID }),
  });
  return render(<>{node}</>);
}

beforeEach(() => {
  vi.mocked(activeLoadOf).mockReset().mockResolvedValue({ ok: true, loadNumber: null });
  router.replace.mockReset();
  router.refresh.mockReset();
});

describe("Archive asks first (fix wave W2, item 3)", () => {
  it("Archive is a link that opens the confirmation; nothing is archived on the first click", async () => {
    const action = vi.fn(async () => {});
    await show({ action });
    const link = screen.getByRole("link", { name: "Archive" });
    expect(link).toHaveAttribute("href", `/trucks?id=${ID}&archive=1`);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(activeLoadOf).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
  });

  it("the confirmation names the consequence; Archive runs the action and closes onto the record", async () => {
    const action = vi.fn(async () => {});
    await show({ action, params: { id: ID, archive: "1" } });
    const dialog = screen.getByRole("dialog", { name: "Archive truck 1041" });
    expect(dialog).toHaveTextContent("If a driver holds it, it is released. It leaves the live map. Restore brings the truck back, not the driver assignment.");
    expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute("href", `/trucks?id=${ID}`);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    });
    expect(action).toHaveBeenCalledWith(ID, true);
    expect(router.replace).toHaveBeenCalledWith(`/trucks?id=${ID}`, { scroll: false });
    expect(activeLoadOf).toHaveBeenCalledWith({ supabase: {}, organizationId: ORG }, TRUCKS_TABLE, ID);
  });

  it("a truck on an active load: the dialog names the load and offers no Archive", async () => {
    vi.mocked(activeLoadOf).mockResolvedValue({ ok: true, loadNumber: "2611-00007" });
    await show({ params: { id: ID, archive: "1" } });
    expect(screen.getByRole("alert")).toHaveTextContent("This truck is on load 2611-00007. Reassign the load first.");
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "Close" }).some((a) => a.textContent === "Close")).toBe(true);
  });

  it("a refusal the action finds by itself shows its sentence and refreshes, so the page can name the load", async () => {
    const action = vi.fn(async () => {
      throw new ActionError("truck_on_active_load");
    });
    await show({ action, params: { id: ID, archive: "1" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("This truck is on an active load. Reassign the load first.");
    expect(router.refresh).toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("each kind of record says what archiving it does", () => {
    // Only what is true: a release happens only when there is something to release (fix round 1, ruling 2).
    expect(ARCHIVE_CONSEQUENCE.driver).toBe("Any truck or trailer they hold is released. Restore brings the driver back, not the truck and trailer.");
    expect(ARCHIVE_CONSEQUENCE.trailer).toBe("If a driver holds it, it is released. Restore brings the trailer back, not the driver assignment.");
    expect(ARCHIVE_CONSEQUENCE.customer).toBe("It can no longer be chosen for a load. Loads that name it keep it. Restore brings it back.");
  });

  it("a customer's confirmation has no load check of its own to show", async () => {
    await show({ entity: "customer", table: CUSTOMERS_TABLE, params: { id: ID, archive: "1" } });
    expect(screen.getByRole("dialog", { name: "Archive customer TQL" })).toHaveTextContent(ARCHIVE_CONSEQUENCE.customer);
  });

  it("Restore needs no confirmation", async () => {
    const action = vi.fn(async () => {});
    await show({ archived: true, action, params: { id: ID, archive: "1" } });
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    });
    expect(action).toHaveBeenCalledWith(ID, false);
  });
});
