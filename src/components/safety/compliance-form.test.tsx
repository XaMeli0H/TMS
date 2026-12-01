import { act, fireEvent, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";

vi.mock("@/lib/actions/safety", () => ({ saveComplianceItem: vi.fn(async () => ({ fieldErrors: { kind: "paper_on_file" } })) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), unstable_rethrow: () => {} }));

import { saveComplianceItem } from "@/lib/actions/safety";
import { ComplianceForm } from "./compliance-form";

const ROOM = "99999999-9999-4999-8999-999999999999";
const DRIVER = "11111111-1111-4111-8111-111111111111";
const TRUCK = "22222222-2222-4222-8222-222222222222";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

const kindOptions = () => Array.from((screen.getByLabelText("Paper") as HTMLSelectElement).options).map((o) => o.text);

describe("ComplianceForm", () => {
  it("on a card: the owner is fixed and only that owner type's papers are offered", () => {
    render(
      <RoomScope roomId={ROOM}>
        <ComplianceForm item={null} owner={{ type: "driver", id: DRIVER, name: "Dmitri Volkov" }} closeHref="/drivers?id=x" />
      </RoomScope>,
    );
    expect(screen.getByRole("dialog", { name: "Add paper · Dmitri Volkov" })).toBeTruthy();
    expect(screen.queryByLabelText("Driver or unit")).toBeNull();
    expect(kindOptions()).toEqual(["—", "MVR", "Drug test", "Clearinghouse query", "Annual review", "Other"]);
    expect(screen.getByLabelText("Expires")).toHaveAttribute("placeholder", "MM/DD/YYYY");
  });

  it("on the Safety page: the papers follow the chosen driver or unit", () => {
    render(
      <RoomScope roomId={ROOM}>
        <ComplianceForm item={null} owner={null} choices={{ drivers: [{ value: DRIVER, label: "Dmitri Volkov · D-105" }], trucks: [{ value: TRUCK, label: "1032" }], trailers: [] }} closeHref="/safety" />
      </RoomScope>,
    );
    expect(screen.getByLabelText("Paper")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Driver or unit"), { target: { value: `truck:${TRUCK}` } });
    expect(kindOptions()).toEqual(["—", "Insurance", "IFTA decal", "IRP cab card", "Permit", "Other"]);
    expect(screen.getByRole("option", { name: "Truck 1032" })).toBeTruthy();
  });

  it("posts the owner, the room and the return path, and shows a refusal next to the paper", async () => {
    render(
      <RoomScope roomId={ROOM}>
        <ComplianceForm item={null} owner={{ type: "truck", id: TRUCK, name: "1032" }} closeHref="/trucks?id=t" />
      </RoomScope>,
    );
    fireEvent.change(screen.getByLabelText("Paper"), { target: { value: "insurance" } });
    fireEvent.change(screen.getByLabelText("Expires"), { target: { value: "2027-01-31" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    const form = vi.mocked(saveComplianceItem).mock.calls.at(-1)![1] as FormData;
    expect(form.get("owner")).toBe(`truck:${TRUCK}`);
    expect(form.get("room_id")).toBe(ROOM);
    expect(form.get("returnTo")).toBe("/trucks?id=t");
    expect(await screen.findByText("This paper is already on file for them. Edit that one instead.")).toBeTruthy();
  });
});
