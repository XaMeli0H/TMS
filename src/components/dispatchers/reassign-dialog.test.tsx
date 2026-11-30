import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";

const reassignDrivers = vi.fn<(p: unknown, f: FormData) => Promise<{ done: string }>>(async () => ({ done: "Moved 2 drivers and 3 loads." }));
const reassignLoads = vi.fn<(p: unknown, f: FormData) => Promise<{ done: string }>>(async () => ({ done: "Moved 1 load." }));
vi.mock("@/lib/actions/dispatchers", () => ({ reassignDrivers: (p: unknown, f: FormData) => reassignDrivers(p, f), reassignLoads: (p: unknown, f: FormData) => reassignLoads(p, f) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

import { ReassignDialog } from "./reassign-dialog";

const ROOM_ID = "11111111-1111-4111-8111-111111111111";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  cleanup();
  reassignDrivers.mockClear();
  reassignLoads.mockClear();
});

const MEMBERS = [
  { id: "M-1", name: "Dana Kowal" },
  { id: "M-2", name: "Lee Park", loads_access: true },
  { id: "M-3", name: "Ann Shaw", loads_access: false },
];

function show(p: Partial<Parameters<typeof ReassignDialog>[0]> = {}) {
  return render(
    <RoomScope roomId={ROOM_ID}>
      <ReassignDialog kind="drivers" ids={["D-1", "D-2"]} members={MEMBERS} canMoveLoads onClose={vi.fn()} {...p} />
    </RoomScope>,
  );
}

describe("ReassignDialog", () => {
  it("offers 'Also move their open loads' for drivers with the loads right, checked", () => {
    show();
    expect(screen.getByRole("checkbox", { name: "Also move their open loads" })).toBeChecked();
  });

  it("hides 'Also move their open loads' without the loads right", () => {
    show({ canMoveLoads: false });
    expect(screen.queryByRole("checkbox", { name: "Also move their open loads" })).toBeNull();
  });

  it("hides it for loads too", () => {
    show({ kind: "loads", ids: ["L-1"] });
    expect(screen.queryByRole("checkbox", { name: "Also move their open loads" })).toBeNull();
  });

  it("lists only members with the loads right, plus No dispatcher", () => {
    show();
    fireEvent.focus(screen.getByRole("combobox", { name: "New dispatcher" }));
    fireEvent.change(screen.getByRole("combobox", { name: "New dispatcher" }), { target: { value: "" } });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "New dispatcher" }), { key: "ArrowDown" });
    const names = screen.getAllByRole("option").map((o) => o.textContent);
    expect(names.some((n) => n?.includes("Dana Kowal"))).toBe(true);
    expect(names.some((n) => n?.includes("Lee Park"))).toBe(true);
    expect(names.some((n) => n?.includes("Ann Shaw"))).toBe(false);
    expect(names.some((n) => n?.includes("No dispatcher"))).toBe(true);
  });

  it("posts the ids, the member and the loads choice, then shows the action's message", async () => {
    show();
    fireEvent.change(screen.getByRole("combobox", { name: "New dispatcher" }), { target: { value: "lee" } });
    fireEvent.click(screen.getByRole("option", { name: /Lee Park/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Change dispatcher" }));
    });
    const f = reassignDrivers.mock.calls[0][1];
    expect(f.getAll("driver_id")).toEqual(["D-1", "D-2"]);
    expect(f.get("dispatcher_member_id")).toBe("M-2");
    expect(f.get("move_loads")).toBe("on");
    expect(screen.getByRole("status")).toHaveTextContent("Moved 2 drivers and 3 loads.");
  });

  it("loads post load_id; No dispatcher posts an empty member", async () => {
    show({ kind: "loads", ids: ["L-1"] });
    expect(screen.getByRole("button", { name: "Change dispatcher" })).toBeDisabled();
    fireEvent.change(screen.getByRole("combobox", { name: "New dispatcher" }), { target: { value: "no" } });
    fireEvent.click(screen.getByRole("option", { name: /No dispatcher/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Change dispatcher" }));
    });
    expect(reassignLoads.mock.calls[0][1].getAll("load_id")).toEqual(["L-1"]);
    expect(reassignLoads.mock.calls[0][1].get("dispatcher_member_id")).toBe("");
    expect(screen.getByRole("status")).toHaveTextContent("Moved 1 load.");
  });
});
