// Options of scripts/bootstrap-platform-admin.ts, and the confirmation rule.
// Pure, so the rule is unit-tested (bootstrap-args.test.ts).

export type BootstrapArgs = { resetPassword: boolean; confirmHost: string | null };

/**
 * --reset-password, and --confirm-host <host> (or --confirm-host=<host>).
 * Returns an error sentence for anything else, including the old bare --yes:
 * a confirmation must name the host it confirms.
 */
export function parseBootstrapArgs(argv: readonly string[]): BootstrapArgs | { error: string } {
  const out: BootstrapArgs = { resetPassword: false, confirmHost: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--reset-password") out.resetPassword = true;
    else if (a === "--confirm-host" || a.startsWith("--confirm-host=")) {
      const value = a === "--confirm-host" ? argv[++i] : a.slice("--confirm-host=".length);
      if (!value || value.startsWith("--")) return { error: "--confirm-host needs the target host, as printed on the Target line." };
      out.confirmHost = value;
    } else if (a === "--yes") {
      return { error: "--yes is no longer accepted: confirm the exact host with --confirm-host <host> or BOOTSTRAP_PLATFORM_ADMIN_CONFIRM=<host>." };
    } else return { error: `Unknown option ${a}. Options: --confirm-host <host>, --reset-password.` };
  }
  return out;
}

/**
 * Null when the script may change `host`; otherwise why not. The local stack
 * needs no confirmation. Anything else needs a confirmation (the flag, or the
 * environment variable) that names exactly this host; a confirmation for
 * another host is refused even locally, because it shows the operator meant
 * a different target.
 */
export function confirmProblem(host: string, local: boolean, flagHost: string | null, envHost: string | undefined): string | null {
  const given = [flagHost, envHost ?? null].filter((v): v is string => v !== null && v !== "");
  const wrong = given.find((v) => v !== host);
  if (wrong !== undefined) return `The confirmation names ${wrong}, but the target is ${host}. Nothing was changed.`;
  if (local || given.length > 0) return null;
  return `Refusing to change ${host} without confirmation. Run again with --confirm-host ${host}, or set BOOTSTRAP_PLATFORM_ADMIN_CONFIRM=${host}.`;
}
