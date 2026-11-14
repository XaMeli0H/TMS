// Creates the first platform admin of a deployment, or promotes an existing
// account (Task 8). For the first cloud deployment; works locally too.
//
//   PLATFORM_ADMIN_EMAIL=you@example.com PLATFORM_ADMIN_PASSWORD='…' \
//     NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co SUPABASE_SERVICE_ROLE_KEY='…' \
//     npx tsx scripts/bootstrap-platform-admin.ts --confirm-host <project>.supabase.co
//
// - Prints the target host first. Against anything but the local stack it does
//   nothing unless the confirmation names that exact host: --confirm-host <host>
//   or BOOTSTRAP_PLATFORM_ADMIN_CONFIRM=<host>. A confirmation naming another
//   host is refused, even locally. There is no bare --yes: a yes given before
//   the host is seen confirms nothing.
// - A new email: an established account (confirmed, with the password) and its
//   platform_admins row. PLATFORM_ADMIN_NAME, optional, is the profile name.
// - An existing account: promoted; its password is left alone unless
//   --reset-password is given. An account that is locked by an unfinished
//   invite is refused unless --reset-password (which also unlocks it).
// - Idempotent: a second run changes nothing and says so. Never prints the
//   password or a key. If the account was created (or its password set) but
//   the platform_admins row could not be written, it says so plainly: the
//   account exists now, and running the script again finishes the job.
import { passwordProblem } from "@/lib/auth/password";
import { cleanName } from "@/lib/shell/choices";
import { normalizeEmail, validateInvite } from "@/lib/team/invite";
import { confirmProblem, parseBootstrapArgs } from "./lib/bootstrap-args";
import { findUserByEmail, openTarget, waitForApi } from "./lib/target";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function main() {
  const args = parseBootstrapArgs(process.argv.slice(2));
  if ("error" in args) fail(args.error);
  const resetPassword = args.resetPassword;

  const target = openTarget("bootstrap-platform-admin");
  console.log(`Target: ${target.host} (${target.local ? "local stack" : "NOT local"})`);
  const refused = confirmProblem(target.host, target.local, args.confirmHost, process.env.BOOTSTRAP_PLATFORM_ADMIN_CONFIRM);
  if (refused) fail(refused);

  const email = normalizeEmail(process.env.PLATFORM_ADMIN_EMAIL ?? "");
  if (!validateInvite({ email, fullName: "x" }).ok) fail("PLATFORM_ADMIN_EMAIL is missing or not a valid email address.");
  const password = process.env.PLATFORM_ADMIN_PASSWORD ?? "";
  if (password) {
    const problem = passwordProblem(password, password);
    if (problem) fail(`PLATFORM_ADMIN_PASSWORD is not acceptable: ${problem}`);
  }
  const fullName = cleanName(process.env.PLATFORM_ADMIN_NAME ?? "") || "Platform admin";

  await waitForApi(target.svc);
  const svc = target.svc;
  const done: string[] = [];

  let user = await findUserByEmail(svc, email);
  if (!user) {
    if (!password) fail(`No account has ${email} yet: set PLATFORM_ADMIN_PASSWORD to create it.`);
    const made = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: fullName } });
    if (made.error || !made.data.user) fail(`Could not create the account: ${made.error?.message ?? "no user returned"}`);
    user = made.data.user;
    done.push(`created the account ${email} (confirmed, with the given password)`);
  } else {
    const claims = await svc.from("invite_claims").select("id, enrolled_at").eq("user_id", user.id);
    if (claims.error) fail(`Could not read the account's invite state: ${claims.error.message}`);
    const pendingInvite = (claims.data ?? []).some((c) => c.enrolled_at === null);
    const locked = !!user.banned_until && Date.parse(user.banned_until) > Date.now();
    if (resetPassword) {
      if (!password) fail("--reset-password needs PLATFORM_ADMIN_PASSWORD.");
      if (pendingInvite) {
        const del = await svc.from("invite_claims").delete().eq("user_id", user.id);
        if (del.error) fail(`Could not clear the unfinished invite: ${del.error.message}`);
      }
      const upd = await svc.auth.admin.updateUserById(user.id, { password, email_confirm: true, ban_duration: "none" });
      if (upd.error) fail(`Could not set the password: ${upd.error.message}`);
      const extra = [locked || !user.email_confirmed_at ? "unlocked it" : "", pendingInvite ? "cleared its unfinished invite (that link no longer works)" : ""].filter(Boolean);
      done.push(`set the password of ${email}${extra.length ? ` and ${extra.join(" and ")}` : ""}`);
    } else if (pendingInvite || locked || !user.email_confirmed_at) {
      fail(`${email} has an unfinished invite or is locked, so it cannot sign in. Run again with --reset-password to set its password and unlock it.`);
    } else if (password) {
      console.log(`${email} already exists: its password is left unchanged (use --reset-password to set it).`);
    }
  }

  const row = await svc.from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (row.error) fail(`Could not read platform admins: ${row.error.message}`);
  if (!row.data) {
    const ins = await svc.from("platform_admins").insert({ user_id: user.id });
    if (ins.error) {
      for (const line of done) console.log(`Done: ${line}.`);
      fail(
        `Could not make ${email} a platform admin: ${ins.error.message}\n` +
          (done.length > 0
            ? `The account ${email} now exists with the changes above, but it is not a platform admin yet. Run the script again (without --reset-password) to finish: it will find the account and only add the platform admin row.`
            : `Nothing was changed. Run the script again to retry.`),
      );
    }
    done.push(`made ${email} a platform admin`);
  }

  if (done.length === 0) console.log(`Nothing changed: ${email} is already a platform admin.`);
  else for (const line of done) console.log(`Done: ${line}.`);
  console.log("Sign in at the app's /login with this email; Platform › Rooms is where rooms are created.");
}

main().catch((e: unknown) => {
  console.error(`bootstrap-platform-admin failed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
