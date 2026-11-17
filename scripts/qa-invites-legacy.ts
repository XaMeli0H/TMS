// People invited BEFORE migration 0026, through 0026 (security review H1 round).
//
// Before 0026 an invite wrote the membership at once and issued the claim's
// one-time link (0001c). Production holds such people: un-enrolled ones with
// a link in their mailbox, and enrolled ones. 0026 keeps every new invite
// pending until enrolment, but must leave these people exactly as they were.
// This script proves it on the LOCAL stack, in three runs:
//
//   1. reset the stack to the migrations production has without 0026
//      (0001–0025, 0027, 0028; 0026 sorts after them):
//        node scripts/supabase.mjs db reset --version 20261117210000
//   2. npx tsx scripts/qa-invites-legacy.ts setup
//      writes the old state with the old functions only: a room, its admin,
//      an owner, and invited people exactly as invite() wrote them then (claim,
//      Auth user, invite_issue, membership at once), plus an enrolled member;
//      keeps their link tokens in .stack/.qa-legacy.json (local only, ignored
//      by git) for step 4;
//   3. apply 0026 on top:  node scripts/supabase.mjs migration up --local
//   4. npx tsx scripts/qa-invites-legacy.ts verify
//      walks the old links to the end, relinks and deactivates through the
//      app's own functions, and checks nothing about them changed shape.
// Exits non-zero on any failure. `npm run db:reset` afterwards for a normal stack.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { bindSession, deactivate, enroll, enrollCheck, finishLink, prepareLink, relink } from "@/lib/platform/invite-core";
import { LINK_DELTA_S } from "@/lib/team/link-timing";
import { publishedPort, resolveStack, stackMismatch } from "./lib/local-stack";

