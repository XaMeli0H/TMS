import { act, fireEvent, render, screen } from "@testing-library/react";
import type { FormState } from "@/lib/masterdata/form";
import { EntityForm } from "./entity-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

beforeAll(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

/**
 * Drives three submits: the first returns `first`, the second a validation
 * error without `saved`, the third succeeds. Returns the id and updated_at each submit posted.
 */
async function threeSubmits(props: { id?: string; updatedAt?: string }, first: FormState) {
  const answers: FormState[] = [first, { fieldErrors: { name: "required" } }, {}];
  const posted: { id: string | null; updatedAt: string | null }[] = [];
  const action = vi.fn(async (_prev: FormState, form: FormData) => {
    posted.push({ id: form.get("id") as string | null, updatedAt: form.get("updated_at") as string | null });
    return answers[posted.length - 1];
  });
  render(
    <EntityForm action={action} title="Thing" closeHref="/things" returnTo="/things" {...props}>
      {() => <input name="name" defaultValue="x" />}
    </EntityForm>,
  );
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
    });
  }
  expect(action).toHaveBeenCalledTimes(3);
  return posted;
}

describe("EntityForm keeps a saved row across later failed submits (fix round 2)", () => {
  it("create: audit failed → validation error → the third submit edits the saved row", async () => {
    const posted = await threeSubmits({}, { error: "audit_failed", saved: { id: "row-1", updatedAt: "t1" } });
    expect(posted[0]).toEqual({ id: null, updatedAt: null });
    expect(posted[1]).toEqual({ id: "row-1", updatedAt: "t1" });
    expect(posted[2]).toEqual({ id: "row-1", updatedAt: "t1" });
  });

  it("edit: audit failed → validation error → the third submit posts the new updated_at", async () => {
    const posted = await threeSubmits({ id: "row-9", updatedAt: "t0" }, { error: "audit_failed", saved: { id: "row-9", updatedAt: "t2" } });
    expect(posted[0]).toEqual({ id: "row-9", updatedAt: "t0" });
    expect(posted[2]).toEqual({ id: "row-9", updatedAt: "t2" });
  });
});
