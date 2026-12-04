import { fireEvent, render, screen, within } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { FormState } from "@/lib/masterdata/form";

const add = vi.fn();
const edit = vi.fn();
const remove = vi.fn();
vi.mock("@/lib/actions/load-comments", () => ({
  addLoadComment: (...a: unknown[]) => add(...a),
  editLoadComment: (...a: unknown[]) => edit(...a),
  removeLoadComment: (...a: unknown[]) => remove(...a),
}));

import { LoadComments, type CommentView } from "./load-comments";

const LOAD = "22222222-2222-4222-8222-222222222222";
const row = (n: number, o: Partial<CommentView> = {}): CommentView => ({
  id: `c${n}`, body: `Text ${n}`, author: "Dana Reyes", at: `Fri 11/13 9:0${n} AM`, edited: false, updatedAt: "v1", canEdit: false, canRemove: false, ...o,
});
const ui = (comments: CommentView[], write = true) => (
  <RoomScope roomId="99999999-9999-4999-8999-999999999999">
    <LoadComments loadId={LOAD} comments={comments} write={write} />
  </RoomScope>
);

beforeEach(() => {
  for (const f of [add, edit, remove]) f.mockReset().mockResolvedValue({} satisfies FormState);
});

describe("LoadComments", () => {
  it("lists author, time and text in the given order, a removed one without its text", () => {
    render(ui([row(1, { edited: true }), row(2, { body: null })]));
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Dana Reyes · Fri 11/13 9:01 AM · edited");
    expect(items[0]).toHaveTextContent("Text 1");
    expect(items[1]).toHaveTextContent("Comment removed");
  });

  it("without write: the list only; with nothing to show, a line saying so", () => {
    const { rerender } = render(ui([row(1, { canEdit: true, canRemove: true })], false));
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    rerender(ui([], false));
    expect(screen.getByText("No comments yet")).toBeInTheDocument();
  });

  it("posts a new comment and empties the box when the list has it", async () => {
    const { rerender } = render(ui([]));
    const box = screen.getByRole("textbox", { name: "Comment" });
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    await vi.waitFor(() => expect(add).toHaveBeenCalled());
    const form = add.mock.calls[0][1] as FormData;
    expect([form.get("load_id"), form.get("body"), form.get("room_id")]).toEqual([LOAD, "Hello", "99999999-9999-4999-8999-999999999999"]);
    rerender(ui([row(1)]));
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("");
  });

  it("keeps the text and shows the reason when a comment is refused", async () => {
    add.mockResolvedValue({ fieldErrors: { body: "comment_too_long" }, values: { body: "Long" } });
    render(ui([]));
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), { target: { value: "Long" } });
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    expect(await screen.findByText(/2,000|2000/)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("Long");
  });

  it("edits a comment with its version, and closes when the new text arrives", async () => {
    const { rerender } = render(ui([row(1, { canEdit: true, canRemove: true })]));
    fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    const form = screen.getByRole("form", { name: "Edit comment" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "New" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(edit).toHaveBeenCalled());
    const data = edit.mock.calls[0][1] as FormData;
    expect([data.get("id"), data.get("updated_at"), data.get("body")]).toEqual(["c1", "v1", "New"]);
    rerender(ui([row(1, { body: "New", updatedAt: "v2", canEdit: true })]));
    expect(screen.queryByRole("form", { name: "Edit comment" })).toBeNull();
    expect(screen.getByText("New")).toBeInTheDocument();
  });

  it("asks before removing, and shows a refusal", async () => {
    remove.mockResolvedValue({ error: "comment_locked" });
    render(ui([row(1, { canRemove: true })]));
    expect(screen.queryByRole("button", { name: "Edit comment" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove comment" }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm remove" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect((remove.mock.calls[0][1] as FormData).get("id")).toBe("c1");
  });
});