process.loadEnvFile(".env.local");
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const PUBLISHABLE = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const host = new URL(URL_).hostname;
if (host !== "localhost" && host !== "127.0.0.1") {
  console.error(`qa-invites-legacy refuses to run against ${host}`);
  process.exit(1);
}
const STACK = resolveStack({ env: process.env, cwd: process.cwd(), repoRoot: process.cwd() });
{
  let port: number | null = null;
  try {
    port = publishedPort(execFileSync("docker", ["port", STACK.dbContainer, "5432/tcp"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    port = null;
  }
  const problem = stackMismatch(STACK, URL_, port);
  if (problem) {
    console.error(`qa-invites-legacy refuses to run: ${problem}`);
    process.exit(1);
  }
}
const PSQL = ["exec", "-i", STACK.dbContainer, "psql", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atq"];
const sql = (statement: string) => execFileSync("docker", [...PSQL, "-c", statement], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const STATE = `${STACK.workdir}/.qa-legacy.json`;
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const svc: SupabaseClient = createClient(URL_, SERVICE, opts);
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
const failures: string[] = [];
async function check(label: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`PASS legacy: ${label}`);
  } catch (e) {
    failures.push(label);
    console.log(`FAIL legacy: ${label} — ${e instanceof Error ? e.message : String(e)}`);
  }
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
function must<T>(r: { data: T; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
}

type Person = { email: string; userId: string; memberId: string; token: string };
type State = { run: string; room: string; admin: string; owner: string; password: string; walker: Person; relinked: Person; deactivated: Person; pendingOwner: Person; enrolled: { email: string; userId: string; memberId: string } };

const hasRoomInvitations = () => sql("select (to_regclass('public.room_invitations') is not null)::text") === "true";

/** An invite exactly as invite() made it before 0026: claim, Auth user, invite_issue (the old function), membership at once. */
async function oldInvite(room: string, admin: string, email: string, isOwner: boolean): Promise<Person> {
  must(await svc.from("invite_claims").insert({ email, organization_id: room, created_by: admin }), "claim");
  const created = await svc.auth.admin.createUser({ email, email_confirm: false, user_metadata: { full_name: "Legacy Person" } });
  if (created.error || !created.data.user) throw new Error(`create user: ${created.error?.message}`);
  const userId = created.data.user.id;
  const token = randomBytes(32).toString("base64url");
  must(await svc.rpc("invite_issue", { p_user_id: userId, p_org: room, p_by: admin, p_actor: "room_admin", p_purpose: "invite", p_link_hash: sha(token) }), "invite_issue");
  const m = must(
    await svc.from("organization_members").insert({ organization_id: room, user_id: userId, is_owner: isOwner, is_active: true, title: "Legacy", module_access: { loads: "view" } }).select("id").single(),
    "membership",
  ) as { id: string };
  return { email, userId, memberId: m.id, token };
}

async function setup() {
  assert(!hasRoomInvitations(), "0026 is already applied: reset with --version 20261117210000 first (see the header)");
  const run = randomBytes(4).toString("hex");
  const password = `qa-legacy-${randomBytes(12).toString("hex")}`;
  const email = (tag: string) => `qa-legacy-${run}-${tag}@example.test`;
  const room = (must(await svc.from("organizations").insert({ name: `qa-legacy ${run}` }).select("id").single(), "room") as { id: string }).id;
  const established = async (tag: string) => {
    const r = await svc.auth.admin.createUser({ email: email(tag), password, email_confirm: true });
    if (r.error || !r.data.user) throw new Error(r.error?.message);
    return r.data.user.id;
  };
  const admin = await established("admin");
  must(await svc.from("organization_members").insert({ organization_id: room, user_id: admin, module_access: { admin: "edit" } }), "admin");
  const owner = await established("owner");
  must(await svc.from("organization_members").insert({ organization_id: room, user_id: owner, is_owner: true, module_access: {} }), "owner");
  const enrolledId = await established("enrolled");
  const em = must(await svc.from("organization_members").insert({ organization_id: room, user_id: enrolledId, module_access: { loads: "edit" } }).select("id").single(), "enrolled") as { id: string };
  const state: State = {
    run,
    room,
    admin,
    owner,
    password,
    walker: await oldInvite(room, admin, email("walker"), false),
    relinked: await oldInvite(room, admin, email("relinked"), false),
    deactivated: await oldInvite(room, admin, email("deactivated"), false),
    pendingOwner: await oldInvite(room, owner, email("pending-owner"), true),
    enrolled: { email: email("enrolled"), userId: enrolledId, memberId: em.id },
  };
  writeFileSync(STATE, JSON.stringify(state), { mode: 0o600 });
  console.log(`legacy state written for run ${run}: 4 un-enrolled members invited the old way, 1 enrolled member`);
}

/** Continue (both steps) and set-password on the bound session, as the app does; δ skipped by moving the link's times back. */
async function walk(token: string, password: string): Promise<{ userId: string; result: string }> {
  const back = (field: string) => sql(`update public.invite_claims set ${field} = ${field} - interval '${LINK_DELTA_S + 1} seconds' where link_hash = '${sha(token)}'`);
  back("link_issued_at");
  const p = await prepareLink(svc, token);
  assert(p.status === "ok", `prepare ${p.status}`);
  back("prepared_at");
  const f = await finishLink(svc, token);
  assert(f.status === "ok", `finish ${f.status}`);
  const client = createClient(URL_, PUBLISHABLE, opts);
  const v = await client.auth.verifyOtp({ type: "magiclink", token_hash: f.authTokenHash });
  assert(!v.error && v.data.session, `verify ${v.error?.message}`);
  const sessionId = JSON.parse(Buffer.from(v.data.session!.access_token.split(".")[1], "base64url").toString()).session_id as string;
  assert(await bindSession(svc, f.userId, sessionId), "session not bound");
  assert((await enrollCheck(svc, f.userId, sessionId)) === "bound", "not bound for enrolment");
  assert(!(await client.auth.updateUser({ password })).error, "password");
  return { userId: f.userId, result: await enroll(svc, f.userId, sessionId) };
}

async function memberOf(room: string, userId: string) {
  return must(await svc.from("organization_members").select("id, is_active, is_owner, title, module_access").eq("organization_id", room).eq("user_id", userId), "members") as {
    id: string;
    is_active: boolean;
    is_owner: boolean;
    title: string | null;
    module_access: Record<string, string>;
  }[];
}

async function verify() {
  assert(existsSync(STATE), "no legacy state: run setup first");
  assert(hasRoomInvitations(), "0026 is not applied: run `node scripts/supabase.mjs migration up --local` first");
  const st = JSON.parse(readFileSync(STATE, "utf8")) as State;
  const room = st.room;
  const lateIds: string[] = [];

  await check("0026 left the old rows alone: memberships, claims, links; no pending rows were made for them", async () => {
    for (const p of [st.walker, st.relinked, st.deactivated, st.pendingOwner]) {
      const m = await memberOf(room, p.userId);
      assert(m.length === 1 && m[0].id === p.memberId && m[0].is_active, `membership of ${p.email}`);
      const c = must(await svc.from("invite_claims").select("link_hash, enrolled_at").eq("user_id", p.userId).single(), "claim") as { link_hash: string | null; enrolled_at: string | null };
      assert(c.link_hash === sha(p.token) && c.enrolled_at === null, `claim of ${p.email}`);
    }
    const rows = must(await svc.from("room_invitations").select("id").eq("organization_id", room), "rows") as unknown[];
    assert(rows.length === 0, `${rows.length} pending rows appeared`);
    const dir = must(await svc.rpc("team_auth_directory", { p_org: room, p_user_ids: [st.walker.userId] }), "directory") as { claim_state: string }[];
    assert(dir[0]?.claim_state === "pending_here", `walker reads ${dir[0]?.claim_state}, not Invited`);
  });

  await check("an un-enrolled person invited before 0026 walks their emailed link to the end: enrolled, the same membership, its rights unchanged", async () => {
    const pw = `${st.password}-walker`;
    const r = await walk(st.walker.token, pw);
    assert(r.userId === st.walker.userId && r.result === "enrolled", `walk: ${r.result}`);
    const m = await memberOf(room, st.walker.userId);
    assert(m.length === 1 && m[0].id === st.walker.memberId && m[0].is_active && m[0].title === "Legacy" && m[0].module_access.loads === "view", `membership ${JSON.stringify(m)}`);
    const dir = must(await svc.rpc("team_auth_directory", { p_org: room, p_user_ids: [st.walker.userId] }), "directory") as { claim_state: string }[];
    assert(dir[0]?.claim_state === "enrolled", `reads ${dir[0]?.claim_state}`);
    const signIn = await createClient(URL_, PUBLISHABLE, opts).auth.signInWithPassword({ email: st.walker.email, password: pw });
    assert(!signIn.error, "cannot sign in with the new password");
    const rows = must(await svc.from("room_invitations").select("id").eq("organization_id", room), "rows") as unknown[];
    assert(rows.length === 0, "enrolment made a pending row");
  });

  await check("a room admin relinks a person invited before 0026: the old link dies, the new one walks to the end", async () => {
    const out = await relink(svc, { organizationId: room, userId: st.relinked.userId, actor: { kind: "room_admin", userId: st.admin } });
    assert(out.kind === "relinked", `got ${out.kind}`);
    assert((await prepareLink(svc, st.relinked.token)).status === "invalid", "the old link still works");
    const token = new URL(out.inviteLink).searchParams.get("token_hash")!;
    const r = await walk(token, `${st.password}-relinked`);
    assert(r.result === "enrolled", `walk ${r.result}`);
    const m = await memberOf(room, st.relinked.userId);
    assert(m.length === 1 && m[0].id === st.relinked.memberId, "membership changed");
  });

  await check("a room admin deactivates a person invited before 0026: the link dies, the account is locked; re-activated and relinked, it walks", async () => {
    const m0 = must(await svc.from("organization_members").select("updated_at").eq("id", st.deactivated.memberId).single(), "m") as { updated_at: string };
    const d = await deactivate(svc, { organizationId: room, memberId: st.deactivated.memberId, expectedUpdatedAt: m0.updated_at, actorId: st.admin });
    assert(d.linkVoided, "no link voided");
    assert((await prepareLink(svc, st.deactivated.token)).status === "invalid", "the link survived the deactivation");
    const u = await svc.auth.admin.getUserById(st.deactivated.userId);
    const banned = (u.data.user as { banned_until?: string } | null)?.banned_until;
    assert(!!banned && Date.parse(banned) > Date.now(), "not locked");
    must(await svc.from("organization_members").update({ is_active: true }).eq("id", st.deactivated.memberId), "re-activate");
    const out = await relink(svc, { organizationId: room, userId: st.deactivated.userId, actor: { kind: "room_admin", userId: st.admin } });
    const r = await walk(new URL(out.inviteLink).searchParams.get("token_hash")!, `${st.password}-deactivated`);
    assert(r.result === "enrolled", `walk ${r.result}`);
  });

  await check("an un-enrolled owner invited before 0026 still counts as an owner; its walk keeps the owner flag", async () => {
    const n = must(await svc.rpc("room_live_owner_count", { p_org: room, p_except_member: null, p_except_invitation: null }), "count") as number;
    assert(n === 2, `live owners ${n}, expected 2 (the owner and the un-enrolled owner member)`);
    const r = await walk(st.pendingOwner.token, `${st.password}-owner`);
    assert(r.result === "enrolled", `walk ${r.result}`);
    const m = await memberOf(room, st.pendingOwner.userId);
    assert(m.length === 1 && m[0].is_owner && m[0].id === st.pendingOwner.memberId, "owner membership changed");
  });

  await check("an enrolled member from before 0026 signs in and reads their room as before", async () => {
    const c = createClient(URL_, PUBLISHABLE, opts);
    const s = await c.auth.signInWithPassword({ email: st.enrolled.email, password: st.password });
    assert(!s.error, `sign in: ${s.error?.message}`);
    const rows = must(await c.from("organization_members").select("id").eq("organization_id", room), "read") as unknown[];
    assert(rows.length >= 3, `reads ${rows.length} members`);
  });

  await check("the old app against the new schema (the minute between the migration and the deploy): an invite made the old way after 0026 walks to the end", async () => {
    const late = await oldInvite(room, st.admin, `qa-legacy-${st.run}-late@example.test`, false);
    lateIds.push(late.userId);
    const rows = must(await svc.from("room_invitations").select("id").eq("organization_id", room), "rows") as unknown[];
    assert(rows.length === 0, "the old flow made a pending row");
    const r = await walk(late.token, `${st.password}-late`);
    assert(r.result === "enrolled", `walk ${r.result}`);
    const m = await memberOf(room, late.userId);
    assert(m.length === 1 && m[0].id === late.memberId && m[0].is_active, "membership changed");
    // The old app's relink and deactivation of such a member, through the replaced invite_issue and member_deactivate.
    const late2 = await oldInvite(room, st.admin, `qa-legacy-${st.run}-late2@example.test`, false);
    lateIds.push(late2.userId);
    const out = await relink(svc, { organizationId: room, userId: late2.userId, actor: { kind: "room_admin", userId: st.admin } });
    assert((await prepareLink(svc, late2.token)).status === "invalid", "the old link survived the relink");
    const m0 = must(await svc.from("organization_members").select("updated_at").eq("id", late2.memberId).single(), "m") as { updated_at: string };
    assert((await deactivate(svc, { organizationId: room, memberId: late2.memberId, expectedUpdatedAt: m0.updated_at, actorId: st.admin })).linkVoided, "no link voided");
    assert((await prepareLink(svc, new URL(out.inviteLink).searchParams.get("token_hash")!)).status === "invalid", "the relinked link survived the deactivation");
  });

  // Clean up the throwaway room and accounts.
  must(await svc.from("organizations").delete().eq("id", room), "delete room");
  for (const id of [st.admin, st.owner, st.walker.userId, st.relinked.userId, st.deactivated.userId, st.pendingOwner.userId, st.enrolled.userId, ...lateIds]) await svc.auth.admin.deleteUser(id);
  writeFileSync(STATE, "{}");
}

async function main() {
  const phase = process.argv[2];
  if (phase === "setup") await setup();
  else if (phase === "verify") await verify();
  else throw new Error("usage: qa-invites-legacy.ts setup|verify");
  await sleep(0);
  console.log(`\n${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => {
  console.error(`qa-invites-legacy stopped: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
