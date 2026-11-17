// The invite flow against the LOCAL Supabase stack (Task 7, fix round 3).
//
// Runs the real functions of src/lib/platform/invite-core.ts (the ones
// src/lib/platform/invites.ts calls with its service client) and checks what
// they leave in the database and in Auth. Continue and set-password are server
// actions bound to cookies; this script replays them with the same core calls
// in the same order (prepareLink, finishLink, verifyOtp on the visitor's own
// client, bindSession; enrollCheck, updateUser, enroll). To keep the run short
// the waits between Continue's steps are skipped by moving link_issued_at /
// prepared_at back with the service client; two checks really wait (one of
// them with a sign-in held back until after the issue, the "late session").
// A few facts Auth does not expose (session creation times, waiting locks,
// last_sign_in_at) are read or set through psql inside the local database
// container. Throwaway rooms and users are removed afterwards; exits non-zero
// on any failure.
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isFreshLinkSession } from "@/lib/auth/link-session";
import {
  acceptInvitation,
  bindNewInvitation,
  declineInvitation,
  getInvitation,
  invitationByLink,
  issueInvitationLink,
  linkGrantHolds,
  touchInvitation,
  updateInvitation,
} from "@/lib/platform/invitation-core";
import { bindSession, deactivate, enroll, enrollCheck, finishLink, invite, issueRowLink, prepareLink, relink, startInvite, type InviteRequest } from "@/lib/platform/invite-core";
import { memberActiveAuditPayload } from "@/lib/team/invite-notice";
import { LINK_DELTA_S } from "@/lib/team/link-timing";
import { publishedPort, resolveStack, stackMismatch } from "./lib/local-stack";

process.loadEnvFile(".env.local");
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const PUBLISHABLE = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!URL_ || !PUBLISHABLE || !SERVICE || !process.env.NEXT_PUBLIC_SITE_URL) {
  console.error("qa-invites needs the Supabase keys and NEXT_PUBLIC_SITE_URL in .env.local (npm run env:local).");
  process.exit(1);
}
const host = new URL(URL_).hostname;
if (host !== "localhost" && host !== "127.0.0.1") {
  console.error(`qa-invites refuses to run against ${host}: only localhost or 127.0.0.1.`);
  process.exit(1);
}

