// Scanner (B1, exploratory fix wave): forms call useFormAction
// (src/components/ui/use-form-action.ts), never React's useActionState
// directly. useActionState has nothing that catches a throw, so a guard that
// refuses (rights reduced while a dialog is open) took the whole page to the
// error screen and lost what was typed; useFormAction turns those refusals
// into the form's own error state.
//
// Any reference to the name `useActionState` (a call, `React.useActionState`,
// an import that renames it) in a file under src/ that is not a test counts.
// Parsing uses the TypeScript compiler API, so comments and strings do not.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const HOOK = "src/components/ui/use-form-action.ts";

/** Files that may call useActionState directly, with the reason. */
const ALLOW: Record<string, string> = {
  [HOOK]: "the hook itself",
  "src/app/(auth)/login/login-form.tsx": "signIn runs before there is a session and has no guard that can refuse; its errors are returned, not thrown",
  "src/app/auth/set-password/set-password-form.tsx": "setInitialPassword has no module guard (it runs on the link's session); its own wrapper already turns every thrown code into the form's message",
  "src/components/telematics/test-result.tsx": "no typed input to keep (one button), and its own wrapper already turns every thrown code into the result's message; the file belongs to the telematics stream",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name).split("\\").join("/");
    if (e.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(full);
  }
  return out;
}

/** Whether the source text uses the identifier `useActionState` anywhere outside comments and strings. */
function usesActionState(file: string, text: string): boolean {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  let found = false;
  const visit = (n: ts.Node) => {
    if (found) return;
    if (ts.isIdentifier(n) && n.text === "useActionState") found = true;
    else ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

describe("forms use useFormAction, not useActionState", () => {
  it("the scanner sees calls, member calls and imports, not comments or strings (non-vacuity)", () => {
    expect(usesActionState("a.tsx", 'import { useActionState } from "react";')).toBe(true);
    expect(usesActionState("a.tsx", "const [s, a] = React.useActionState(f, undefined);")).toBe(true);
    expect(usesActionState("a.tsx", 'import { useActionState as u } from "react";')).toBe(true);
    expect(usesActionState("a.tsx", "// useActionState for a form\nconst x = 'useActionState';")).toBe(false);
    expect(usesActionState("a.tsx", "const [s, a] = useFormAction(f, undefined, o);")).toBe(false);
  });

  it("every allowed file exists and still uses it (no stale entries)", () => {
    for (const f of Object.keys(ALLOW)) expect([f, usesActionState(f, readFileSync(f, "utf8"))]).toEqual([f, true]);
  });

  it("no other file under src/ uses useActionState", () => {
    const offenders = walk("src").filter((f) => !Object.hasOwn(ALLOW, f) && usesActionState(f, readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
