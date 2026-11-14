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

// Shared-page fix (Phase 1 Task 3): MasterListPage renders the form under a key per row
// ("new" or the edited id). The same dialog moving to another row's edit must not post the
// previous row's remembered `saved`.
describe("EntityForm under a per-row key", () => {
  async function submit() {
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
    });
  }

  function setup() {
    const posted: { id: string | null; updatedAt: string | null }[] = [];
    const action = vi.fn(async (_prev: FormState, form: FormData): Promise<FormState> => {
      posted.push({ id: form.get("id") as string | null, updatedAt: form.get("updated_at") as string | null });
      return posted.length === 1 ? { error: "audit_failed", saved: { id: "row-1", updatedAt: "t1" } } : {};
    });
    const form = (key: string, id: string, updatedAt: string) => (
      <EntityForm key={key} action={action} title="Thing" closeHref="/things" returnTo="/things" id={id} updatedAt={updatedAt}>
        {() => <input name="name" defaultValue="x" />}
      </EntityForm>
    );
    return { posted, form };
  }

  it("without a new key the remembered saved row leaks into the next row's edit (why the page keys the form)", async () => {
    const { posted, form } = setup();
    const view = render(form("same", "row-1", "t0"));
    await submit();
    view.rerender(form("same", "row-2", "u0"));
    await submit();
    expect(posted[1]).toEqual({ id: "row-1", updatedAt: "t1" });
  });

  it("a different key resets the remembered row: the next row's edit posts its own id and updated_at", async () => {
    const { posted, form } = setup();
    const view = render(form("row-1", "row-1", "t0"));
    await submit();
    view.rerender(form("row-2", "row-2", "u0"));
    await submit();
    expect(posted[1]).toEqual({ id: "row-2", updatedAt: "u0" });
  });
});
