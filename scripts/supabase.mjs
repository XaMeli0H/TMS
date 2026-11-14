// The default macOS binary of supabase 2.105.0 fails code-signature validation and is killed on launch; use the bundled supabase-go instead.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import os from "node:os";

const env = { ...process.env };
if (!env.SUPABASE_CLI_BINARY_OVERRIDE) {
  const ext = process.platform === "win32" ? ".exe" : "";
  const require = createRequire(join(process.cwd(), "package.json"));
  try {
    const pkg = dirname(require.resolve(`@supabase/cli-${process.platform === "win32" ? "windows" : process.platform}-${os.arch()}/package.json`));
    const go = join(pkg, "bin", `supabase-go${ext}`);
    if (existsSync(go)) env.SUPABASE_CLI_BINARY_OVERRIDE = go;
  } catch {
    // platform package not installed: run the CLI unchanged
  }
}

const cli = createRequire(import.meta.url).resolve("supabase/package.json");
const bin = join(dirname(cli), "dist", "supabase.js");
const r = spawnSync(process.execPath, [bin, ...process.argv.slice(2)], { stdio: "inherit", env });
process.exit(r.status ?? 1);
