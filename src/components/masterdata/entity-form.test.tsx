import { act, fireEvent, render, screen } from "@testing-library/react";
import type { FormState } from "@/lib/masterdata/form";
import { Combobox } from "@/components/ui/combobox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { EntityForm, formHelpers } from "./entity-form";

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

// Polish A, item 6: after a refused save focus goes to the first field with an error
// (DOM order); a form-level error without a field error focuses the alert. Never on the
// first render, never after a successful save, never on an unrelated re-render.
describe("EntityForm focus after a refused save", () => {
  function Fields({ s }: { s: FormState }) {
    const f = formHelpers(s);
    return (
      <>
        <Field label="Name" name="name" error={f.error("name")}>
          <Input name="name" defaultValue={f.value("name")} />
        </Field>
        <Field label="Status" name="status" error={f.error("status")}>
          <Select name="status" defaultValue={f.value("status")}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </Select>
        </Field>
        <Combobox name="home_id" label="Home" value={null} options={[{ value: "h1", label: "Columbus" }]} error={f.error("home_id")} />
        <Field label="Notes" name="notes" error={f.error("notes")}>
          <Input name="notes" defaultValue={f.value("notes")} />
        </Field>
      </>
    );
  }

  function setup(answers: FormState[], extra?: string) {
    const action = vi.fn(async (): Promise<FormState> => answers.shift() ?? {});
    const ui = (label: string) => (
      <EntityForm action={action} title={label} closeHref="/things" returnTo="/things">
        {(s) => <Fields s={s} />}
      </EntityForm>
    );
    const view = render(ui(extra ?? "Thing"));
    return { view, ui };
  }

  async function submit() {
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
    });
  }

  it("does not move focus on the first render", () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    setup([]);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it("a text input: the first field with an error in DOM order, not the first key", async () => {
    setup([{ fieldErrors: { notes: "too_long", name: "required" }, values: { name: "", notes: "x" } }]);
    await submit();
    expect(document.activeElement).toBe(document.getElementById("name"));
  });

  it("a select", async () => {
    setup([{ fieldErrors: { notes: "too_long", status: "invalid" }, values: {} }]);
    await submit();
    expect(document.activeElement).toBe(document.getElementById("status"));
    expect(document.activeElement?.tagName).toBe("SELECT");
  });

  it("a picker: its text box, without opening the list", async () => {
    setup([{ fieldErrors: { notes: "too_long", home_id: "required" }, values: {} }]);
    await submit();
    const box = screen.getByRole("combobox", { name: "Home" });
    expect(document.activeElement).toBe(box);
    expect(box).toHaveAttribute("aria-expanded", "false");
  });

  it("a form-level error without a field error focuses the alert", async () => {
    setup([{ error: "stale_record", values: {} }]);
    await submit();
    expect(document.activeElement).toBe(screen.getByRole("alert"));
  });

  it("the focused form alert keeps role=alert and has a token-based focus-visible ring (fix round 1, ruling 4)", async () => {
    setup([{ error: "stale_record", values: {} }]);
    await submit();
    const alert = screen.getByRole("alert");
    expect(document.activeElement).toBe(alert);
    expect(alert).toHaveClass("focus-visible:outline-2", "focus-visible:outline-offset-2", "focus-visible:outline-selbar");
  });

  it("does not move focus after a successful save", async () => {
    setup([{}]);
    const notes = document.getElementById("notes") as HTMLInputElement;
    notes.focus();
    await submit();
    expect(document.activeElement).toBe(notes);
  });

  it("does not take focus back on an unrelated re-render while the user types in another field", async () => {
    const { view, ui } = setup([{ fieldErrors: { name: "required" }, values: {} }]);
    await submit();
    expect(document.activeElement).toBe(document.getElementById("name"));
    const notes = document.getElementById("notes") as HTMLInputElement;
    notes.focus();
    fireEvent.change(notes, { target: { value: "typing" } });
    view.rerender(ui("Thing, re-rendered"));
    expect(document.activeElement).toBe(notes);
  });

  it("moves focus again on each refused save", async () => {
    setup([
      { fieldErrors: { name: "required" }, values: {} },
      { fieldErrors: { status: "invalid" }, values: {} },
    ]);
    await submit();
    expect(document.activeElement).toBe(document.getElementById("name"));
    await submit();
    expect(document.activeElement).toBe(document.getElementById("status"));
  });
});

// B1 (exploratory fix wave): rights reduced while the dialog is open. The action's guard throws;
// the dialog stays open with the guard's sentence and every typed value.
describe("EntityForm when the guard refuses the save", () => {
  function setup(fail: () => never | Promise<FormState>) {
    const action = vi.fn(async (): Promise<FormState> => fail());
    render(
      <EntityForm action={action} title="New place" closeHref="/places" returnTo="/places">
        {(s) => {
          const f = formHelpers(s);
          return (
            <>
              <Field label="Name" name="name">
                <Input id="name" name="name" defaultValue={f.value("name")} />
              </Field>
              <Field label="Status" name="status">
                <Select id="status" name="status" defaultValue={f.value("status") || "active"}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </Select>
              </Field>
            </>
          );
        }}
      </EntityForm>,
    );
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Dock 4" } });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "inactive" } });
    return action;
  }

  async function save() {
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
    });
  }

  it.each([
    ["forbidden", "You don't have access to this."],
    ["unauthenticated", "Your session has ended. Sign in again."],
    ["no_room", "You have no active company. Ask your company's admin for access."],
  ])("a thrown %s: the sentence in the form, the dialog open, the typed values kept", async (code, sentence) => {
    setup(() => {
      throw Object.assign(new Error("hidden in production"), { digest: code });
    });
    await save();
    expect(screen.getByRole("alert")).toHaveTextContent(sentence);
    expect(screen.getByRole("dialog", { name: "New place" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Dock 4");
    expect(screen.getByLabelText("Status")).toHaveValue("inactive");
  });

  it("m10: room_changed returned without values keeps what was typed", async () => {
    setup(async () => ({ error: "room_changed" }));
    await save();
    expect(screen.getByRole("alert")).toHaveTextContent("You switched company in another tab. Reload this page.");
    expect(screen.getByLabelText("Name")).toHaveValue("Dock 4");
    expect(screen.getByLabelText("Status")).toHaveValue("inactive");
  });
});
