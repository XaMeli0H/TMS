import { act, fireEvent, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";

vi.mock("@/lib/actions/team", () => ({ addCommission: vi.fn(async () => ({})) }));

import { addCommission } from "@/lib/actions/team";
import { Commission } from "./commission-form";

const ROOM = "99999999-9999-4999-8999-999999999999";
const MEMBER = "11111111-1111-4111-8111-111111111111";
const TERMS = [
  { id: "a", percent: 4, valid_from: "2026-12-10" },
  { id: "b", percent: 2.5, valid_from: "2026-11-01" },
];

const show = (p: { terms?: typeof TERMS; canEdit?: boolean } = {}) =>
  render(
    <RoomScope roomId={ROOM}>
      <Commission memberId={MEMBER} terms={p.terms ?? TERMS} today="2026-12-02" canEdit={p.canEdit ?? true} />
    </RoomScope>,
  );

describe("Commission of a member", () => {
  it("lists every percent with its first day and marks the one in force", () => {
    show();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["4% from Dec 10, 2026", "2.5% from Nov 1, 2026 · now"]);
  });

  it("says when there is none, and offers nothing without the right", () => {
    show({ terms: [], canEdit: false });
    expect(screen.getByText("No commission")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("adds a percent from a day on", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "New percent" }));
    const form = screen.getByRole("form", { name: "New commission" });
    expect(screen.getByLabelText("From")).toHaveValue("12/02/2026");
    fireEvent.change(screen.getByLabelText("Percent"), { target: { value: "3.25" } });
    await act(async () => {
      fireEvent.submit(form);
    });
    const posted = Object.fromEntries(vi.mocked(addCommission).mock.calls.at(-1)![1] as FormData);
    expect(posted).toMatchObject({ member_id: MEMBER, percent: "3.25", valid_from: "2026-12-02", room_id: ROOM });
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("keeps what was typed after a refusal", async () => {
    vi.mocked(addCommission).mockResolvedValueOnce({ fieldErrors: { valid_from: "commission_exists" }, values: { percent: "3", valid_from: "2026-11-01" } });
    show();
    fireEvent.click(screen.getByRole("button", { name: "New percent" }));
    await act(async () => {
      fireEvent.submit(screen.getByRole("form"));
    });
    expect(screen.getByLabelText("Percent")).toHaveValue("3");
    expect(screen.getByLabelText("From")).toHaveAttribute("aria-invalid", "true");
  });
});
