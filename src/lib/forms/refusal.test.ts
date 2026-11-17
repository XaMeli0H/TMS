import { ActionError } from "@/lib/actions/action-error";
import type { FormState } from "@/lib/masterdata/form";
import { FORM_STATE_REFUSAL, GUARD_REFUSALS, isGuardRefusal, numberedRefusal, withGuardRefusal, withThrownCodes } from "./refusal";

function form(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

/** An error as a production build hands it to the client: the message erased, the code only in `digest`. */
function production(code: string): Error {
  return Object.assign(new Error("An error occurred in the Server Components render."), { digest: code });
}

describe("guard refusals", () => {
  it("are exactly the codes a guard throws", () => {
    expect([...GUARD_REFUSALS].sort()).toEqual(["forbidden", "no_room", "unauthenticated"]);
    expect(isGuardRefusal("forbidden")).toBe(true);
    expect(isGuardRefusal("room_changed")).toBe(false);
    expect(isGuardRefusal("unknown")).toBe(false);
  });
});

describe("withGuardRefusal (B1: a refused guard is a form state, not the error page)", () => {
  const refused = vi.fn((code: string, f: FormData, prev: { n: number }) => ({ n: prev.n + 1, error: code, name: String(f.get("name")) }));

  it.each(["forbidden", "unauthenticated", "no_room"])("a thrown %s becomes the form's refused state", async (code) => {
    const wrapped = withGuardRefusal(async (): Promise<{ n: number; error?: string; name?: string }> => {
      throw new ActionError(code);
    }, { refused });
    await expect(wrapped({ n: 1 }, form({ name: "Dock 4" }))).resolves.toEqual({ n: 2, error: code, name: "Dock 4" });
  });

  it("reads the code from the digest, as in a production build", async () => {
    const wrapped = withGuardRefusal(async (): Promise<{ n: number; error?: string }> => {
      throw production("forbidden");
    }, { refused });
    await expect(wrapped({ n: 0 }, form({ name: "x" }))).resolves.toMatchObject({ error: "forbidden" });
  });

  it("rethrows Next's redirect untouched, so a save that redirects keeps working", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/trucks?id=1;307;" });
    const wrapped = withGuardRefusal(async (): Promise<{ n: number }> => {
      throw redirect;
    }, { refused });
    await expect(wrapped({ n: 0 }, form({}))).rejects.toBe(redirect);
  });

  it("rethrows Next's not-found signal untouched", async () => {
    const notFound = Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;404"), { digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    const wrapped = withGuardRefusal(async (): Promise<{ n: number }> => {
      throw notFound;
    }, { refused });
    await expect(wrapped({ n: 0 }, form({}))).rejects.toBe(notFound);
  });

  it("rethrows any other code and plain errors untouched", async () => {
    for (const e of [new ActionError("stale_record"), new ActionError("room_changed"), new Error("boom"), production("save_failed")]) {
      const wrapped = withGuardRefusal(async (): Promise<{ n: number }> => {
        throw e;
      }, { refused });
      await expect(wrapped({ n: 0 }, form({}))).rejects.toBe(e);
    }
  });

  it("passes a returned state through `keep`", async () => {
    const wrapped = withGuardRefusal(async () => ({ n: 5 }), { refused, keep: (next: { n: number }) => ({ n: next.n * 10 }) });
    await expect(wrapped({ n: 0 }, form({}))).resolves.toEqual({ n: 50 });
  });
});

describe("FORM_STATE_REFUSAL (forms whose state carries the posted values)", () => {
  it("a thrown guard refusal keeps every typed value and names the code", async () => {
    const wrapped = withGuardRefusal(async (): Promise<FormState> => {
      throw new ActionError("forbidden");
    }, FORM_STATE_REFUSAL);
    await expect(wrapped({}, form({ name: "Dock 4", city: "Joliet", $ACTION_ID_abc: "" }))).resolves.toEqual({
      error: "forbidden",
      values: { name: "Dock 4", city: "Joliet" },
    });
  });

  it("m10: a refusal returned without values (room_changed) keeps what was typed", async () => {
    const wrapped = withGuardRefusal(async (): Promise<FormState> => ({ error: "room_changed" }), FORM_STATE_REFUSAL);
    await expect(wrapped({}, form({ name: "Dock 4" }))).resolves.toEqual({ error: "room_changed", values: { name: "Dock 4" } });
  });

  it("leaves a state with its own values and a success alone; a saved-but-not-recorded answer gets the typed values", async () => {
    const own: FormState = { fieldErrors: { name: "required" }, values: { name: "" } };
    await expect(withGuardRefusal(async () => own, FORM_STATE_REFUSAL)({}, form({ name: "typed" }))).resolves.toBe(own);
    const saved: FormState = { error: "audit_failed", saved: { id: "r1", updatedAt: "t1" } };
    await expect(withGuardRefusal(async () => saved, FORM_STATE_REFUSAL)({}, form({ name: "x" }))).resolves.toEqual({ ...saved, values: { name: "x" } });
    const ok: FormState = {};
    await expect(withGuardRefusal(async () => ok, FORM_STATE_REFUSAL)({}, form({ name: "x" }))).resolves.toBe(ok);
  });
});

describe("numberedRefusal (forms with controlled inputs and numbered results)", () => {
  type S = { error?: string; round: number } | undefined;
  it("numbers the refusal after the previous result and writes it with `text`", async () => {
    const thrower = async (): Promise<S> => {
      throw new ActionError("forbidden");
    };
    await expect(withGuardRefusal(thrower, numberedRefusal<S>())(undefined, form({}))).resolves.toEqual({ error: "forbidden", round: 1 });
    await expect(withGuardRefusal(thrower, numberedRefusal<S>((c) => `sentence for ${c}`))({ round: 4 }, form({}))).resolves.toEqual({ error: "sentence for forbidden", round: 5 });
  });
});

describe("withThrownCodes", () => {
  type S = { error?: string } | undefined;
  const toState = (code: string): S => ({ error: `sentence for ${code}` });

  it("turns a listed code into the form's state, in development and in production", async () => {
    const dev = async (): Promise<S> => {
      throw new ActionError("captcha_failed");
    };
    const prod = async (): Promise<S> => {
      throw production("captcha_failed");
    };
    await expect(withThrownCodes(dev, ["captcha_failed"], toState)(undefined, form({}))).resolves.toEqual({ error: "sentence for captcha_failed" });
    await expect(withThrownCodes(prod, ["captcha_failed"], toState)(undefined, form({}))).resolves.toEqual({ error: "sentence for captcha_failed" });
  });

  it("passes answers through and rethrows anything else (a guard refusal, Next's redirect)", async () => {
    await expect(withThrownCodes(async (): Promise<S> => ({ error: "x" }), ["captcha_failed"], toState)(undefined, form({}))).resolves.toEqual({ error: "x" });
    const guard = async (): Promise<S> => {
      throw new ActionError("forbidden");
    };
    await expect(withThrownCodes(guard, ["captcha_failed"], toState)(undefined, form({}))).rejects.toThrow("forbidden");
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/;307;" });
    const redirects = async (): Promise<S> => {
      throw redirect;
    };
    await expect(withThrownCodes(redirects, ["captcha_failed"], toState)(undefined, form({}))).rejects.toBe(redirect);
  });
});