// The ACTIVE stack's database container; psql runs inside it. The stack is the one `npm run db:*`
// uses (SUPABASE_WORKDIR, else this repository), and before any SQL the container and the API URL
// above are checked to belong to it: otherwise SQL would go to one stack and the API calls to another.
const STACK = (() => {
  try {
    // npm runs every script from the package root, which is also the CLI's default workdir.
    return resolveStack({ env: process.env, cwd: process.cwd(), repoRoot: process.cwd() });
  } catch (e) {
    console.error(`qa-invites: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
})();
{
  // The API port first: on a mismatch no container is touched at all.
  const early = stackMismatch(STACK, URL_, STACK.dbPort);
  const port = early ? null : (() => {
    try {
      return publishedPort(execFileSync("docker", ["port", STACK.dbContainer, "5432/tcp"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
    } catch {
      return null;
    }
  })();
  const problem = early ?? stackMismatch(STACK, URL_, port);
  if (problem) {
    console.error(`qa-invites refuses to run: ${problem}`);
    process.exit(1);
  }
}
const DB_CONTAINER = STACK.dbContainer;
const PSQL = ["exec", "-i", DB_CONTAINER, "psql", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atq"];

const PREFIX = "qa-inv";
const RUN = randomBytes(4).toString("hex");
const PASSWORD = `${PREFIX}-${randomBytes(12).toString("hex")}`;
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const svc: SupabaseClient = createClient(URL_, SERVICE, opts);
const email = (tag: string) => `${PREFIX}-${RUN}-${tag}@example.test`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * This script's room admins invite far more than INVITE_DAILY_CAP_PER_ADMIN people in one run (0029,
 * room_invitation_create: invite_daily_cap): before each check, the run's earlier rows are moved two days
 * back, all alike (their order stays), so only the cap's own check meets the cap. Nothing here reads a
 * pending row's creation time otherwise.
 */
async function outOfTodaysCap(): Promise<void> {
  const rows = await svc.from("room_invitations").select("id, created_at").like("email", `${PREFIX}-${RUN}-%`).gt("created_at", new Date(Date.now() - 86400_000).toISOString());
  if (rows.error) throw new Error(`age rows: ${rows.error.message}`);
  for (const r of (rows.data ?? []) as { id: string; created_at: string }[]) {
    const moved = await svc.from("room_invitations").update({ created_at: new Date(Date.parse(r.created_at) - 2 * 86400_000).toISOString() }).eq("id", r.id);
    if (moved.error) throw new Error(`age row: ${moved.error.message}`);
  }
}

let passed = 0;
const failures: string[] = [];
/** QA_INVITES_ONLY=<text>: run only the checks whose label contains it (for a focused rerun; `npm run qa:rls` runs all). */
const ONLY = process.env.QA_INVITES_ONLY ?? "";
async function check(label: string, fn: () => Promise<void>) {
  if (ONLY && !label.includes(ONLY)) return;
  try {
    await outOfTodaysCap();
    await fn();
    passed++;
    console.log(`PASS invites: ${label}`);
  } catch (e) {
    failures.push(label);
    console.log(`FAIL invites: ${label} — ${e instanceof Error ? e.message : String(e)}`);
  }
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
async function refused(p: Promise<unknown>, code: string) {
  try {
    await p;
  } catch (e) {
    const got = (e as { code?: string }).code;
    assert(got === code, `expected ${code}, got ${got ?? (e as Error).message}`);
    return;
  }
  throw new Error(`expected ${code}, got success`);
}
function must<T>(r: { data: T; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
}

// ── facts read back ───────────────────────────────────────────────────────
async function userIdOf(e: string): Promise<string | null> {
  return must(await svc.rpc("auth_user_by_email", { p_email: e }), "lookup") as string | null;
}
async function roomsOf(userId: string | null): Promise<string[]> {
  if (!userId) return [];
  const rows = must(await svc.from("organization_members").select("organization_id").eq("user_id", userId), "memberships") as { organization_id: string }[];
  return rows.map((r) => r.organization_id).sort();
}
type ClaimRow = { email: string; organization_id: string; user_id: string | null; link_hash: string | null; enrolled_at: string | null; enroll_session_id: string | null };
async function claimOf(userId: string): Promise<ClaimRow | null> {
  return must(await svc.from("invite_claims").select("email, organization_id, user_id, link_hash, enrolled_at, enroll_session_id").eq("user_id", userId).maybeSingle(), "claim") as ClaimRow | null;
}
async function claimsByEmail(e: string): Promise<ClaimRow[]> {
  return must(await svc.from("invite_claims").select("email, organization_id, user_id, link_hash, enrolled_at, enroll_session_id").eq("email", e), "claims") as ClaimRow[];
}
type InvitationDbRow = { id: string; user_id: string | null; status: string; link_hash: string | null; full_name: string; is_active: boolean; updated_at: string };
async function invitationOf(room: string, e: string): Promise<InvitationDbRow> {
  return must(await svc.from("room_invitations").select("id, user_id, status, link_hash, full_name, is_active, updated_at").eq("organization_id", room).eq("email", e.toLowerCase()).single(), "invitation") as InvitationDbRow;
}
/**
 * The invite state the team screen shows for this person in `room`: a member's from team_auth_directory; for
 * a new account invited after 0026, which has no membership until it enrols, from its pending row and claim
 * (the same names: pending_here, enrolled, mismatch).
 */
async function claimState(room: string, userId: string): Promise<string> {
  const rows = must(await svc.rpc("team_auth_directory", { p_org: room, p_user_ids: [userId] }), "directory") as { claim_state: string }[];
  if (rows.length === 1) return rows[0].claim_state;
  assert(rows.length === 0, `directory rows ${rows.length}`);
  const row = await pendingRowOf(room, userId);
  assert(row, "neither a member nor a pending row");
  const c = await claimOf(userId);
  const authEmail = (await svc.auth.admin.getUserById(userId)).data.user?.email?.toLowerCase();
  if (!c) return "none";
  if (c.email !== authEmail) return "mismatch";
  return c.enrolled_at ? "enrolled" : c.organization_id === room ? "pending_here" : "pending_elsewhere";
}
type PendingRow = { id: string; updated_at: string; is_active: boolean; is_owner: boolean; title: string | null; module_access: Record<string, string>; status: string; kind: string | null };
/** A new account's pending row in `room` (0026: the invite's anchor until the password is set), or null. */
async function pendingRowOf(room: string, userId: string): Promise<PendingRow | null> {
  return must(
    await svc.from("room_invitations").select("id, updated_at, is_active, is_owner, title, module_access, status, kind").eq("organization_id", room).eq("user_id", userId).eq("kind", "new").maybeSingle(),
    "pending row",
  ) as PendingRow | null;
}
async function bannedNow(userId: string): Promise<boolean> {
  const u = await svc.auth.admin.getUserById(userId);
  const b = (u.data.user as { banned_until?: string } | null)?.banned_until;
  return !!b && Date.parse(b) > Date.now();
}
async function signIn(e: string, password: string) {
  return createClient(URL_, PUBLISHABLE, opts).auth.signInWithPassword({ email: e, password });
}
async function alive(client: SupabaseClient): Promise<boolean> {
  return !!(await client.auth.getUser()).data.user;
}
/** What a raw access token can do through PostgREST in room `room`: rows read, rows written. */
async function tokenPower(token: string, room: string): Promise<{ read: number; wrote: number }> {
  const db = createClient(URL_, PUBLISHABLE, { ...opts, global: { headers: { Authorization: `Bearer ${token}` } } });
  const r = await db.from("organization_members").select("id").eq("organization_id", room);
  const w = await db.from("organization_members").update({ title: "qa-inv forged" }, { count: "exact" }).eq("organization_id", room);
  return { read: r.data?.length ?? 0, wrote: w.count ?? 0 };
}
function tokenOf(link: string): string {
  const u = new URL(link);
  assert(u.pathname === "/auth/callback" && u.searchParams.get("type") === "invite", `unexpected link ${u.pathname}`);
  return u.searchParams.get("token_hash")!;
}
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
/** Skips the δ waits: moves the link's issue (and preparation) back in time. */
async function age(token: string, field: "link_issued_at" | "prepared_at", seconds: number) {
  const row = must(await svc.from("invite_claims").select(field).eq("link_hash", sha(token)).single(), "age read") as Record<string, string>;
  must(await svc.from("invite_claims").update({ [field]: new Date(Date.parse(row[field]) - seconds * 1000).toISOString() }).eq("link_hash", sha(token)), "age write");
}

/** One SQL statement as the local superuser; the value of the last row (psql -At). Only uuids and literals of this script go in. */
function sql(statement: string): string {
  return execFileSync("docker", [...PSQL, "-c", statement], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
const UUID = /^[0-9a-f-]{36}$/;
const q = (id: string) => {
  assert(UUID.test(id), `not a uuid: ${id}`);
  return `'${id}'`;
};

/**
 * Holds `lock` in a second database connection until `release()`. The server
 * ends the transaction by itself after 8 s idle, so a crashed run cannot leave
 * Auth blocked.
 */
async function holdLock(lock: string, idleTimeout = "8s"): Promise<{ pid: number; release: () => Promise<void> }> {
  const p = spawn("docker", PSQL, { stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  let err = "";
  const exited = new Promise<number | null>((r) => p.on("exit", r));
  const locked = new Promise<void>((resolve, reject) => {
    p.stdout.on("data", (d) => {
      out += String(d);
      if (out.includes("LOCKED")) resolve();
    });
    p.stderr.on("data", (d) => (err += String(d)));
    void exited.then((code) => reject(new Error(`lock holder exited (${code}): ${err.trim()}`)));
    setTimeout(() => reject(new Error("lock not taken within 5 s")), 5000);
  });
  // The holder's backend pid comes first: a check can then wait on exactly this holder (pg_blocking_pids).
  p.stdin.write(`select 'PID ' || pg_backend_pid();\nbegin;\nset local idle_in_transaction_session_timeout = '${idleTimeout}';\n${lock};\n\\echo LOCKED\n`);
  await locked;
  const pid = Number(/PID (\d+)/.exec(out)?.[1]);
  if (!Number.isInteger(pid)) throw new Error(`lock holder gave no pid: ${out.trim()}`);
  return {
    pid,
    release: async () => {
      p.stdin.end("commit;\n");
      await exited;
    },
  };
}

type Session = { client: SupabaseClient; accessToken: string; sessionId: string; userId: string };
const sessionIdOf = (t: string) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString()).session_id as string;

/** Continue (both steps) as finishFromLink does it; `hook` runs between the steps (race checks). */
async function continueWithLink(link: string, opts2: { wait?: boolean; hook?: () => Promise<void> } = {}): Promise<Session> {
  const token = tokenOf(link);
  if (opts2.wait) await sleep(LINK_DELTA_S * 1000 + 300);
  else await age(token, "link_issued_at", LINK_DELTA_S + 1);
  const p = await prepareLink(svc, token);
  assert(p.status === "ok", `prepare ${p.status}`);
  await opts2.hook?.();
  if (opts2.wait) await sleep(LINK_DELTA_S * 1000 + 300);
  else await age(token, "prepared_at", LINK_DELTA_S + 1);
  await opts2.hook?.();
  const f = await finishLink(svc, token);
  assert(f.status === "ok", `finish ${f.status}`);
  const client = createClient(URL_, PUBLISHABLE, opts);
  const v = await client.auth.verifyOtp({ type: "magiclink", token_hash: f.authTokenHash });
  assert(!v.error && v.data.session && v.data.user?.id === f.userId, `verify: ${v.error?.message}`);
  const sessionId = sessionIdOf(v.data.session.access_token);
  assert(await bindSession(svc, f.userId, sessionId), "session not bound");
  return { client, accessToken: v.data.session.access_token, sessionId, userId: f.userId };
}
/** Set-password on our page, as setInitialPassword does it. */
async function setPasswordOnPage(s: Session, password: string): Promise<"enrolled" | "wrong_session" | "free"> {
  const binding = await enrollCheck(svc, s.userId, s.sessionId);
  if (binding === "wrong_session") return "wrong_session";
  const upd = await s.client.auth.updateUser({ password });
  assert(!upd.error, `update password: ${upd.error?.message}`);
  return binding === "bound" ? ((await enroll(svc, s.userId, s.sessionId)) as "enrolled") : "free";
}

// ── setup and cleanup ─────────────────────────────────────────────────────
async function sweep() {
  must(await svc.from("organizations").delete().like("name", `${PREFIX} %`), "delete rooms");
  for (let page = 1; ; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`list users: ${error.message}`);
    for (const user of data.users) {
      if (user.email?.startsWith(`${PREFIX}-`) && user.email.endsWith("@example.test")) {
        const del = await svc.auth.admin.deleteUser(user.id);
        if (del.error) throw new Error(`delete user: ${del.error.message}`);
      }
    }
    if (data.users.length < 1000) break;
  }
}
async function established(tag: string): Promise<string> {
  const { data, error } = await svc.auth.admin.createUser({ email: email(tag), password: PASSWORD, email_confirm: true });
  if (error) throw new Error(`create ${tag}: ${error.message}`);
  return data.user.id;
}
async function signedInClient(e: string, password: string): Promise<{ client: SupabaseClient; accessToken: string }> {
  const client = createClient(URL_, PUBLISHABLE, opts);
  const s = await client.auth.signInWithPassword({ email: e, password });
  assert(!s.error, `sign in ${e}: ${s.error?.message}`);
  return { client, accessToken: s.data.session!.access_token };
}

/** Everything that left the flow (outcomes, links): checked at the end for tokens outside the link itself. */
const emitted: { outcome: string; token: string }[] = [];

async function main() {
  const [A, B] = (must(await svc.from("organizations").insert([{ name: `${PREFIX} ${RUN} A` }, { name: `${PREFIX} ${RUN} B` }]).select("id, name").order("name"), "rooms") as { id: string }[]).map((r) => r.id);
  const memberOfA = await established("member-a");
  must(await svc.from("organization_members").insert({ organization_id: A, user_id: memberOfA, module_access: { admin: "edit" } }), "member of A");
  const adminOfB = await established("admin-b");
  must(await svc.from("organization_members").insert({ organization_id: B, user_id: adminOfB, module_access: { admin: "edit" } }), "admin of B");
  const platform = await established("platform");
  must(await svc.from("platform_admins").insert({ user_id: platform }), "platform admin");
  const loner = await established("loner");

  const req = (room: string, e: string, actor: InviteRequest["actor"], addExisting = false, isOwner = false): InviteRequest => ({
    organizationId: room,
    email: e,
    fullName: "QA Person",
    title: null,
    moduleAccess: { loads: "view" },
    isOwner,
    actor,
    addExisting,
  });
  const roomAdminA = { kind: "room_admin" as const, userId: memberOfA };
  const roomAdminB = { kind: "room_admin" as const, userId: adminOfB };
  const platformActor = { kind: "platform" as const, userId: platform };
  const inviteNoted = async (r: InviteRequest) => {
    const out = await invite(svc, r);
    emitted.push({ outcome: JSON.stringify({ ...out, inviteLink: undefined }), token: tokenOf(out.inviteLink) });
    return out;
  };
  const relinkNoted = async (input: Parameters<typeof relink>[1]) => {
    const out = await relink(svc, input);
    emitted.push({ outcome: JSON.stringify({ ...out, inviteLink: undefined }), token: tokenOf(out.inviteLink) });
    return out;
  };

  // (a), (b): a room never takes an existing account over; it invites it (migration 0026), and nothing on the account changes
  await check("(a) room B invites the email of room A's member: a room invitation, nothing on the account; again: already_member", async () => {
    const before = await signedInClient(email("member-a"), PASSWORD);
    const out = await inviteNoted(req(B, email("member-a"), roomAdminB));
    assert(out.kind === "invited" && out.delivered && out.userId === memberOfA && !out.voided, `got ${JSON.stringify({ ...out, inviteLink: undefined })}`);
    await refused(inviteNoted(req(B, email("member-a"), roomAdminB, true)), "already_member");
    assert(JSON.stringify(await roomsOf(memberOfA)) === JSON.stringify([A]), "memberships changed");
    assert((await claimsByEmail(email("member-a"))).length === 0, "a claim was created");
    assert(!(await bannedNow(memberOfA)) && (await alive(before.client)), "the account was locked or its session ended");
    assert(!(await signIn(email("member-a"), PASSWORD)).error, "the password changed");
    const row = await invitationOf(B, email("member-a"));
    assert(row.user_id === memberOfA && row.status === "pending" && row.link_hash === sha(tokenOf(out.inviteLink)) && row.full_name === "QA Person", `invitation ${JSON.stringify(row)}`);
  });
  await check("(b) a platform admin's email and an established account in no room: the same outcome; the platform admin's is never sent; nothing touched", async () => {
    const pa = await inviteNoted(req(B, email("platform"), roomAdminB));
    const lone = await inviteNoted(req(B, email("loner").toUpperCase(), roomAdminB, true));
    assert(pa.kind === "invited" && lone.kind === "invited", "not invitations");
    assert(!pa.delivered && lone.delivered, `delivered: platform ${pa.delivered}, loner ${lone.delivered}`);
    assert((await invitationOf(B, email("platform"))).link_hash === null, "a link was stored for the platform admin");
    assert((await invitationByLink(svc, tokenOf(pa.inviteLink))) === null, "the look-alike link opens something");
    assert((await roomsOf(platform)).length === 0 && (await roomsOf(loner)).length === 0, "added to a room");
    assert(!(await signIn(email("loner"), PASSWORD)).error, "the established account was voided");
  });

  // (c), (d): claims arbitrate between rooms
  await check("(c) A's new invite locks the account until Continue; B's invite is an invitation that changes nothing; A's link works", async () => {
    const e = email("pending-a");
    const res = await inviteNoted(req(A, e, roomAdminA));
    assert(res.kind === "created", `got ${res.kind}`);
    assert(await bannedNow(res.userId), "the new account is not locked before Continue");
    const other = await inviteNoted(req(B, e, roomAdminB));
    assert(other.kind === "invited" && other.delivered && other.userId === res.userId, `B got ${other.kind}`);
    assert((await prepareLink(svc, tokenOf(res.inviteLink))).status === "too_young", "B's invitation touched A's link");
    // H1 (0026): no membership until the password is set; the pending row is the invite's anchor.
    assert((await roomsOf(res.userId)).length === 0, "a membership before enrolment");
    assert((await pendingRowOf(A, res.userId))?.status === "pending", "no pending row");
    const s = await continueWithLink(res.inviteLink);
    assert(!(await bannedNow(res.userId)), "still banned after Continue");
    assert((await claimState(A, res.userId)) === "pending_here", "should be Invited until a password is set");
    const claims = JSON.parse(Buffer.from(s.accessToken.split(".")[1], "base64url").toString());
    assert(isFreshLinkSession(claims, Math.floor(Date.now() / 1000)), "Continue's session would not reach set-password");
  });
  await check("(d) the same new email invited by A and B at once, 6 rounds: both succeed; one claim, one membership, one working set-password link, one invitation", async () => {
    for (let round = 0; round < 6; round++) {
      const e = email(`race-${round}`);
      const results = await Promise.allSettled([inviteNoted(req(A, e, roomAdminA)), inviteNoted(req(B, e, roomAdminB))]);
      const outs = results.map((r) => (r.status === "fulfilled" ? r.value : null));
      assert(outs.every((o) => o !== null), `round ${round}: refused ${JSON.stringify(results.map((r) => (r.status === "rejected" ? (r.reason as { code?: string }).code : "ok")))}`);
      const kinds = outs.map((o) => o!.kind).sort();
      assert(JSON.stringify(kinds) === JSON.stringify(["created", "invited"]), `round ${round}: ${kinds.join(", ")}`);
      const winner = outs.find((o) => o!.kind === "created")!;
      const winnerRoom = outs[0]!.kind === "created" ? A : B;
      const claims = await claimsByEmail(e);
      assert(claims.length === 1 && claims[0].organization_id === winnerRoom && claims[0].user_id === winner.userId, `round ${round}: claims`);
      assert((await roomsOf(winner.userId)).length === 0 && (await pendingRowOf(winnerRoom, winner.userId))?.status === "pending", `round ${round}: memberships or pending row`);
      await continueWithLink(winner.inviteLink);
    }
  });

  // resumes
  await check("a half-finished create (claim, then an unbound unconfirmed user) resumes for its own room; another room gets an invitation", async () => {
    const e = email("half-done");
    must(await svc.from("invite_claims").insert({ email: e, organization_id: A, created_by: memberOfA }), "claim");
    const made = await svc.auth.admin.createUser({ email: e, email_confirm: false });
    assert(!made.error, "create user");
    assert((await inviteNoted(req(B, e, roomAdminB))).kind === "invited", "B was not given an invitation");
    const res = await inviteNoted(req(A, e, roomAdminA));
    assert(res.kind === "resumed" && res.userId === made.data.user!.id, `got ${res.kind}`);
    await continueWithLink(res.inviteLink);
  });
  for (const [label, mutate] of [
    ["created before the claim", async (id: string) => void id],
    // Signed in once but never confirmed (Auth refuses a password sign-in to an unconfirmed address, so the stamp is set directly).
    ["already signed in once", async (id: string) => {
      sql(`update auth.users set last_sign_in_at = now() where id = ${q(id)} and email_confirmed_at is null`);
      assert(sql(`select (last_sign_in_at is not null and email_confirmed_at is null)::text from auth.users where id = ${q(id)}`) === "true", "the shape is not 'signed in, unconfirmed'");
    }],
    ["confirmed", async (id: string) => void (await svc.auth.admin.updateUserById(id, { email_confirm: true }))],
  ] as const) {
    await check(`the half-finished shape is established (an invitation, nothing touched) when the user was ${label}`, async () => {
      const tag = label === "already signed in once" ? "half-signed" : `half-${label.split(" ")[0]}`;
      const e = email(tag);
      const before = label === "created before the claim";
      let id = "";
      if (before) id = (await svc.auth.admin.createUser({ email: e, email_confirm: false })).data.user!.id;
      if (before) await sleep(20);
      must(await svc.from("invite_claims").insert({ email: e, organization_id: A, created_by: memberOfA }), "claim");
      if (!before) id = (await svc.auth.admin.createUser({ email: e, email_confirm: false })).data.user!.id;
      await mutate(id);
      assert((await inviteNoted(req(A, e, roomAdminA))).kind === "invited", "not an invitation");
      assert((await roomsOf(id)).length === 0 && !(await bannedNow(id)), "the account was touched");
    });
  }
  await check("a create that died before the Auth user is finished by the same room", async () => {
    const e = email("no-user-yet");
    must(await svc.from("invite_claims").insert({ email: e, organization_id: A, created_by: memberOfA }), "claim");
    const early = await inviteNoted(req(B, e, roomAdminB));
    assert(early.kind === "invited" && !early.delivered && early.userId === "", "B's invitation should be recorded unbound and unsent");
    assert((await userIdOf(e)) === null, "B created the account");
    const res = await inviteNoted(req(A, e, roomAdminA));
    assert(res.kind === "resumed", `got ${res.kind}`);
    await continueWithLink(res.inviteLink);
  });
  await check("a create that died before its pending row was bound is resumed; the first link dies", async () => {
    const e = email("no-member-yet");
    const first = await inviteNoted(req(A, e, roomAdminA));
    must(await svc.from("room_invitations").delete().eq("organization_id", A).eq("user_id", first.userId), "drop the pending row");
    const again = await inviteNoted(req(A, e, roomAdminA));
    assert(again.kind === "resumed" && again.userId === first.userId, `got ${again.kind}`);
    assert((await prepareLink(svc, tokenOf(first.inviteLink))).status === "invalid", "the first link still works");
    await continueWithLink(again.inviteLink);
  });
  await check("an already-member email gets already_member; the platform issues again for an existing membership", async () => {
    await refused(inviteNoted(req(A, email("member-a"), roomAdminA)), "already_member");
    await refused(inviteNoted(req(A, email("member-a"), platformActor)), "already_member");
  });

  // Continue's refusals
  await check("Continue: wrong token, too young, step 2 before step 1, step 2 too soon, idempotent step 1, spent, expired", async () => {
    const res = await inviteNoted(req(A, email("steps"), roomAdminA));
    const token = tokenOf(res.inviteLink);
    assert((await prepareLink(svc, randomBytes(32).toString("base64url"))).status === "invalid", "wrong token accepted");
    assert((await prepareLink(svc, "short")).status === "invalid", "malformed token accepted");
    assert((await prepareLink(svc, token)).status === "too_young", "a fresh link was prepared");
    assert((await finishLink(svc, token)).status === "not_prepared", "finish without prepare");
    await age(token, "link_issued_at", LINK_DELTA_S + 1);
    const p1 = await prepareLink(svc, token);
    assert(p1.status === "ok", `prepare ${p1.status}`);
    assert((await finishLink(svc, token)).status === "too_young", "finish right after prepare");
    await sleep(1100);
    const p2 = await prepareLink(svc, token);
    assert(p2.status === "ok" && p2.preparedAt === p1.preparedAt, "a second press moved prepared_at");
    await age(token, "prepared_at", LINK_DELTA_S + 1);
    const f = await finishLink(svc, token);
    assert(f.status === "ok", `finish ${f.status}`);
    assert((await prepareLink(svc, token)).status === "invalid" && (await finishLink(svc, token)).status === "invalid", "a spent link was accepted");
    const old = await relinkNoted({ organizationId: A, userId: res.userId, actor: roomAdminA });
    await age(tokenOf(old.inviteLink), "link_issued_at", 7 * 24 * 3600 + 5);
    assert((await prepareLink(svc, tokenOf(old.inviteLink))).status === "expired", "a link older than 7 days was accepted");
  });
  await check("Continue really waits δ between the steps (no clock tricks)", async () => {
    const res = await inviteNoted(req(A, email("real-wait"), roomAdminA));
    const t0 = Date.now();
    const s = await continueWithLink(res.inviteLink, { wait: true });
    assert(Date.now() - t0 >= 2 * LINK_DELTA_S * 1000, "finished early");
    assert(await alive(s.client), "no session");
  });

  // A genuinely late session (carried fix 5). Auth checks the password, then
  // writes its audit row and the session in one transaction. Holding a lock on
  // auth.audit_log_entries from a second connection keeps that transaction
  // waiting, so the session it creates appears only after our issue has
  // committed: exactly what δ exists for.
  const lateSession = async (waits: "real" | "skipped") => {
    const tag = `late-${waits}`;
    const e = email(tag);
    const id = await established(tag);
    must(await svc.from("organization_members").insert({ organization_id: A, user_id: id, module_access: { admin: "edit" } }), "member");
    const lateClient = createClient(URL_, PUBLISHABLE, opts);
    let issuedAt = "";
    let link = "";
    const lock = await holdLock("lock table auth.audit_log_entries in share row exclusive mode");
    let pending: ReturnType<SupabaseClient["auth"]["signInWithPassword"]>;
    try {
      pending = lateClient.auth.signInWithPassword({ email: e, password: PASSWORD });
      // The sign-in has passed the password check and waits on the lock.
      for (let i = 0; i < 40 && sql("select count(*) from pg_locks where not granted and relation = 'auth.audit_log_entries'::regclass") === "0"; i++) await sleep(50);
      assert(sql("select count(*) from pg_locks where not granted and relation = 'auth.audit_log_entries'::regclass") !== "0", "the sign-in never waited on the lock");
      const out = await Promise.race([relinkNoted({ organizationId: A, userId: id, actor: platformActor }), sleep(4000).then(() => null)]);
      assert(out, "the issue did not commit while the sign-in waited");
      link = out.inviteLink;
      issuedAt = sql(`select link_issued_at from public.invite_claims where user_id = ${q(id)}`);
      if (waits === "skipped") {
        // Both Continue steps at once, before the late session exists (the DB steps only: minting the visitor's sign-in would wait on the same lock).
        const token = tokenOf(link);
        await age(token, "link_issued_at", LINK_DELTA_S + 1);
        assert((await prepareLink(svc, token)).status === "ok", "prepare");
        await age(token, "prepared_at", LINK_DELTA_S + 1);
        const f = must(await svc.rpc("invite_finish", { p_link_hash: sha(token), p_min_age_s: LINK_DELTA_S, p_max_age_s: 7 * 24 * 3600 }), "finish") as { status: string }[];
        assert(f[0]?.status === "ok", `finish ${f[0]?.status}`);
      }
    } finally {
      await lock.release();
    }
    const signedIn = await pending!;
    assert(!signedIn.error && signedIn.data.session, `the held sign-in got no session: ${signedIn.error?.message}`);
    const token = signedIn.data.session.access_token;
    assert(/^[0-9 :.+-]+$/.test(issuedAt), `issue time ${issuedAt}`);
    const after = sql(`select (created_at > '${issuedAt}'::timestamptz)::text from auth.sessions where id = ${q(sessionIdOf(token))}`);
    assert(after === "true", `the session is not later than the issue (${after || "no session row"})`);
    // The late session sets a password of its own (Auth allows it for a live session, banned or not).
    const lateSecret = `${PASSWORD}-late-${waits}`;
    assert(!(await lateClient.auth.updateUser({ password: lateSecret })).error, "the late session could not set a password");
    return { e, id, link, lateClient, token, lateSecret };
  };
  await check("a late session (created after the issue) and its password are dead after Continue with the real waits", async () => {
    const l = await lateSession("real");
    const bound = await continueWithLink(l.link, { wait: true });
    assert(!(await alive(l.lateClient)), "the late session is alive");
    const p = await tokenPower(l.token, A);
    assert(p.read === 0 && p.wrote === 0, `the late token reads ${p.read} / writes ${p.wrote}`);
    assert(!!(await signIn(l.e, l.lateSecret)).error, "the late session's password signs in");
    assert(!!(await signIn(l.e, PASSWORD)).error, "the pre-issue password signs in");
    assert(await alive(bound.client), "the bound session is gone");
  });
  await check("the same late session survives when Continue's waits are skipped (so the δ gaps are what ends it)", async () => {
    const l = await lateSession("skipped");
    assert(await alive(l.lateClient), "the late session died anyway: this check proves nothing");
    assert((await tokenPower(l.token, A)).read > 0, "the late token reads nothing");
    assert(!(await signIn(l.e, l.lateSecret)).error, "the late session's password does not sign in");
  });
  // Carried fix (a) of Task 9: the same held sign-in, released only after step 1 (prepare) has
  // committed, so the session lands between prepare and finish. Only step 2 (finish) can end it:
  // if invite_finish stopped deleting sessions, this check fails while the two above still pass
  // (their session lands before prepare, which ends it too). Step 1 runs while the lock is held,
  // with link_issued_at aged for that step only; the gap before step 2 is waited for real.
  await check("a late session that lands between Continue's steps (after prepare, before finish) and its password are dead after finish", async () => {
    const tag = "late-mid";
    const e = email(tag);
    const id = await established(tag);
    must(await svc.from("organization_members").insert({ organization_id: A, user_id: id, module_access: { admin: "edit" } }), "member");
    const lateClient = createClient(URL_, PUBLISHABLE, opts);
    let link = "";
    // Longer than the default 8 s: the hold must outlast the issue and step 1 even on a busy machine.
    const lock = await holdLock("lock table auth.audit_log_entries in share row exclusive mode", "15s");
    let pending: ReturnType<SupabaseClient["auth"]["signInWithPassword"]>;
    try {
      pending = lateClient.auth.signInWithPassword({ email: e, password: PASSWORD });
      for (let i = 0; i < 40 && sql("select count(*) from pg_locks where not granted and relation = 'auth.audit_log_entries'::regclass") === "0"; i++) await sleep(50);
      assert(sql("select count(*) from pg_locks where not granted and relation = 'auth.audit_log_entries'::regclass") !== "0", "the sign-in never waited on the lock");
      const out = await Promise.race([relinkNoted({ organizationId: A, userId: id, actor: platformActor }), sleep(4000).then(() => null)]);
      assert(out, "the issue did not commit while the sign-in waited");
      link = out.inviteLink;
      await age(tokenOf(link), "link_issued_at", LINK_DELTA_S + 1);
      const p = await Promise.race([prepareLink(svc, tokenOf(link)), sleep(4000).then(() => null)]);
      assert(p?.status === "ok", `step 1 did not commit while the sign-in waited: ${p?.status ?? "timeout"}`);
    } finally {
      await lock.release();
    }
    const signedIn = await pending!;
    assert(!signedIn.error && signedIn.data.session, `the held sign-in got no session: ${signedIn.error?.message}`);
    const lateToken = signedIn.data.session.access_token;
    const preparedAt = sql(`select prepared_at from public.invite_claims where user_id = ${q(id)}`);
    assert(/^[0-9 :.+-]+$/.test(preparedAt), `prepared_at ${preparedAt}`);
    const after = sql(`select (created_at > '${preparedAt}'::timestamptz)::text from auth.sessions where id = ${q(sessionIdOf(lateToken))}`);
    assert(after === "true", `the session is not later than step 1 (${after || "no session row"})`);
    const lateSecret = `${PASSWORD}-late-mid`;
    assert(!(await lateClient.auth.updateUser({ password: lateSecret })).error, "the late session could not set a password");
    assert(await alive(lateClient), "the late session died before step 2: this check proves nothing about finish");
    // Step 2, after the real δ from step 1, then the visitor's sign-in as finishFromLink does it.
    await sleep(LINK_DELTA_S * 1000 + 300);
    const f = await finishLink(svc, tokenOf(link));
    assert(f.status === "ok", `finish ${f.status}`);
    assert(!(await alive(lateClient)), "the late session survived finish");
    const pw = await tokenPower(lateToken, A);
    assert(pw.read === 0 && pw.wrote === 0, `the late token reads ${pw.read} / writes ${pw.wrote} after finish`);
    assert(!!(await signIn(e, lateSecret)).error, "the late session's password signs in after finish");
    const client = createClient(URL_, PUBLISHABLE, opts);
    const v = await client.auth.verifyOtp({ type: "magiclink", token_hash: f.authTokenHash });
    assert(!v.error && v.data.session, `verify: ${v.error?.message}`);
    assert(await bindSession(svc, id, sessionIdOf(v.data.session.access_token)), "session not bound");
    assert(await alive(client), "the visitor's session is gone");
  });

  // Carried fixes 1–3 (migration 0001c): lock order, clock after the locks, pending changes cleared again.
  /** A link that has passed step 1 and whose δ after it has run out: ready for step 2. */
  const readyToFinish = async (tag: string) => {
    const res = await inviteNoted(req(A, email(tag), roomAdminA));
    const token = tokenOf(res.inviteLink);
    await age(token, "link_issued_at", LINK_DELTA_S + 1);
    assert((await prepareLink(svc, token)).status === "ok", "prepare");
    await age(token, "prepared_at", LINK_DELTA_S + 1);
    return { userId: res.userId, token };
  };
  const waiting = (rel: string) => Number(sql(`select count(*) from pg_locks where not granted and (relation = '${rel}'::regclass or locktype = 'transactionid')`));
  const until = async (cond: () => boolean, what: string) => {
    for (let i = 0; i < 100 && !cond(); i++) await sleep(30);
    assert(cond(), `never reached: ${what}`);
  };
  for (const step of ["invite_prepare", "invite_finish"] as const) {
    await check(`fix 1: ${step} racing a new issue on the same account waits instead of deadlocking`, async () => {
      const { userId, token } = await readyToFinish(`order-${step}`);
      // The issue takes the user's row, then stops at platform_admins (held here); the step starts meanwhile.
      const lock = await holdLock("lock table public.platform_admins in access exclusive mode");
      let issue: PromiseLike<{ error: { code?: string; message: string } | null }>;
      let stepRun: PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>;
      try {
        // supabase-js sends a request only when it is awaited or then-ed: start it now.
        issue = Promise.resolve(svc.rpc("invite_issue", { p_user_id: userId, p_org: A, p_by: platform, p_actor: "platform", p_purpose: "relink", p_link_hash: sha(randomBytes(32).toString("base64url")) }));
        await until(() => waiting("public.platform_admins") >= 1, "the issue waits on platform_admins");
        stepRun = Promise.resolve(svc.rpc(step, { p_link_hash: sha(token), p_min_age_s: LINK_DELTA_S, p_max_age_s: 7 * 24 * 3600 }));
        await until(() => waiting("public.platform_admins") >= 2, "the step waits on the issue");
      } finally {
        await lock.release();
      }
      const [i, st] = await Promise.all([issue!, stepRun!]);
      assert(!i.error, `the issue failed: ${i.error?.code} ${i.error?.message}`);
      assert(!st.error, `the step failed: ${st.error?.code} ${st.error?.message}`);
      // The issue replaced the claim first, so the old link is unknown to the step.
      assert((st.data as { status: string }[])[0]?.status === "invalid", `the step answered ${JSON.stringify(st.data)}`);
    });
  }
  await check("fix 2: the issue and step 1 stamp their times after the lock wait, not at the transaction's start", async () => {
    const { userId } = await readyToFinish("clock");
    // Issue behind a held user row: link_issued_at must be at least the wait later than the moment the hold began.
    const hold1 = await holdLock(`select 1 from auth.users where id = ${q(userId)} for update`);
    const began1 = sql("select clock_timestamp()");
    const issued = relinkNoted({ organizationId: A, userId, actor: platformActor });
    await sleep(2000);
    await hold1.release();
    const out = await issued;
    const gap1 = Number(sql(`select extract(epoch from (link_issued_at - '${began1}'::timestamptz)) from public.invite_claims where user_id = ${q(userId)}`));
    assert(gap1 >= 1.8, `link_issued_at is only ${gap1.toFixed(2)} s after the hold began`);
    // Step 1 behind a held user row: prepared_at likewise.
    const token = tokenOf(out.inviteLink);
    await age(token, "link_issued_at", LINK_DELTA_S + 1);
    const hold2 = await holdLock(`select 1 from auth.users where id = ${q(userId)} for update`);
    const began2 = sql("select clock_timestamp()");
    const prepared = prepareLink(svc, token);
    await sleep(2000);
    await hold2.release();
    assert((await prepared).status === "ok", "prepare");
    const gap2 = Number(sql(`select extract(epoch from (prepared_at - '${began2}'::timestamptz)) from public.invite_claims where user_id = ${q(userId)}`));
    assert(gap2 >= 1.8, `prepared_at is only ${gap2.toFixed(2)} s after the hold began`);
  });
  await check("fix 3: a pending email or phone change set after the issue is cleared again by step 1 and by step 2", async () => {
    const res = await inviteNoted(req(A, email("pending-change"), roomAdminA));
    const token = tokenOf(res.inviteLink);
    // What a session still being created at the issue could leave behind (set directly: there is no mail or SMS service to start a real change).
    const plant = () => sql(`update auth.users set email_change = 'qa-inv-elsewhere@example.test', email_change_sent_at = now(), phone_change = '15555550199', phone_change_sent_at = now() where id = ${q(res.userId)}`);
    const pending = () => sql(`select (email_change <> '' or phone_change <> '' or email_change_sent_at is not null or phone_change_sent_at is not null)::text from auth.users where id = ${q(res.userId)}`);
    plant();
    await age(token, "link_issued_at", LINK_DELTA_S + 1);
    assert((await prepareLink(svc, token)).status === "ok", "prepare");
    assert(pending() === "false", "step 1 left a pending change");
    plant();
    await age(token, "prepared_at", LINK_DELTA_S + 1);
    assert((await finishLink(svc, token)).status === "ok", "finish");
    assert(pending() === "false", "step 2 left a pending change");
  });

  // Enrolment (D4)
  await check("Continue alone leaves the account un-enrolled and re-linkable; re-linking locks it and kills the session and the old link", async () => {
    const e = email("continue-only");
    const res = await inviteNoted(req(A, e, roomAdminA));
    const s = await continueWithLink(res.inviteLink);
    assert((await claimState(A, res.userId)) === "pending_here", "not Invited");
    const again = await relinkNoted({ organizationId: A, userId: res.userId, actor: roomAdminA });
    assert(again.kind === "relinked", `got ${again.kind}`);
    assert(!(await alive(s.client)) && (await tokenPower(s.accessToken, A)).read === 0, "the Continue session survived the re-link");
    assert(await bannedNow(res.userId), "not locked after the re-link");
    assert((await prepareLink(svc, tokenOf(res.inviteLink))).status === "invalid", "the old link survived");
    await continueWithLink(again.inviteLink);
  });
  await check("a password set through our page on the bound session enrols; other sessions end; the room can no longer re-link", async () => {
    const e = email("page-password");
    const res = await inviteNoted(req(A, e, roomAdminA));
    const s = await continueWithLink(res.inviteLink);
    const binding = await enrollCheck(svc, res.userId, s.sessionId);
    assert(binding === "bound", `binding ${binding}`);
    assert(!(await s.client.auth.updateUser({ password: PASSWORD })).error, "update password");
    const other = await signedInClient(e, PASSWORD); // a second session before enrolment completes
    assert((await enroll(svc, res.userId, s.sessionId)) === "enrolled", "not enrolled");
    assert(!(await alive(other.client)), "another session survived enrolment");
    assert(await alive(s.client), "the bound session was ended");
    assert((await claimState(A, res.userId)) === "enrolled", "still Invited");
    await refused(relinkNoted({ organizationId: A, userId: res.userId, actor: roomAdminA }), "invite_not_pending");
  });
  await check("set-password from a session that is not the bound one is refused; from the bound one it enrols", async () => {
    const e = email("wrong-session");
    const res = await inviteNoted(req(A, e, roomAdminA));
    const bound = await continueWithLink(res.inviteLink);
    assert(!(await bound.client.auth.updateUser({ password: PASSWORD })).error, "api password");
    const other = await signedInClient(e, PASSWORD);
    const otherSession: Session = { client: other.client, accessToken: other.accessToken, sessionId: sessionIdOf(other.accessToken), userId: res.userId };
    assert((await setPasswordOnPage(otherSession, `${PASSWORD}-x`)) === "wrong_session", "an unbound session may enrol");
    assert((await enroll(svc, res.userId, otherSession.sessionId)) === "wrong_session", "enrol from another session");
    assert((await setPasswordOnPage(bound, `${PASSWORD}-final`)) === "enrolled", "the bound session cannot enrol");
    assert(!(await alive(other.client)), "the other session survived enrolment");
    assert(!(await signIn(e, `${PASSWORD}-final`)).error && !!(await signIn(e, `${PASSWORD}-x`)).error, "wrong password state");
  });
  await check("a password set directly through the Auth API from the bound session does not enrol; the room can still re-link, which voids it", async () => {
    const e = email("api-password");
    const res = await inviteNoted(req(A, e, roomAdminA));
    const s = await continueWithLink(res.inviteLink);
    assert(!(await s.client.auth.updateUser({ password: PASSWORD })).error, "api password");
    assert((await claimState(A, res.userId)) === "pending_here", "an API password enrolled the account");
    await relinkNoted({ organizationId: A, userId: res.userId, actor: roomAdminA });
    assert(!!(await signIn(e, PASSWORD)).error, "the API password survived the re-link");
  });

  // Platform add and reset
  await check("platform: box off → an invitation, nothing reset; platform admin's own account → invite_platform_admin; claim without user → invite_pending_elsewhere", async () => {
    const plain = await inviteNoted(req(A, email("loner"), platformActor));
    assert(plain.kind === "invited" && plain.delivered && !plain.voided, `got ${plain.kind}`);
    assert(!(await bannedNow(loner)) && (await claimOf(loner)) === null && !(await signIn(email("loner"), PASSWORD)).error, "the box-off invite touched the account");
    await refused(inviteNoted(req(A, email("platform"), platformActor, true)), "invite_platform_admin");
    const e = email("claim-only-b");
    must(await svc.from("invite_claims").insert({ email: e, organization_id: B, created_by: adminOfB }), "claim");
    await refused(inviteNoted(req(A, e, platformActor, true)), "invite_pending_elsewhere");
    assert(!(await signIn(email("platform"), PASSWORD)).error, "the platform admin was voided");
  });
  await check("platform add of a seeded-style account (password, no claim): voided, claim created, owner of A", async () => {
    const res = await inviteNoted(req(A, email("loner"), platformActor, true, true));
    assert(res.kind === "takeover" && res.voided && res.userId === loner, `got ${res.kind}`);
    assert(!!(await signIn(email("loner"), PASSWORD)).error, "old password works");
    const c = await claimOf(loner);
    assert(c?.organization_id === A && c.enrolled_at === null && c.link_hash !== null, "claim");
    assert(!res.existingMember, "a new membership was reported as kept");
    must(await svc.from("organization_members").update({ title: "Kept title" }).eq("id", res.memberId), "title");
    // Issuing again for the existing membership, with other rights asked for: the membership is kept as it is.
    const again = await inviteNoted({ ...req(A, email("loner"), platformActor, true, false), title: "Asked title", moduleAccess: { reports: "edit" } });
    assert(again.kind === "takeover" && again.memberId === res.memberId, "re-issue made another membership");
    assert(again.existingMember, "the kept membership was not reported");
    const m = must(await svc.from("organization_members").select("is_owner, title, module_access, is_active").eq("id", res.memberId).single(), "m") as { is_owner: boolean; title: string; module_access: unknown; is_active: boolean };
    assert(m.is_owner && m.title === "Kept title" && JSON.stringify(m.module_access) === JSON.stringify({ loads: "view" }) && m.is_active, `the membership changed: ${JSON.stringify(m)}`);
    await continueWithLink(again.inviteLink);
  });
  await check("a new account invited by A, then taken over into B by the platform before it enrols: enrolling makes it a member of both, as before 0026", async () => {
    const e = email("pending-then-takeover");
    const first = await inviteNoted(req(A, e, roomAdminA));
    const taken = await inviteNoted(req(B, e, platformActor, true));
    assert(taken.kind === "takeover", `got ${taken.kind}`);
    assert((await prepareLink(svc, tokenOf(first.inviteLink))).status === "invalid", "A's link survived the takeover");
    assert((await setPasswordOnPage(await continueWithLink(taken.inviteLink), PASSWORD)) === "enrolled", "enrol");
    assert(JSON.stringify(await roomsOf(first.userId)) === JSON.stringify([A, B].sort()), `rooms ${JSON.stringify(await roomsOf(first.userId))}`);
    assert((await pendingRowOf(A, first.userId))?.status === "accepted", "A's pending row was not accepted");
  });
  await check("platform issue again for a deactivated membership: member_inactive, nothing locked or changed (carried fix 4)", async () => {
    const id = await established("inactive-member");
    const row = must(await svc.from("organization_members").insert({ organization_id: A, user_id: id, module_access: { loads: "edit" }, is_active: false }).select("id, updated_at").single(), "member") as { id: string; updated_at: string };
    const s = await signedInClient(email("inactive-member"), PASSWORD);
    await refused(inviteNoted(req(A, email("inactive-member"), platformActor, true)), "member_inactive");
    assert(!(await bannedNow(id)) && (await alive(s.client)), "the account was locked");
    assert((await claimOf(id)) === null, "a claim was written");
    const after = must(await svc.from("organization_members").select("is_active, updated_at").eq("id", row.id).single(), "after") as { is_active: boolean; updated_at: string };
    assert(!after.is_active && after.updated_at === row.updated_at, "the membership changed");
  });
  // Carried fix (b) of Task 9: the rule above is re-checked inside invite_issue, under its locks.
  await check("invite_issue itself refuses a platform issue for a deactivated membership (member_inactive), whatever the server checked before", async () => {
    const id = await established("inactive-sql");
    must(await svc.from("organization_members").insert({ organization_id: A, user_id: id, module_access: {}, is_active: false }), "member");
    for (const purpose of ["invite", "relink"]) {
      const r = await svc.rpc("invite_issue", { p_user_id: id, p_org: A, p_by: platform, p_actor: "platform", p_purpose: purpose, p_link_hash: sha(randomBytes(32).toString("base64url")) });
      assert(r.error?.message.includes("member_inactive"), `${purpose}: expected member_inactive, got ${r.error?.message ?? "success"}`);
    }
    assert(!(await bannedNow(id)) && (await claimOf(id)) === null, "the account was locked or claimed");
    assert(!(await signIn(email("inactive-sql"), PASSWORD)).error, "the password was voided");
  });
  await check("a membership deactivated while a platform Reset access is under way: the issue waits for it and refuses (member_inactive), nothing locked", async () => {
    const id = await established("inactive-race");
    const row = must(await svc.from("organization_members").insert({ organization_id: A, user_id: id, module_access: { loads: "view" } }).select("id").single(), "member") as { id: string };
    const s = await signedInClient(email("inactive-race"), PASSWORD);
    // The deactivation is written but not committed: the server's own check still sees an active member.
    const hold = await holdLock(`update public.organization_members set is_active = false where id = ${q(row.id)}`);
    let res: Promise<unknown>;
    try {
      res = relink(svc, { organizationId: A, userId: id, actor: platformActor }).then(
        (out) => ({ ok: true as const, out }),
        (e: unknown) => ({ ok: false as const, code: (e as { code?: string }).code ?? String(e) }),
      );
      // Waits on this deactivation's own transaction, not on any lock somebody else holds.
      await until(() => Number(sql(`select count(*) from pg_stat_activity where ${hold.pid} = any(pg_blocking_pids(pid))`)) >= 1, "the issue waits on the deactivation");
    } finally {
      await hold.release();
    }
    const got = (await res!) as { ok: boolean; code?: string };
    assert(!got.ok && got.code === "member_inactive", `expected member_inactive, got ${got.ok ? "success" : got.code}`);
    assert(!(await bannedNow(id)) && (await claimOf(id)) === null, "the account was locked or claimed");
    assert(await alive(s.client), "the account's session was ended");
  });
  await check("platform Reset access on an established member: voided, membership unchanged; refused to a room admin", async () => {
    const staff = await established("staff");
    must(await svc.from("organization_members").insert({ organization_id: A, user_id: staff, module_access: { loads: "edit" } }), "staff");
    const before = await signedInClient(email("staff"), PASSWORD);
    await refused(relinkNoted({ organizationId: A, userId: staff, actor: roomAdminA }), "invite_not_pending");
    const res = await relinkNoted({ organizationId: A, userId: staff, actor: platformActor });
    assert(res.kind === "reset", `got ${res.kind}`);
    const m = must(await svc.from("organization_members").select("module_access, is_active").eq("user_id", staff).single(), "m") as { module_access: unknown; is_active: boolean };
    assert(JSON.stringify(m.module_access) === JSON.stringify({ loads: "edit" }) && m.is_active, "membership changed");
    assert(!!(await signIn(email("staff"), PASSWORD)).error && !(await alive(before.client)), "old credentials survive");
    assert((await tokenPower(before.accessToken, A)).read === 0, "the pre-reset token still reads");
    await continueWithLink(res.inviteLink);
  });

  // Mismatch (D7) and phone (F4)
  await check("mismatch: a room admin gets the neutral refusal and nothing is touched; a platform issue re-syncs the claim", async () => {
    const e = email("tamper");
    const res = await inviteNoted(req(A, e, roomAdminA));
    const s = await continueWithLink(res.inviteLink);
    const moved = email("tamper-moved");
    assert(!(await svc.auth.admin.updateUserById(res.userId, { email: moved, email_confirm: true })).error, "rename");
    assert((await claimState(A, res.userId)) === "mismatch", "directory");
    await refused(relinkNoted({ organizationId: A, userId: res.userId, actor: roomAdminA }), "invite_not_pending");
    const stale = await inviteNoted(req(B, e, roomAdminB));
    assert(stale.kind === "invited" && !stale.delivered && stale.userId === "", "the old address was bound to the renamed account or sent to");
    assert(await alive(s.client), "a room admin's invite ended the account's session");
    const out = await relinkNoted({ organizationId: A, userId: res.userId, actor: platformActor });
    assert(out.kind === "reset", `got ${out.kind}`);
    assert((await claimOf(res.userId))?.email === moved, "claim not re-synced");
    assert((await userIdOf(e)) === null, "an account appeared at the old address");
    await continueWithLink(out.inviteLink);
  });
  await check("a self-set phone is refused (SMS confirmations on); an admin-set phone and its identity are cleared by a reset", async () => {
    const e = email("phone");
    const id = await established("phone");
    must(await svc.from("organization_members").insert({ organization_id: A, user_id: id, module_access: {} }), "member");
    const me = await signedInClient(e, PASSWORD);
    const self = await me.client.auth.updateUser({ phone: "+15555550111" });
    assert(!!self.error, "a signed-in user set a phone");
    assert(!(await svc.auth.admin.updateUserById(id, { phone: "+15555550112", phone_confirm: true })).error, "admin phone");
    const u1 = (await svc.auth.admin.getUserById(id)).data.user!;
    assert(!!u1.phone && (u1.identities ?? []).some((i) => i.provider === "phone"), `phone identity not set up: ${JSON.stringify(u1.identities?.map((i) => i.provider))}`);
    await relinkNoted({ organizationId: A, userId: id, actor: platformActor });
    const u2 = (await svc.auth.admin.getUserById(id)).data.user!;
    assert(!u2.phone && !(u2.identities ?? []).some((i) => i.provider !== "email"), `phone or identity left: ${u2.phone} ${JSON.stringify(u2.identities?.map((i) => i.provider))}`);
  });

  // An Auth link held across the commit: minted before the issue, verifiably unused when the issue
  // commits, tried only afterwards. (Not inside the race rounds below: their password changes and
  // sign-ins make Auth drop its recovery tokens, so a link there is gone before the issue.)
  for (const [label, run] of [
    ["platform Reset access", async (id: string) => relinkNoted({ organizationId: A, userId: id, actor: platformActor })],
    ["platform add", async (_id: string, e: string) => inviteNoted(req(A, e, platformActor, true))],
  ] as const) {
    await check(`an Auth link unused at the issue's commit (${label}) is refused afterwards`, async () => {
      const tag = `held-link-${label.split(" ")[1]}`;
      const e = email(tag);
      const id = await established(tag);
      if (label === "platform Reset access") must(await svc.from("organization_members").insert({ organization_id: A, user_id: id, module_access: {} }), "member");
      const held = await svc.auth.admin.generateLink({ type: "recovery", email: e });
      assert(!held.error && held.data.properties?.hashed_token, "mint");
      const unused = () => sql(`select count(*) from auth.one_time_tokens where user_id = ${q(id)} and token_type = 'recovery_token'`);
      assert(unused() === "1", "the link is not unused before the issue");
      await run(id, e);
      assert(unused() === "0", "the issue left Auth's token in place");
      const v = await createClient(URL_, PUBLISHABLE, opts).auth.verifyOtp({ type: "recovery", token_hash: held.data.properties.hashed_token });
      assert(!!v.error && !v.data.session, "the held link signs in after the issue");
    });
  }

  // The race (F1): requests accepted before our commits must not survive them.
  const race = async (label: string, rounds: number, prepare: (n: number) => Promise<{ e: string; userId: string; room: string; password: string; run: () => Promise<{ inviteLink: string }> }>) => {
    for (let n = 0; n < rounds; n++) {
      await check(`race (${label}), round ${n + 1}: nothing accepted before the issue survives it`, async () => {
        const ctx = await prepare(n);
        const s0 = await signedInClient(ctx.e, ctx.password);
        const tried = new Set<string>([ctx.password]);
        const tokens = new Set<string>([s0.accessToken]);
        const gotSessions: SupabaseClient[] = [s0.client];
        let stop = false;
        const pw = () => {
          const p = `${PASSWORD}-loop-${randomBytes(4).toString("hex")}`;
          tried.add(p);
          return p;
        };
        const loops = [
          ...[0, 1, 2].map(async () => {
            while (!stop) for (const c of [...gotSessions]) await c.auth.updateUser({ password: pw() }).catch(() => null);
          }),
          (async () => {
            while (!stop) {
              for (const p of [...tried].slice(-3)) {
                const c = createClient(URL_, PUBLISHABLE, opts);
                const r = await c.auth.signInWithPassword({ email: ctx.e, password: p }).catch(() => null);
                if (r?.data.session) {
                  gotSessions.push(c);
                  tokens.add(r.data.session.access_token);
                }
              }
            }
          })(),
        ];
        await sleep(150);
        const out = await ctx.run();
        await sleep(1500); // requests in flight at the issue finish
        const noPower = async (stage: string) => {
          for (const t of tokens) {
            const p = await tokenPower(t, ctx.room);
            assert(p.read === 0 && p.wrote === 0, `${stage}: a pre-issue or loop token reads ${p.read} / writes ${p.wrote}`);
          }
        };
        assert(await bannedNow(ctx.userId), "not banned after the issue");
        await noPower("after the issue");
        const bound = await continueWithLink(out.inviteLink, { hook: () => noPower("between Continue's steps") });
        stop = true;
        await Promise.all(loops);
        const final = `${PASSWORD}-final-${n}`;
        assert((await setPasswordOnPage(bound, final)) === "enrolled", "bound session could not enrol");
        await noPower("after enrolment");
        assert(!(await signIn(ctx.e, final)).error, "the final password does not sign in");
        for (const p of tried) assert(!!(await signIn(ctx.e, p)).error, "a password tried by the loops signs in");
        for (const c of gotSessions) assert(!(await alive(c)), "a loop or pre-issue session is alive");
        assert(await alive(bound.client), "the bound session is gone");
      });
    }
  };
  await race("platform add, owner", 8, async (n) => {
    const e = email(`victim-${n}`);
    const id = await established(`victim-${n}`);
    must(await svc.from("organization_members").insert({ organization_id: B, user_id: id, module_access: {} }), "in B");
    return { e, userId: id, room: A, password: PASSWORD, run: () => inviteNoted(req(A, e, platformActor, true, true)) };
  });
  await race("platform Reset access", 3, async (n) => {
    const e = email(`reset-victim-${n}`);
    const id = await established(`reset-victim-${n}`);
    must(await svc.from("organization_members").insert({ organization_id: A, user_id: id, module_access: { admin: "edit" } }), "in A");
    return { e, userId: id, room: A, password: PASSWORD, run: () => relinkNoted({ organizationId: A, userId: id, actor: platformActor }) };
  });
  await race("room re-link", 3, async (n) => {
    const e = email(`relink-victim-${n}`);
    const res = await inviteNoted(req(A, e, roomAdminA));
    const s = await continueWithLink(res.inviteLink);
    assert(!(await s.client.auth.updateUser({ password: PASSWORD })).error, "attacker password");
    return { e, userId: res.userId, room: A, password: PASSWORD, run: () => relinkNoted({ organizationId: A, userId: res.userId, actor: roomAdminA }) };
  });

  // A deactivated member's unused link dies with the membership (final review, W1a item 4):
  // member_deactivate locks the user, the claim, then the membership, deactivates, and voids
  // the room's un-enrolled claim's link, its Continue session and the account's sessions.
  // 0026 (H1): a new account invited after the migration has no membership until it enrols,
  // only its pending row, and room_invitation_update does the same void in the same lock order
  // (the user, the claim, then the row). Every check below runs for both shapes: "legacy" (a
  // member invited the old way, membership at once: the people already invited in production)
  // and "pending" (every invite from now on).
  type Shape = "legacy" | "pending";
  const SHAPES: Shape[] = ["legacy", "pending"];
  /** An invite of `tag` into A by A's room admin, in the given shape. */
  const invitedAs = async (shape: Shape, tag: string): Promise<{ userId: string; inviteLink: string }> => {
    if (shape === "pending") return inviteNoted(req(A, email(tag), roomAdminA));
    // As invite() did before 0026: the claim, the Auth user, invite_issue (unchanged for this shape), the membership at once.
    const e = email(tag);
    must(await svc.from("invite_claims").insert({ email: e, organization_id: A, created_by: memberOfA }), "legacy claim");
    const made = await svc.auth.admin.createUser({ email: e, email_confirm: false, user_metadata: { full_name: "QA Person" } });
    assert(!made.error && made.data.user, `legacy user: ${made.error?.message}`);
    const userId = made.data.user!.id;
    const token = randomBytes(32).toString("base64url");
    must(await svc.rpc("invite_issue", { p_user_id: userId, p_org: A, p_by: memberOfA, p_actor: "room_admin", p_purpose: "invite", p_link_hash: sha(token) }), "legacy issue");
    must(await svc.from("organization_members").insert({ organization_id: A, user_id: userId, is_owner: false, is_active: true, module_access: { loads: "view" } }), "legacy membership");
    const site = process.env.NEXT_PUBLIC_SITE_URL!.replace(/\/+$/, "");
    const link = `${site}/auth/callback?${new URLSearchParams({ token_hash: token, type: "invite" }).toString()}`;
    emitted.push({ outcome: JSON.stringify({ legacy: userId }), token });
    return { userId, inviteLink: link };
  };
  const memberRow = async (room: string, userId: string) =>
    must(await svc.from("organization_members").select("id, updated_at, is_active").eq("organization_id", room).eq("user_id", userId).single(), "membership") as { id: string; updated_at: string; is_active: boolean };
  /** The team row of the invited person: the membership (legacy) or the pending row. */
  const rowOf = async (shape: Shape, userId: string) => {
    if (shape === "legacy") return memberRow(A, userId);
    const r = await pendingRowOf(A, userId);
    assert(r, "no pending row");
    return r;
  };
  /** Deactivates the person's row as the team screen does: member_deactivate, or room_invitation_update. */
  const deactivateRow = async (shape: Shape, userId: string, actorId: string, override: { room?: string; version?: string } = {}) => {
    const r = await rowOf(shape, userId);
    const room = override.room ?? A;
    const version = override.version ?? r.updated_at;
    if (shape === "legacy") return deactivate(svc, { organizationId: room, memberId: r.id, expectedUpdatedAt: version, actorId });
    const p = r as PendingRow;
    return updateInvitation(svc, { organizationId: room, id: p.id, expectedUpdatedAt: version, actorId, next: { is_owner: p.is_owner, is_active: false, title: p.title, module_access: p.module_access as never } });
  };
  const reactivate = async (shape: Shape, userId: string) => {
    if (shape === "legacy") must(await svc.from("organization_members").update({ is_active: true }).eq("organization_id", A).eq("user_id", userId), "re-activate");
    else must(await svc.from("room_invitations").update({ is_active: true }).eq("organization_id", A).eq("user_id", userId), "re-activate");
  };
  const deactivateAs = async (room: string, userId: string, actorId: string) => {
    const m = await memberRow(room, userId);
    return deactivate(svc, { organizationId: room, memberId: m.id, expectedUpdatedAt: m.updated_at, actorId });
  };

  for (const shape of SHAPES) {
    await check(`[${shape}] deactivation: an invited person's unused link is refused afterwards and nothing is enrolled; re-activation needs a new link, which the room may issue`, async () => {
      const res = await invitedAs(shape, `deact-unused-${shape}`);
      const out = await deactivateRow(shape, res.userId, memberOfA);
      assert(out.linkVoided, "no link was voided");
      assert(!(await rowOf(shape, res.userId)).is_active, "still active");
      const c = await claimOf(res.userId);
      assert(c?.organization_id === A && c.link_hash === null && c.enrolled_at === null, `claim ${JSON.stringify(c)}`);
      assert((await prepareLink(svc, tokenOf(res.inviteLink))).status === "invalid", "the old link still prepares");
      assert((await finishLink(svc, tokenOf(res.inviteLink))).status === "invalid", "the old link still finishes");
      assert(await bannedNow(res.userId), "the account is not locked");
      await refused(relinkNoted({ organizationId: A, userId: res.userId, actor: roomAdminA }), "member_inactive");
      // Re-activation (the action's own update) does not revive the link; a new one works.
      await reactivate(shape, res.userId);
      assert((await prepareLink(svc, tokenOf(res.inviteLink))).status === "invalid", "re-activation revived the old link");
      assert((await claimState(A, res.userId)) === "pending_here", "the re-activated person is not Invited");
      const again = await relinkNoted({ organizationId: A, userId: res.userId, actor: roomAdminA });
      const s = await continueWithLink(again.inviteLink);
      assert((await setPasswordOnPage(s, PASSWORD)) === "enrolled", "the new link does not enrol");
      assert((await memberRow(A, res.userId)).is_active, "no active membership after enrolment");
    });
    await check(`[${shape}] deactivation after Continue (bound session, no password yet): the session ends and set-password is refused`, async () => {
      const res = await invitedAs(shape, `deact-continued-${shape}`);
      const s = await continueWithLink(res.inviteLink);
      assert((await deactivateRow(shape, res.userId, memberOfA)).linkVoided, "no link was voided");
      assert(!(await alive(s.client)) && (await tokenPower(s.accessToken, A)).read === 0, "the Continue session survived");
      assert((await enrollCheck(svc, res.userId, s.sessionId)) === "wrong_session", "the old session may still set the first password");
      assert((await enroll(svc, res.userId, s.sessionId)) === "wrong_session", "the old session may still enrol");
      assert(await bannedNow(res.userId), "the account is not locked");
      assert((await claimOf(res.userId))?.enrolled_at === null, "enrolled");
      if (shape === "pending") assert((await roomsOf(res.userId)).length === 0, "a membership appeared");
    });
    await check(`[${shape}] deactivation by a same-room actor with no rights, one module's edit, admin: view, or as an inactive admin: forbidden; target active, link live`, async () => {
      const res = await invitedAs(shape, `deact-c1-target-${shape}`);
      const before = await claimOf(res.userId);
      const actors: [string, Record<string, string>, boolean][] = [
        [`deact-c1-empty-${shape}`, {}, true],
        [`deact-c1-trucks-${shape}`, { trucks: "edit" }, true],
        [`deact-c1-loads-${shape}`, { loads: "edit", accounting: "edit" }, true],
        [`deact-c1-adminview-${shape}`, { admin: "view" }, true],
        [`deact-c1-inactive-${shape}`, { admin: "edit" }, false],
      ];
      for (const [tag, access, active] of actors) {
        const id = await established(tag);
        must(await svc.from("organization_members").insert({ organization_id: A, user_id: id, module_access: access, is_active: active, is_owner: false }), tag);
        await refused(deactivateRow(shape, res.userId, id), "forbidden");
      }
      assert((await rowOf(shape, res.userId)).is_active, "the target was deactivated");
      const after = await claimOf(res.userId);
      assert(after?.link_hash !== null && after?.link_hash === before?.link_hash, "the target's link was voided");
      await continueWithLink(res.inviteLink);
    });
    await check(`[${shape}] deactivation after a bare finish: legacy reports no voided link (as before 0026); a pending row reports one, as for every deactivation`, async () => {
      const res = await invitedAs(shape, `deact-m1-${shape}`);
      const token = tokenOf(res.inviteLink);
      await age(token, "link_issued_at", LINK_DELTA_S + 1);
      assert((await prepareLink(svc, token)).status === "ok", "prepare");
      await age(token, "prepared_at", LINK_DELTA_S + 1);
      const f = must(await svc.rpc("invite_finish", { p_link_hash: sha(token), p_min_age_s: LINK_DELTA_S, p_max_age_s: 7 * 24 * 3600 }), "finish") as { status: string }[];
      assert(f[0]?.status === "ok", `finish ${f[0]?.status}`);
      const out = await deactivateRow(shape, res.userId, memberOfA);
      // A member invited before 0026 keeps its exact old record (no link was outstanding: none reported).
      // A pending row reports one for every deactivation, so the room's audit cannot read hidden state (round 3, H1).
      assert(out.linkVoided === (shape === "pending"), `linkVoided ${out.linkVoided} for ${shape}`);
      assert(await bannedNow(res.userId), "not locked");
    });
    await check(`[${shape}] deactivation takes the user row before the ${shape === "legacy" ? "membership" : "pending row"} (the invite lock order): it waits on a held user row with the row still free`, async () => {
      const res = await invitedAs(shape, `deact-order-${shape}`);
      const r = await rowOf(shape, res.userId);
      const hold = await holdLock(`select 1 from auth.users where id = ${q(res.userId)} for update`);
      let out: Promise<{ ok: boolean; code?: string }>;
      try {
        out = deactivateRow(shape, res.userId, memberOfA).then(
          () => ({ ok: true }),
          (err: unknown) => ({ ok: false, code: (err as { code?: string }).code ?? String(err) }),
        );
        await until(() => Number(sql("select count(*) from pg_locks where not granted and locktype = 'transactionid'")) >= 1, "the deactivation waits on the user row");
        const table = shape === "legacy" ? "organization_members" : "room_invitations";
        assert(sql(`select 'free' from public.${table} where id = ${q(r.id)} for update nowait`) === "free", "the row was locked before the user row");
      } finally {
        await hold.release();
      }
      const got = await out!;
      assert(got.ok, `deactivation failed: ${got.code}`);
      assert(!(await rowOf(shape, res.userId)).is_active && (await claimOf(res.userId))?.link_hash === null, "not deactivated or link not voided");
    });
  }
  await check("[pending] deactivation re-checks the actor and the row: another room's admin, another room's id, a stale version; the platform admin may", async () => {
    const res = await invitedAs("pending", "deact-rules-pending");
    const r = (await pendingRowOf(A, res.userId))!;
    await refused(deactivateRow("pending", res.userId, adminOfB), "forbidden");
    await refused(deactivateRow("pending", res.userId, adminOfB, { room: B }), "not_found");
    await refused(deactivateRow("pending", res.userId, memberOfA, { version: new Date(0).toISOString() }), "stale_record");
    assert((await pendingRowOf(A, res.userId))!.is_active && (await claimOf(res.userId))?.link_hash !== null, "a refused call changed the row or voided the link");
    assert((await deactivateRow("pending", res.userId, platform)).linkVoided, "platform deactivation");
    void r;
  });
  await check("deactivation of an enrolled member or of one whose pending claim is another room's leaves the claim, link and sessions alone", async () => {
    const e = email("deact-enrolled");
    const res = await inviteNoted(req(A, e, roomAdminA));
    assert((await setPasswordOnPage(await continueWithLink(res.inviteLink), PASSWORD)) === "enrolled", "enrol");
    const live = await signedInClient(e, PASSWORD);
    assert(!(await deactivateAs(A, res.userId, memberOfA)).linkVoided, "an enrolled claim was touched");
    assert(!(await bannedNow(res.userId)) && (await alive(live.client)), "an enrolled account was locked");
    // An established member of A whom the platform added to B: B's pending link survives A's deactivation.
    const id = await established("deact-elsewhere");
    must(await svc.from("organization_members").insert({ organization_id: A, user_id: id, module_access: {} }), "in A");
    const toB = await inviteNoted(req(B, email("deact-elsewhere"), platformActor, true));
    const before = await claimOf(id);
    assert(!(await deactivateAs(A, id, memberOfA)).linkVoided, "another room's claim was voided");
    const after = await claimOf(id);
    assert(after?.organization_id === B && after.link_hash !== null && after.link_hash === before?.link_hash, "B's claim changed");
    await continueWithLink(toB.inviteLink);
  });
  await check("[legacy] deactivation re-checks the actor and the rules: another room's admin, an owner's row for a non-owner, oneself, a stale version, the last owner", async () => {
    const res = await invitedAs("legacy", "deact-rules");
    const m = await memberRow(A, res.userId);
    await refused(deactivate(svc, { organizationId: A, memberId: m.id, expectedUpdatedAt: m.updated_at, actorId: adminOfB }), "forbidden");
    await refused(deactivate(svc, { organizationId: B, memberId: m.id, expectedUpdatedAt: m.updated_at, actorId: adminOfB }), "not_found");
    await refused(deactivate(svc, { organizationId: A, memberId: m.id, expectedUpdatedAt: new Date(0).toISOString(), actorId: memberOfA }), "stale_record");
    const self = await memberRow(A, memberOfA);
    await refused(deactivate(svc, { organizationId: A, memberId: self.id, expectedUpdatedAt: self.updated_at, actorId: memberOfA }), "cannot_deactivate_self");
    // A room of its own with one owner and one admin (A and B gain owners elsewhere in this script).
    const C = (must(await svc.from("organizations").insert({ name: `${PREFIX} ${RUN} C` }).select("id").single(), "room C") as { id: string }).id;
    const owner = await established("deact-owner");
    const adminOfC = await established("deact-admin");
    must(await svc.from("organization_members").insert([{ organization_id: C, user_id: owner, is_owner: true, module_access: {} }, { organization_id: C, user_id: adminOfC, is_owner: false, module_access: { admin: "edit" } }]), "room C members");
    const o = await memberRow(C, owner);
    await refused(deactivate(svc, { organizationId: C, memberId: o.id, expectedUpdatedAt: o.updated_at, actorId: adminOfC }), "owner_only");
    await refused(deactivate(svc, { organizationId: C, memberId: o.id, expectedUpdatedAt: o.updated_at, actorId: platform }), "last_owner");
    must(await svc.from("organizations").update({ archived_at: new Date().toISOString() }).eq("id", C), "archive C");
    const a = await memberRow(C, adminOfC);
    await refused(deactivate(svc, { organizationId: C, memberId: a.id, expectedUpdatedAt: a.updated_at, actorId: platform }), "forbidden");
    assert((await memberRow(A, res.userId)).is_active && (await memberRow(C, owner)).is_active && (await memberRow(C, adminOfC)).is_active, "a refused call deactivated someone");
    assert((await claimOf(res.userId))?.link_hash !== null, "a refused call voided the link");
    // The platform admin may deactivate in a room he is not a member of.
    assert((await deactivate(svc, { organizationId: A, memberId: m.id, expectedUpdatedAt: m.updated_at, actorId: platform })).linkVoided, "platform deactivation");
  });

  // C2: a Continue in flight when the deactivation commits: its session cannot be bound, enrol or stay usable.
  const finishedLink = async (shape: Shape, tag: string) => {
    const res = await invitedAs(shape, tag);
    const token = tokenOf(res.inviteLink);
    await age(token, "link_issued_at", LINK_DELTA_S + 1);
    assert((await prepareLink(svc, token)).status === "ok", "prepare");
    await age(token, "prepared_at", LINK_DELTA_S + 1);
    const f = await finishLink(svc, token);
    assert(f.status === "ok", `finish ${f.status}`);
    return { userId: res.userId, authTokenHash: f.authTokenHash };
  };
  const afterContinueRace = async (shape: Shape, userId: string, s: { client: SupabaseClient; sessionId: string } | null) => {
    assert(!(await rowOf(shape, userId)).is_active, "still active");
    assert(await bannedNow(userId), "not locked");
    const c = await claimOf(userId);
    assert(c !== null && c.enrolled_at === null && c.enroll_session_id === null && c.link_hash === null, `claim ${JSON.stringify(c)}`);
    if (s) {
      assert((await enrollCheck(svc, userId, s.sessionId)) === "wrong_session", "the session may still set the first password");
      assert((await enroll(svc, userId, s.sessionId)) === "wrong_session", "the session enrolled");
      assert(!(await alive(s.client)), "the session is still usable");
    }
    assert(sql(`select count(*) from auth.sessions where user_id = ${q(userId)}`) === "0", "a session of the deactivated account exists");
    if (shape === "pending") assert((await roomsOf(userId)).length === 0, "a membership appeared");
  };
  for (const shape of SHAPES) {
    // Orchestrated (the review's C2): a share lock on the user row holds both sides. The
    // deactivation queues first; the verification reads the still unlocked, unbanned account,
    // then queues behind it for the row. On release the deactivation commits first (ban, void,
    // sessions gone) and Auth then finishes the verification it had already accepted.
    await check(`[${shape}] a Continue whose verification waits while the deactivation commits: nothing is bound, nothing enrolled, no session left`, async () => {
      const { userId, authTokenHash } = await finishedLink(shape, `deact-c2-held-${shape}`);
      const client = createClient(URL_, PUBLISHABLE, opts);
      const waiting = () => Number(sql("select count(*) from pg_locks where not granted and locktype in ('transactionid', 'tuple')"));
      const hold = await holdLock(`select 1 from auth.users where id = ${q(userId)} for share`);
      let deact: Promise<unknown>;
      let pending: ReturnType<SupabaseClient["auth"]["verifyOtp"]>;
      try {
        deact = deactivateRow(shape, userId, memberOfA);
        await until(() => waiting() >= 1, "the deactivation waits on the user row");
        pending = client.auth.verifyOtp({ type: "magiclink", token_hash: authTokenHash });
        await until(() => waiting() >= 2, "the verification waits behind the deactivation");
      } finally {
        await hold.release();
      }
      await deact!;
      const v = await pending!;
      let session: { client: SupabaseClient; sessionId: string } | null = null;
      if (!v.error && v.data.session) {
        session = { client, sessionId: sessionIdOf(v.data.session.access_token) };
        assert(!(await bindSession(svc, userId, session.sessionId)), "a session created after the deactivation was bound");
      }
      await afterContinueRace(shape, userId, session);
    });
    await check(`[${shape}] race, 40 rounds: deactivation against a Continue's verification and binding — finished then voided, or refused; never bound after it`, async () => {
      const outcomes: Record<string, number> = { "bound, then voided": 0, refused: 0 };
      for (let round = 0; round < 40; round++) {
        const { userId, authTokenHash } = await finishedLink(shape, `deact-c2-race-${shape}-${round}`);
        const client = createClient(URL_, PUBLISHABLE, opts);
        const r = await rowOf(shape, userId);
        const continueSide = (async () => {
          const v = await client.auth.verifyOtp({ type: "magiclink", token_hash: authTokenHash });
          if (v.error || !v.data.session) return null;
          const sessionId = sessionIdOf(v.data.session.access_token);
          return { sessionId, bound: await bindSession(svc, userId, sessionId) };
        })();
        // The deactivation starts 0–45 ms after the verification, so the rounds cover the window on both sides.
        const deactSide = sleep((round * 7) % 46).then(() => deactivateRow(shape, userId, memberOfA, { version: r.updated_at }));
        const [c] = await Promise.all([continueSide, deactSide]);
        outcomes[c?.bound ? "bound, then voided" : "refused"]++;
        await afterContinueRace(shape, userId, c ? { client, sessionId: c.sessionId } : null);
      }
      console.log(`  race outcomes (${shape}): ${JSON.stringify(outcomes)}`);
    });
    // The other end of the window: the password set on the bound session against the deactivation.
    await check(`[${shape}] race, 20 rounds: deactivation against set-password on the bound session — refused before (never a member), or enrolled and then deactivated; never an active member`, async () => {
      const outcomes: Record<string, number> = { enrolled: 0, refused: 0 };
      for (let round = 0; round < 20; round++) {
        const res = await invitedAs(shape, `deact-enrol-race-${shape}-${round}`);
        const s = await continueWithLink(res.inviteLink);
        const r = await rowOf(shape, res.userId);
        const enrolSide = (async () => {
          const binding = await enrollCheck(svc, res.userId, s.sessionId);
          if (binding !== "bound") return "refused";
          await s.client.auth.updateUser({ password: `${PASSWORD}-r${round}` }).catch(() => null);
          return enroll(svc, res.userId, s.sessionId);
        })();
        // 0–323 ms after the enrolment starts: some rounds land before the password, some after the enrolment.
        const deactSide = sleep((round * 17) % 340).then(() =>
          deactivateRow(shape, res.userId, memberOfA, { version: r.updated_at }).then(
            () => "done",
            (e: unknown) => (e as { code?: string }).code ?? "error",
          ),
        );
        const [enrolled, deact] = await Promise.all([enrolSide, deactSide]);
        const c = await claimOf(res.userId);
        if (enrolled === "enrolled") {
          outcomes.enrolled++;
          assert(c?.enrolled_at !== null, "reported enrolled, claim is not");
          // Enrolled first, so the deactivation came after (it would have locked the account out before): it must
          // have been applied to the membership, under the same locks (review round 3, M1). Never not_found.
          assert(deact === "done", `deactivation answered ${deact}`);
          const m = await memberRow(A, res.userId);
          assert(!m.is_active, "the deactivation was lost: the person is an active member");
        } else {
          outcomes.refused++;
          assert(c?.enrolled_at === null, "enrolled although refused");
          assert(deact === "done", `deactivation answered ${deact}`);
          assert((await roomsOf(res.userId)).length === (shape === "legacy" ? 1 : 0), "membership count");
          assert(!(await alive(s.client)), "the session survived the deactivation");
        }
      }
      console.log(`  enrol race outcomes (${shape}): ${JSON.stringify(outcomes)}`);
    });
  }

  // ── Review round 3 ────────────────────────────────────────────────────────
  /** The pending row of `e` in `room`, by address (any kind, any state). */
  const rowByEmail = async (room: string, e: string) =>
    must(await svc.from("room_invitations").select("id, updated_at, is_active, is_owner, title, module_access, status, kind, user_id").eq("organization_id", room).eq("email", e.toLowerCase()).single(), "row") as PendingRow & { user_id: string | null };
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return "ok";
    } catch (e) {
      return (e as { code?: string }).code ?? "thrown";
    }
  };

  // M1: an edit or a deactivation that waited while the person finished is applied to the membership with the same id.
  await check("M1: an edit and a deactivation made on the pending row's version after the person finished are applied to the membership, never not_found", async () => {
    const res = await inviteNoted(req(A, email("m1-late"), roomAdminA));
    const row = (await pendingRowOf(A, res.userId))!;
    assert((await setPasswordOnPage(await continueWithLink(res.inviteLink), PASSWORD)) === "enrolled", "enrol");
    const edited = await updateInvitation(svc, { organizationId: A, id: row.id, expectedUpdatedAt: row.updated_at, actorId: memberOfA, next: { is_owner: false, is_active: true, title: "Edited late", module_access: { loads: "edit" } } });
    assert(!edited.linkVoided, "an edit reported a voided link");
    let m = must(await svc.from("organization_members").select("id, title, module_access, is_active, updated_at").eq("organization_id", A).eq("user_id", res.userId).single(), "m") as { id: string; title: string; module_access: Record<string, string>; is_active: boolean; updated_at: string };
    assert(m.id === row.id && m.title === "Edited late" && m.module_access.loads === "edit", `edit lost: ${JSON.stringify(m)}`);
    const off = await updateInvitation(svc, { organizationId: A, id: row.id, expectedUpdatedAt: row.updated_at, actorId: memberOfA, next: { is_owner: false, is_active: false, title: "Edited late", module_access: { loads: "edit" } } });
    assert(off.linkVoided, "the late deactivation is not reported like any other");
    m = must(await svc.from("organization_members").select("id, title, module_access, is_active, updated_at").eq("organization_id", A).eq("user_id", res.userId).single(), "m") as typeof m;
    assert(!m.is_active, "the late deactivation was lost");
    // The same for an existing account that pressed Join.
    const id = await established("m1-joiner");
    const inv = await inviteNoted(req(A, email("m1-joiner"), roomAdminA));
    const r2 = await rowByEmail(A, email("m1-joiner"));
    assert((await acceptInvitation(svc, tokenOf(inv.inviteLink), id)).status === "joined", "join");
    await updateInvitation(svc, { organizationId: A, id: r2.id, expectedUpdatedAt: r2.updated_at, actorId: memberOfA, next: { is_owner: false, is_active: false, title: null, module_access: { loads: "view" } } });
    assert(!(await memberRow(A, id)).is_active, "the late deactivation of a joined account was lost");
  });

  // M2: a row whose link was never issued (the process died between binding and issuing) is recovered by New invite link.
  await check("M2: a new account's row bound but never issued (a failure between bind and issue): New invite link resumes it and the link walks to the end", async () => {
    const e = email("m2-stuck");
    const r = req(A, e, roomAdminA);
    const rowId = await startInvite(svc, r);
    const claim = must(await svc.from("invite_claims").insert({ email: e, organization_id: A, created_by: memberOfA }).select("id").single(), "claim") as { id: string };
    void claim;
    const made = await svc.auth.admin.createUser({ email: e, email_confirm: false, user_metadata: { full_name: "QA Person" } });
    assert(!made.error && made.data.user, "user");
    await bindNewInvitation(svc, { organizationId: A, id: rowId, userId: made.data.user!.id });
    // ... and invite_issue never ran: the claim is unbound, nothing was sent.
    await touchInvitation(svc, { organizationId: A, id: rowId, by: memberOfA });
    const row = (await getInvitation(svc, A, rowId))!;
    const issued = await issueRowLink(svc, { row, actor: roomAdminA, inviterName: "QA Admin" });
    assert(issued.delivered && issued.emailKind === "invite", `relink: ${JSON.stringify({ ...issued, url: undefined })}`);
    emitted.push({ outcome: "m2", token: tokenOf(issued.url) });
    assert((await setPasswordOnPage(await continueWithLink(issued.url), PASSWORD)) === "enrolled", "the resumed link does not enrol");
    assert((await memberRow(A, made.data.user!.id)).id === rowId, "no membership with the row's id");
  });
  await check("M2: a row skipped at enrolment (its room archived then) is recovered by New invite link: an invitation the account can join", async () => {
    const E = (must(await svc.from("organizations").insert({ name: `${PREFIX} ${RUN} E` }).select("id").single(), "room E") as { id: string }).id;
    const adminE = await established("m2-admin-e");
    must(await svc.from("organization_members").insert({ organization_id: E, user_id: adminE, is_owner: true, module_access: {} }), "owner of E");
    const e = email("m2-skipped");
    const res = await inviteNoted(req(E, e, { kind: "room_admin", userId: adminE }));
    must(await svc.from("organizations").update({ archived_at: new Date().toISOString() }).eq("id", E), "archive E");
    assert((await setPasswordOnPage(await continueWithLink(res.inviteLink), PASSWORD)) === "enrolled", "enrol");
    assert((await roomsOf(res.userId)).length === 0, "a membership in an archived room");
    must(await svc.from("organizations").update({ archived_at: null }).eq("id", E), "restore E");
    const row = (await getInvitation(svc, E, res.memberId))!;
    assert(row.kind === "new", "the skipped row is not pending");
    await touchInvitation(svc, { organizationId: E, id: row.id, by: adminE });
    const issued = await issueRowLink(svc, { row, actor: { kind: "room_admin", userId: adminE }, inviterName: "QA Admin" });
    assert(issued.delivered && issued.emailKind === "join", `relink: ${JSON.stringify({ ...issued, url: undefined })}`);
    emitted.push({ outcome: "m2-skipped", token: tokenOf(issued.url) });
    const joined = await acceptInvitation(svc, tokenOf(issued.url), res.userId);
    assert(joined.status === "joined" && joined.memberId === row.id, `join: ${joined.status}`);
  });

  // The grant rule at Continue (round 3, informational): a link from someone who has lost the right opens nothing.
  await check("a new account's link from an admin who lost the right is refused at Continue; enrolment would not apply it either", async () => {
    const adminX = await established("grant-x");
    must(await svc.from("organization_members").insert({ organization_id: A, user_id: adminX, module_access: { admin: "edit" } }), "admin X");
    const res = await inviteNoted(req(A, email("grant-target"), { kind: "room_admin", userId: adminX }));
    assert(await linkGrantHolds(svc, tokenOf(res.inviteLink)), "refused while the grant holds");
    must(await svc.from("organization_members").update({ module_access: {} }).eq("organization_id", A).eq("user_id", adminX), "demote X");
    assert(!(await linkGrantHolds(svc, tokenOf(res.inviteLink))), "Continue would open a link whose grant is gone");
    assert((await setPasswordOnPage(await continueWithLink(res.inviteLink), PASSWORD)) === "enrolled", "enrol");
    assert((await roomsOf(res.userId)).length === 0, "enrolment applied a grant that no longer holds");
    // A current admin's New invite link stands behind it again.
    await touchInvitation(svc, { organizationId: A, id: res.memberId, by: memberOfA });
    const row = (await getInvitation(svc, A, res.memberId))!;
    const issued = await issueRowLink(svc, { row, actor: roomAdminA, inviterName: "QA Admin" });
    emitted.push({ outcome: "grant", token: tokenOf(issued.url) });
    assert((await acceptInvitation(svc, tokenOf(issued.url), res.userId)).status === "joined", "the re-granted invitation cannot be joined");
  });

  // H1 (round 3): every team action on a pending row answers the same, whatever is hidden behind it.
  await check("H1: edit, New invite link, deactivate, activate and re-invite answer and audit the same for every hidden state of a pending row", async () => {
    const states: Record<string, () => Promise<string>> = {
      "new, not answered": async () => {
        const e = email("h1-new");
        await inviteNoted(req(A, e, roomAdminA));
        return e;
      },
      "existing, not answered": async () => {
        await established("h1-existing");
        await inviteNoted(req(A, email("h1-existing"), roomAdminA));
        return email("h1-existing");
      },
      "existing, declined": async () => {
        const id = await established("h1-declined");
        const out = await inviteNoted(req(A, email("h1-declined"), roomAdminA));
        assert((await declineInvitation(svc, tokenOf(out.inviteLink), id)) === "declined", "decline");
        return email("h1-declined");
      },
      "held back: a platform administrator's address": async () => {
        await inviteNoted(req(A, email("platform"), roomAdminA));
        return email("platform");
      },
      "held back: a banned account": async () => {
        const id = await established("h1-banned");
        assert(!(await svc.auth.admin.updateUserById(id, { ban_duration: "876000h" })).error, "ban");
        await inviteNoted(req(A, email("h1-banned"), roomAdminA));
        return email("h1-banned");
      },
      "held back: the address moved": async () => {
        const id = await established("h1-moved");
        await inviteNoted(req(A, email("h1-moved"), roomAdminA));
        assert(!(await svc.auth.admin.updateUserById(id, { email: email("h1-moved-away"), email_confirm: true })).error, "move");
        return email("h1-moved");
      },
      "expired by the open cap": async () => {
        await established("h1-capped");
        await inviteNoted(req(A, email("h1-capped"), roomAdminA));
        must(await svc.from("room_invitations").update({ link_hash: null, link_issued_at: null }).eq("organization_id", A).eq("email", email("h1-capped")), "expire");
        return email("h1-capped");
      },
      "stuck unbound (nothing after the answer ran)": async () => {
        const e = email("h1-unbound");
        await startInvite(svc, req(A, e, roomAdminA));
        return e;
      },
    };
    const seen: Record<string, string> = {};
    for (const [label, make] of Object.entries(states)) {
      const e = await make();
      const out: Record<string, unknown> = {};
      let row = await rowByEmail(A, e);
      const v0 = row.updated_at;
      const next = (active: boolean, title: string | null) => ({ is_owner: false, is_active: active, title, module_access: { loads: "view" as const } });
      // Edit (the title), as updateMember writes a pending row.
      const edit = await updateInvitation(svc, { organizationId: A, id: row.id, expectedUpdatedAt: row.updated_at, actorId: memberOfA, next: next(true, "Edited") });
      out.edit = edit.linkVoided;
      row = await rowByEmail(A, e);
      out.editMovedVersion = row.updated_at !== v0;
      const v1 = row.updated_at;
      // New invite link, as regenerateInviteLink does it: touch, then the row's link by what is behind it.
      out.relink = await codeOf(
        (async () => {
          await touchInvitation(svc, { organizationId: A, id: row.id, by: memberOfA });
          const fresh = (await getInvitation(svc, A, row.id))!;
          const issued = await issueRowLink(svc, { row: fresh, actor: roomAdminA, inviterName: "QA Admin" });
          emitted.push({ outcome: `h1-${label}`, token: tokenOf(issued.url) });
        })(),
      );
      row = await rowByEmail(A, e);
      out.relinkKeptVersion = row.updated_at === v1;
      // Deactivate: the audit payload setMemberActive writes.
      const off = await updateInvitation(svc, { organizationId: A, id: row.id, expectedUpdatedAt: row.updated_at, actorId: memberOfA, next: next(false, "Edited") });
      out.deactivate = memberActiveAuditPayload(true, false, off.linkVoided);
      row = await rowByEmail(A, e);
      // New invite link on the deactivated row: refused before anything (as canIssueLink refuses it on the screen).
      out.relinkInactive = await codeOf(touchInvitation(svc, { organizationId: A, id: row.id, by: memberOfA }));
      // Activate.
      const on = await updateInvitation(svc, { organizationId: A, id: row.id, expectedUpdatedAt: row.updated_at, actorId: memberOfA, next: next(true, "Edited") });
      out.activate = memberActiveAuditPayload(false, true, on.linkVoided);
      // A stale version and a re-invite of the same address.
      out.stale = await codeOf(updateInvitation(svc, { organizationId: A, id: row.id, expectedUpdatedAt: v0, actorId: memberOfA, next: next(false, "Edited") }));
      out.reinvite = await codeOf(startInvite(svc, req(A, e, roomAdminA)));
      row = await rowByEmail(A, e);
      out.visible = { status: row.status === "accepted" ? "accepted" : "pending", is_active: row.is_active, title: row.title };
      seen[label] = JSON.stringify(out);
    }
    const distinct = new Set(Object.values(seen));
    assert(distinct.size === 1, `the room can tell them apart:\n${Object.entries(seen).map(([k, v]) => `  ${k}: ${v}`).join("\n")}`);
    console.log(`  every state: ${[...distinct][0]}`);
  });

  // I2: deactivating a live owner while that owner writes audit rows: no deadlock on either side.
  await check("race, 100 rounds: an owner deactivated by another owner while writing audit rows from 12 connections — no deadlock", async () => {
    const D = (must(await svc.from("organizations").insert({ name: `${PREFIX} ${RUN} D` }).select("id").single(), "room D") as { id: string }).id;
    const x = await established("deact-i2-x");
    const y = await established("deact-i2-y");
    must(await svc.from("organization_members").insert([
      { organization_id: D, user_id: x, is_owner: true, module_access: {} },
      { organization_id: D, user_id: y, is_owner: true, module_access: {} },
    ]), "owners of D");
    const writers = await Promise.all(Array.from({ length: 12 }, () => signedInClient(email("deact-i2-x"), PASSWORD)));
    const deadlocks: string[] = [];
    let deactivated = 0;
    for (let round = 0; round < 100; round++) {
      const m = await memberRow(D, x);
      // The owner keeps writing from every connection until the deactivation has answered.
      let done = false;
      const results: { error: { code?: string; message: string } | null }[] = [];
      const writes = writers.map(async (w) => {
        while (!done) results.push(await w.client.rpc("record_audit_event", { p_org: D, p_entity_type: "organization", p_entity_id: D, p_action: "organization.updated", p_payload: { round } }));
      });
      await sleep(5);
      const d = await svc.rpc("member_deactivate", { p_org: D, p_member_id: m.id, p_expected_updated_at: m.updated_at, p_by: y });
      done = true;
      await Promise.all(writes);
      for (const r of [...results, d]) if (r.error && (r.error.code === "40P01" || /deadlock/i.test(r.error.message))) deadlocks.push(`round ${round}: ${r.error.message}`);
      if (d.error) {
        if (d.error.code === "40P01" || /deadlock/i.test(d.error.message)) continue;
        throw new Error(`round ${round}: deactivation failed: ${d.error.message}`);
      }
      deactivated++;
      must(await svc.from("organization_members").update({ is_active: true }).eq("organization_id", D).eq("user_id", x), "re-activate");
    }
    assert(deadlocks.length === 0, `${deadlocks.length} deadlocks: ${deadlocks.slice(0, 3).join("; ")}`);
    assert(deactivated === 100, `${deactivated} deactivations`);
  });

  // ── Room invitations (migration 0026): an existing account joins only by accepting, with its own session ──
  const passwordHash = (id: string) => sql(`select encrypted_password from auth.users where id = ${q(id)}`);
  await check("invitation: an established account of B joins A with its own session; password, sessions, profile and B untouched; a second Join refused", async () => {
    const id = await established("joiner");
    must(await svc.from("organization_members").insert({ organization_id: B, user_id: id, module_access: { loads: "edit" } }), "member of B");
    must(await svc.from("profiles").update({ full_name: "Own Name" }).eq("id", id), "profile");
    const s = await signedInClient(email("joiner"), PASSWORD);
    const hashBefore = passwordHash(id);
    const out = await inviteNoted({ ...req(A, email("joiner"), roomAdminA), fullName: "Typed Name", moduleAccess: { reports: "view" } });
    assert(out.kind === "invited" && out.delivered && !out.voided, `got ${out.kind}`);
    const token = tokenOf(out.inviteLink);
    assert(JSON.stringify(await roomsOf(id)) === JSON.stringify([B]), "a membership before Join");
    assert((await tokenPower(s.accessToken, A)).read === 0, "the pending invitation reads room A");
    const page = await invitationByLink(svc, token);
    assert(page?.state === "open" && page.userId === id && page.roomName === `${PREFIX} ${RUN} A`, `page ${JSON.stringify(page)}`);
    assert((await acceptInvitation(svc, token, memberOfA)).status === "wrong_account", "another account joined");
    const joined = await acceptInvitation(svc, token, id);
    assert(joined.status === "joined" && joined.memberId === out.memberId && joined.organizationId === A, `join ${JSON.stringify(joined)}`);
    assert(JSON.stringify(await roomsOf(id)) === JSON.stringify([A, B].sort()), "rooms after Join");
    const m = must(await svc.from("organization_members").select("id, is_owner, is_active, title, module_access").eq("organization_id", A).eq("user_id", id).single(), "m") as { id: string; is_owner: boolean; is_active: boolean; title: string | null; module_access: unknown };
    assert(m.id === out.memberId && !m.is_owner && m.is_active && JSON.stringify(m.module_access) === JSON.stringify({ reports: "view" }), `membership ${JSON.stringify(m)}`);
    assert(passwordHash(id) === hashBefore && (await alive(s.client)) && !(await signIn(email("joiner"), PASSWORD)).error, "the password or the session changed");
    assert((await claimOf(id)) === null && !(await bannedNow(id)), "a claim or a ban appeared");
    const profile = must(await svc.from("profiles").select("full_name").eq("id", id).single(), "profile") as { full_name: string };
    assert(profile.full_name === "Own Name", "the typed name overwrote the profile");
    assert((await tokenPower(s.accessToken, A)).read >= 1, "Join gave no access");
    assert((await acceptInvitation(svc, token, id)).status === "invalid", "a second Join");
    assert((await declineInvitation(svc, token, id)) === "invalid", "a Decline after Join");
    const audit = must(await svc.from("audit_log").select("action, actor_id").eq("organization_id", A).eq("entity_id", out.memberId), "audit") as { action: string; actor_id: string }[];
    assert(audit.some((a) => a.action === "member.joined" && a.actor_id === id), "no member.joined row");
  });
  await check("invitation: Decline leaves room A nothing and the row's version alone; quiet for 30 days; then a new link re-opens it and the old one dies", async () => {
    const id = await established("decliner");
    const out = await inviteNoted(req(A, email("decliner"), roomAdminA));
    const token = tokenOf(out.inviteLink);
    const v1 = (await invitationOf(A, email("decliner"))).updated_at;
    assert((await declineInvitation(svc, token, memberOfA)) === "wrong_account", "another account declined");
    assert((await declineInvitation(svc, token, id)) === "declined", "decline");
    assert((await acceptInvitation(svc, token, id)).status === "invalid", "joined after declining");
    const row = await invitationOf(A, email("decliner"));
    assert(row.status === "declined" && row.updated_at === v1, "the version moved with the decline");
    const audit = must(await svc.from("audit_log").select("id").eq("organization_id", A).eq("entity_id", out.memberId), "audit") as unknown[];
    assert(audit.length === 0, "the decline left an audit row in the room");
    assert((await roomsOf(id)).length === 0, "a membership appeared");
    // For 30 days the room's new links send nothing (it is told the same as always); then one re-opens it.
    const quiet = await issueInvitationLink(svc, { organizationId: A, id: out.memberId });
    assert(!quiet.delivered && (await invitationOf(A, email("decliner"))).status === "declined", "a link went out within the quiet period");
    must(await svc.from("room_invitations").update({ decided_at: new Date(Date.now() - 31 * 86400_000).toISOString() }).eq("id", out.memberId), "age the decline");
    const again = await issueInvitationLink(svc, { organizationId: A, id: out.memberId });
    assert(again.delivered, "the new link was not sent");
    assert((await invitationOf(A, email("decliner"))).status === "pending", "not re-opened");
    assert((await invitationByLink(svc, token)) === null, "the old link still opens");
    assert((await invitationOf(A, email("decliner"))).updated_at === v1, "the version moved with the new link");
  });
  await check("invitation: an account still on its first invite in B is sent A's invitation and joins only after setting its password", async () => {
    const e = email("first-then-join");
    const first = await inviteNoted(req(B, e, roomAdminB));
    const inv = await inviteNoted(req(A, e, roomAdminA));
    assert(first.kind === "created" && inv.kind === "invited" && inv.delivered, `got ${first.kind}, ${inv.kind}`);
    const s = await continueWithLink(first.inviteLink);
    assert((await acceptInvitation(svc, tokenOf(inv.inviteLink), first.userId)).status === "not_ready", "joined before enrolling");
    assert((await setPasswordOnPage(s, PASSWORD)) === "enrolled", "enrol");
    assert((await acceptInvitation(svc, tokenOf(inv.inviteLink), first.userId)).status === "joined", "join after enrolling");
    assert(JSON.stringify(await roomsOf(first.userId)) === JSON.stringify([A, B].sort()), "rooms");
  });
  await check("invitation: deactivated by the room, its link dies and no new one is issued; an old version is stale", async () => {
    const id = await established("deact-inv");
    const out = await inviteNoted(req(A, email("deact-inv"), roomAdminA));
    const row = await invitationOf(A, email("deact-inv"));
    const next = { is_owner: false, is_active: false, title: null, module_access: { loads: "view" as const } };
    const r = await updateInvitation(svc, { organizationId: A, id: row.id, expectedUpdatedAt: row.updated_at, actorId: memberOfA, next });
    assert(r.linkVoided, "no link voided");
    assert((await acceptInvitation(svc, tokenOf(out.inviteLink), id)).status === "invalid", "joined a deactivated invitation");
    await refused(issueInvitationLink(svc, { organizationId: A, id: row.id }), "member_inactive");
    await refused(updateInvitation(svc, { organizationId: A, id: row.id, expectedUpdatedAt: row.updated_at, actorId: memberOfA, next: { ...next, is_active: true } }), "stale_record");
    await refused(updateInvitation(svc, { organizationId: A, id: row.id, expectedUpdatedAt: (await invitationOf(A, email("deact-inv"))).updated_at, actorId: adminOfB, next: { ...next, is_active: true } }), "forbidden");
  });
  await check("0029 (B): the last real owner is kept while only a pending owner invitation stands — the same answers for a new address and an existing account", async () => {
    const answers: Record<string, string> = {};
    for (const kind of ["new", "existing"] as const) {
      const C = (must(await svc.from("organizations").insert({ name: `${PREFIX} ${RUN} C-${kind}` }).select("id").single(), "room C") as { id: string }).id;
      const owner = await established(`c-owner-${kind}`);
      must(await svc.from("organization_members").insert({ organization_id: C, user_id: owner, is_owner: true, module_access: {} }), "owner of C");
      if (kind === "existing") await established(`c-invitee-${kind}`);
      const out = await inviteNoted({ ...req(C, email(`c-invitee-${kind}`), platformActor), isOwner: true });
      assert(out.kind === (kind === "new" ? "created" : "invited"), `got ${out.kind}`);
      const live = must(await svc.rpc("room_live_owner_count", { p_org: C, p_except_member: null, p_except_invitation: null }), "count") as number;
      assert(live === 2, `live owners ${live}`);
      const m = must(await svc.from("organization_members").select("id, updated_at").eq("organization_id", C).eq("user_id", owner).single(), "owner row") as { id: string; updated_at: string };
      const out1 = await codeOf(deactivate(svc, { organizationId: C, memberId: m.id, expectedUpdatedAt: m.updated_at, actorId: platform }));
      const demote = await svc.from("organization_members").update({ is_owner: false }).eq("id", m.id).select("id");
      const remove = await svc.from("organization_members").delete().eq("id", m.id).select("id");
      const still = must(await svc.from("organization_members").select("is_owner, is_active").eq("id", m.id).single(), "owner after") as { is_owner: boolean; is_active: boolean };
      answers[kind] = JSON.stringify({ deactivate: out1, demote: demote.error?.message ?? "ok", remove: remove.error?.message ?? "ok", still });
    }
    assert(answers.new === answers.existing, `the kinds differ: ${JSON.stringify(answers)}`);
    assert(answers.new === JSON.stringify({ deactivate: "last_owner", demote: "last_owner", remove: "last_owner", still: { is_owner: true, is_active: true } }), answers.new);
  });
  await check("0029 (B): a room whose only owner is still invited keeps that invitation (last_owner on its own deactivation), for either kind", async () => {
    for (const kind of ["new", "existing"] as const) {
      const C = (must(await svc.from("organizations").insert({ name: `${PREFIX} ${RUN} C0-${kind}` }).select("id").single(), "room C0") as { id: string }).id;
      if (kind === "existing") await established(`c0-invitee-${kind}`);
      await inviteNoted({ ...req(C, email(`c0-invitee-${kind}`), platformActor), isOwner: true });
      const row = await invitationOf(C, email(`c0-invitee-${kind}`));
      await refused(updateInvitation(svc, { organizationId: C, id: row.id, expectedUpdatedAt: row.updated_at, actorId: platform, next: { is_owner: true, is_active: false, title: null, module_access: {} } }), "last_owner");
    }
  });
  await check("0029 (C3a): a room admin gets 3 link requests a day per row, the invite counted, the same for a new address and an existing account; a platform admin is not refused", async () => {
    const answers: Record<string, string> = {};
    for (const kind of ["new", "existing"] as const) {
      const F = (must(await svc.from("organizations").insert({ name: `${PREFIX} ${RUN} F-${kind}` }).select("id").single(), "room F") as { id: string }).id;
      const admin = await established(`f-admin-${kind}`);
      must(await svc.from("organization_members").insert({ organization_id: F, user_id: admin, is_owner: true, module_access: {} }), "admin of F");
      if (kind === "existing") await established(`f-invitee-${kind}`);
      const out = await inviteNoted(req(F, email(`f-invitee-${kind}`), { kind: "room_admin", userId: admin }));
      assert(out.kind === (kind === "new" ? "created" : "invited"), `got ${out.kind}`);
      const row = await invitationOf(F, email(`f-invitee-${kind}`));
      const seq: string[] = [];
      for (let i = 0; i < 3; i++) seq.push(await codeOf(touchInvitation(svc, { organizationId: F, id: row.id, by: admin })));
      seq.push(await codeOf(touchInvitation(svc, { organizationId: F, id: row.id, by: platform })));
      // A day later the room may ask again.
      must(await svc.from("room_invitations").update({ link_request_window_start: new Date(Date.now() - 25 * 3600_000).toISOString() }).eq("id", row.id), "age the window");
      seq.push(await codeOf(touchInvitation(svc, { organizationId: F, id: row.id, by: admin })));
      answers[kind] = seq.join(",");
    }
    assert(answers.new === answers.existing, `the kinds differ: ${JSON.stringify(answers)}`);
    assert(answers.new === "ok,ok,link_daily_cap,ok,ok", answers.new);
  });
  await check("0029 (C3b): an inviter who is not a platform admin creates 50 invitations a day, then invite_daily_cap; older ones and platform admins do not count", async () => {
    const G = (must(await svc.from("organizations").insert({ name: `${PREFIX} ${RUN} G` }).select("id").single(), "room G") as { id: string }).id;
    const admin = await established("g-admin");
    must(await svc.from("organization_members").insert({ organization_id: G, user_id: admin, is_owner: true, module_access: {} }), "admin of G");
    const rows = Array.from({ length: 50 }, (_, i) => ({ organization_id: G, email: email(`g-bulk-${i}`), full_name: "QA Bulk", created_by: admin }));
    must(await svc.from("room_invitations").insert(rows), "50 rows");
    await refused(startInvite(svc, req(G, email("g-51"), { kind: "room_admin", userId: admin })), "invite_daily_cap");
    assert((await codeOf(startInvite(svc, req(G, email("g-platform"), platformActor)))) === "ok", "a platform admin was refused");
    must(await svc.from("room_invitations").update({ created_at: new Date(Date.now() - 25 * 3600_000).toISOString() }).eq("organization_id", G).eq("created_by", admin).like("email", "%g-bulk-0%"), "age one");
    assert((await codeOf(startInvite(svc, req(G, email("g-51"), { kind: "room_admin", userId: admin })))) === "ok", "an older invitation still counted");
  });
  await check("0029 (C4): room_invitation_link answers not_found for an accepted row", async () => {
    const id = await established("c4-joiner");
    const out = await inviteNoted(req(A, email("c4-joiner"), roomAdminA));
    assert(out.kind === "invited" && out.delivered, `got ${out.kind}`);
    assert((await acceptInvitation(svc, tokenOf(out.inviteLink), id)).status === "joined", "join");
    const row = must(await svc.from("room_invitations").select("id, status").eq("organization_id", A).eq("email", email("c4-joiner").toLowerCase()).single(), "row") as { id: string; status: string };
    assert(row.status === "accepted", row.status);
    await refused(issueInvitationLink(svc, { organizationId: A, id: row.id }), "not_found");
  });

  await check("tokens appear only in their own link: never in an outcome, and only their hash is stored", async () => {
    assert(emitted.length > 20, `too little to check: ${emitted.length}`);
    for (const { outcome, token } of emitted) {
      for (const other of emitted) assert(!outcome.includes(other.token), "a token appeared in an outcome");
      assert(!outcome.includes(sha(token)), "a link hash appeared in an outcome");
    }
    const stored = [
      ...(must(await svc.from("invite_claims").select("link_hash"), "hashes") as { link_hash: string | null }[]),
      ...(must(await svc.from("room_invitations").select("link_hash"), "invitation hashes") as { link_hash: string | null }[]),
    ];
    for (const { token } of emitted) assert(!stored.some((r) => r.link_hash === token), "a token is stored in clear");
  });
}

/** Right after `npm run db:reset` PostgREST may still be loading its schema cache (PGRST002): wait up to 60 s. */
async function waitForApi() {
  for (let i = 0; i < 120; i++) {
    const { error } = await svc.from("organizations").select("id").limit(1);
    if (!error) return;
    if (error.code !== "PGRST002" && !/schema cache/i.test(error.message)) throw new Error(`API not usable: ${error.message}`);
    await sleep(500);
  }
  throw new Error("API did not become ready within 60 s");
}

async function run() {
  let exitCode = 0;
  try {
    await waitForApi();
    await sweep();
    await main();
  } catch (e) {
    console.error(`qa-invites stopped: ${e instanceof Error ? e.message : String(e)}`);
    exitCode = 1;
  } finally {
    try {
      await sweep();
    } catch (e) {
      console.error(`qa-invites cleanup failed: ${e instanceof Error ? e.message : String(e)}`);
      exitCode = 1;
    }
  }
  console.log(`\n${passed} passed, ${failures.length} failed`);
  for (const f of failures) console.log(`  FAIL ${f}`);
  process.exit(failures.length || exitCode ? 1 : 0);
}

void run();
