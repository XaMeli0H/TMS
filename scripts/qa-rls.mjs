// Row-level security check against the LOCAL Supabase stack.
//
// Creates two throwaway rooms (A, B) and users through the service key, signs
// each user in with the publishable key, and runs every check through real
// PostgREST with that user's JWT. Prints one PASS/FAIL line per assertion,
// deletes its throwaway data and exits non-zero on any failure.
//
// Users: owner A, viewer A (view on every case module), member A (no modules),
// admin A (admin: edit, not owner), owner B, and a platform admin who is in no room.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { CASES } from "./qa-rls.cases.mjs";

process.loadEnvFile(".env.local");
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PUBLISHABLE = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_ || !PUBLISHABLE || !SERVICE) {
  console.error("qa:rls needs NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SERVICE_ROLE_KEY (npm run env:local).");
  process.exit(1);
}
const host = new URL(URL_).hostname;
if (host !== "localhost" && host !== "127.0.0.1") {
  console.error(`qa:rls refuses to run against ${host}: only localhost or 127.0.0.1.`);
  process.exit(1);
}

const PREFIX = "qa-rls";
const RUN = randomBytes(4).toString("hex");
const PASSWORD = `${PREFIX}-${randomBytes(12).toString("hex")}`;
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const svc = createClient(URL_, SERVICE, opts);
const anon = createClient(URL_, PUBLISHABLE, opts);

// ── assertions ──────────────────────────────────────────────────────────────
// A refusal must be the refusal we expect: an error with a permission code
// (RLS, privilege, our guards), never a typo such as an unknown column.
const DENIED = ["42501"];
const describe = (res) => (res.error ? `${res.error.code} ${res.error.message}` : `ok (${res.data?.length ?? res.count ?? "no"} rows)`);
const expect = {
  denied(res, codes = DENIED) {
    if (!res.error) throw new Error(`expected refusal ${codes.join("|")}, got ${describe(res)}`);
    if (!codes.includes(res.error.code)) throw new Error(`expected ${codes.join("|")}, got ${describe(res)}`);
  },
  ok(res) {
    if (res.error) throw new Error(`expected success, got ${describe(res)}`);
  },
  rows(res, n) {
    if (res.error) throw new Error(`expected ${n} rows, got ${describe(res)}`);
    if (res.data.length !== n) throw new Error(`expected ${n} rows, got ${res.data.length}`);
  },
  atLeast(res, n) {
    if (res.error) throw new Error(`expected at least ${n} rows, got ${describe(res)}`);
    if (res.data.length < n) throw new Error(`expected at least ${n} rows, got ${res.data.length}`);
  },
  count(res, n) {
    if (res.error) throw new Error(`expected ${n} affected rows, got ${describe(res)}`);
    if (res.count !== n) throw new Error(`expected ${n} affected rows, got ${res.count}`);
  },
  /** Reads nothing: permission denied or zero rows. */
  none(res) {
    if (res.error && DENIED.includes(res.error.code)) return;
    if (res.error) throw new Error(`expected nothing, got ${describe(res)}`);
    if (res.data.length !== 0) throw new Error(`expected 0 rows, got ${res.data.length}`);
  },
  includes(res, id, yes = true) {
    if (res.error) throw new Error(`rpc failed: ${describe(res)}`);
    const list = (res.data ?? []).map((r) => (typeof r === "string" ? r : Object.values(r)[0]));
    if (list.includes(id) !== yes) throw new Error(`expected ${yes ? "" : "no "}${id} in [${list.join(", ")}]`);
  },
  equals(res, value) {
    if (res.error) throw new Error(`rpc failed: ${describe(res)}`);
    if (res.data !== value) throw new Error(`expected ${JSON.stringify(value)}, got ${JSON.stringify(res.data)}`);
  },
};

let passed = 0;
const failures = [];
function checker(section) {
  return async (label, fn) => {
    try {
      await fn();
      passed++;
      console.log(`PASS ${section}: ${label}`);
    } catch (e) {
      failures.push(`${section}: ${label}`);
      console.log(`FAIL ${section}: ${label} — ${e.message}`);
    }
  };
}

function must({ data, error }, what) {
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

// ── setup and cleanup ─────────────────────────────────────────────────────

async function sweep() {
  // Leftovers of an interrupted run: module tables, then rooms (cascades members, audit, prefs), then users.
  // Tables in reverse case order, so a referencing table (drivers) is emptied before the one it references (teams);
  // custom cases take part when marked `sweep: true`.
  const rooms = must(await svc.from("organizations").select("id").like("name", `${PREFIX} %`), "list rooms");
  const tables = [...new Set(CASES.filter((x) => !x.custom || x.sweep).map((c) => c.table).reverse())];
  for (const table of tables) {
    if (rooms.length) must(await svc.from(table).delete().in("organization_id", rooms.map((r) => r.id)), `clean ${table}`);
  }
  must(await svc.from("organizations").delete().like("name", `${PREFIX} %`), "delete rooms");
  for (let page = 1; ; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`list users: ${error.message}`);
    for (const user of data.users) {
      if (user.email?.startsWith(`${PREFIX}-`) && user.email.endsWith("@example.test")) {
        const { error: delError } = await svc.auth.admin.deleteUser(user.id);
        if (delError) throw new Error(`delete user: ${delError.message}`);
      }
    }
    if (data.users.length < 1000) break;
  }
}

async function makeUser(role, fullName) {
  const email = `${PREFIX}-${RUN}-${role}@example.test`;
  const { data, error } = await svc.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error) throw new Error(`create ${role}: ${error.message}`);
  const db = createClient(URL_, PUBLISHABLE, opts);
  const signIn = await db.auth.signInWithPassword({ email, password: PASSWORD });
  if (signIn.error) throw new Error(`sign in ${role}: ${signIn.error.message}`);
  return { id: data.user.id, db };
}

async function setup() {
  const caseModules = [...new Set(CASES.map((c) => c.module).filter((m) => m && m !== "admin"))];
  const [A, B] = must(
    await svc
      .from("organizations")
      .insert([{ name: `${PREFIX} ${RUN} A` }, { name: `${PREFIX} ${RUN} B`, enabled_modules: ["loads", ...caseModules] }], {
        defaultToNull: false,
      })
      .select("id, name")
      .order("name"),
    "create rooms",
  ).map((r) => r.id);

  const u = {
    ownerA: await makeUser("owner-a", "QA Owner A"),
    viewerA: await makeUser("viewer-a", "QA Viewer A"),
    memberA: await makeUser("member-a", "QA Member A"),
    adminA: await makeUser("admin-a", "QA Admin A"),
    ownerB: await makeUser("owner-b", "QA Owner B"),
    platform: await makeUser("platform", "QA Platform"),
  };
  const viewAccess = Object.fromEntries(["loads", ...caseModules].map((m) => [m, "view"]));
  must(
    await svc.from("organization_members").insert([
      { organization_id: A, user_id: u.ownerA.id, is_owner: true },
      { organization_id: A, user_id: u.viewerA.id, module_access: viewAccess },
      { organization_id: A, user_id: u.memberA.id, module_access: {} },
      { organization_id: A, user_id: u.adminA.id, module_access: { admin: "edit" } },
      { organization_id: B, user_id: u.ownerB.id, is_owner: true },
    ], { defaultToNull: false }),
    "create memberships",
  );
  must(await svc.from("platform_admins").insert({ user_id: u.platform.id }), "create platform admin");
  return { svc, anon, A, B, u, expect };
}

// ── the generic matrix for module tables ──────────────────────────────────

async function genericCase(c, ctx) {
  const { svc: s, anon: a, A, B, u } = ctx;
  const check = checker(c.table);
  if (!c.module || !c.insertRow || !c.patch) {
    await check("case is complete", async () => {
      throw new Error("a case without custom() needs module, insertRow and patch");
    });
    return;
  }
  const T = c.table;
  const rowA = must(await s.from(T).insert(c.insertRow(A, ctx)).select("id").single(), `seed ${T} in A`);
  must(await s.from(T).insert(c.insertRow(B, ctx)).select("id").single(), `seed ${T} in B`);

  await check("owner B reads 0 rows of A", async () => expect.rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0));
  await check("owner B cannot insert into A", async () => expect.denied(await u.ownerB.db.from(T).insert(c.insertRow(A, ctx))));
  await check("member without the module reads 0 rows", async () =>
    expect.rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0));
  await check("viewer reads rows", async () => expect.atLeast(await u.viewerA.db.from(T).select("id").eq("organization_id", A), 1));
  await check("viewer cannot insert", async () => expect.denied(await u.viewerA.db.from(T).insert(c.insertRow(A, ctx))));
  await check("viewer cannot update", async () =>
    expect.count(await u.viewerA.db.from(T).update(c.patch, { count: "exact" }).eq("id", rowA.id), 0));
  await check("owner inserts", async () => expect.ok(await u.ownerA.db.from(T).insert(c.insertRow(A, ctx))));
  await check("owner updates", async () =>
    expect.count(await u.ownerA.db.from(T).update(c.patch, { count: "exact" }).eq("id", rowA.id), 1));
  await check("platform admin reads rows of a room they are not in", async () =>
    expect.atLeast(await u.platform.db.from(T).select("id").eq("organization_id", A), 1));
  await check("owner cannot move a row to room B", async () =>
    expect.denied(await u.ownerA.db.from(T).update({ organization_id: B }).eq("id", rowA.id)));
  await check("platform admin cannot move a row to room B", async () =>
    expect.denied(await u.platform.db.from(T).update({ organization_id: B }).eq("id", rowA.id)));
  await check("service key cannot move a row to room B", async () =>
    expect.denied(await s.from(T).update({ organization_id: B }).eq("id", rowA.id)));
  await check("anon reads nothing", async () => expect.none(await a.from(T).select("id")));
}

// ── checks of the platform tables and helpers ─────────────────────────────

async function platformChecks(ctx) {
  const { svc: s, anon: a, A, B, u } = ctx;
  const { denied, ok, rows, count, none, includes, equals } = expect;
  const roomName = async (id) => must(await s.from("organizations").select("name").eq("id", id).single(), "read room").name;

  let check = checker("organizations");
  await check("member reads own room", async () => rows(await u.memberA.db.from("organizations").select("id").eq("id", A), 1));
  await check("member reads 0 of room B", async () => rows(await u.memberA.db.from("organizations").select("id").eq("id", B), 0));
  await check("owner B reads 0 of room A", async () => rows(await u.ownerB.db.from("organizations").select("id").eq("id", A), 0));
  await check("member cannot rename the room", async () => {
    count(await u.memberA.db.from("organizations").update({ name: `${PREFIX} ${RUN} A x` }, { count: "exact" }).eq("id", A), 0);
    if ((await roomName(A)) !== `${PREFIX} ${RUN} A`) throw new Error("room renamed");
  });
  await check("owner B cannot rename room A", async () => {
    count(await u.ownerB.db.from("organizations").update({ name: `${PREFIX} ${RUN} A x` }, { count: "exact" }).eq("id", A), 0);
    if ((await roomName(A)) !== `${PREFIX} ${RUN} A`) throw new Error("room renamed");
  });
  await check("owner renames the room", async () =>
    count(await u.ownerA.db.from("organizations").update({ name: `${PREFIX} ${RUN} A` }, { count: "exact" }).eq("id", A), 1));
  await check("admin changes the room timezone", async () =>
    count(await u.adminA.db.from("organizations").update({ timezone: "America/Denver" }, { count: "exact" }).eq("id", A), 1));
  await check("timezone outside the US list is rejected", async () => {
    denied(await u.adminA.db.from("organizations").update({ timezone: "Europe/Berlin" }).eq("id", A), ["23514"]);
    denied(await u.adminA.db.from("organizations").update({ timezone: "garbage" }).eq("id", A), ["23514"]);
  });
  await check("owner and admin cannot write organizations.settings (no column grant until a feature uses it)", async () => {
    denied(await u.ownerA.db.from("organizations").update({ settings: { forged: true } }).eq("id", A));
    denied(await u.adminA.db.from("organizations").update({ settings: { forged: true } }).eq("id", A));
    if (JSON.stringify(must(await s.from("organizations").select("settings").eq("id", A).single(), "read settings").settings) !== "{}") throw new Error("settings changed");
  });
  await check("owner cannot change enabled_modules", async () =>
    denied(await u.ownerA.db.from("organizations").update({ enabled_modules: ["loads", "payroll"] }).eq("id", A)));
  await check("owner cannot archive the room", async () =>
    denied(await u.ownerA.db.from("organizations").update({ archived_at: new Date().toISOString() }).eq("id", A)));
  await check("owner cannot create a room", async () => denied(await u.ownerA.db.from("organizations").insert({ name: `${PREFIX} ${RUN} C` })));
  await check("owner cannot delete the room", async () => {
    denied(await u.ownerA.db.from("organizations").delete().eq("id", A));
    rows(await s.from("organizations").select("id").eq("id", A), 1);
  });
  await check("platform admin reads a room they are not in", async () =>
    rows(await u.platform.db.from("organizations").select("id").in("id", [A, B]), 2));
  await check("platform admin renames a room they are not in", async () =>
    count(await u.platform.db.from("organizations").update({ name: `${PREFIX} ${RUN} A` }, { count: "exact" }).eq("id", A), 1));
  await check("platform admin changes enabled_modules", async () => {
    const before = must(await s.from("organizations").select("enabled_modules").eq("id", A).single(), "read modules").enabled_modules;
    count(await u.platform.db.from("organizations").update({ enabled_modules: ["loads"] }, { count: "exact" }).eq("id", A), 1);
    ok(await s.from("organizations").update({ enabled_modules: before }).eq("id", A));
  });
  await check("unknown module key is rejected", async () =>
    denied(await s.from("organizations").update({ enabled_modules: ["loads", "spaceships"] }).eq("id", A), ["23514"]));
  await check("anon reads nothing", async () => none(await a.from("organizations").select("id")));

  check = checker("profiles");
  await check("new user gets a profile with the given name", async () => {
    const p = must(await s.from("profiles").select("full_name, theme").eq("id", u.ownerA.id).single(), "read profile");
    if (p.full_name !== "QA Owner A" || p.theme !== "system") throw new Error(JSON.stringify(p));
  });
  await check("member reads a roommate's profile", async () => rows(await u.memberA.db.from("profiles").select("id").eq("id", u.ownerA.id), 1));
  await check("owner B reads 0 profiles of room A", async () =>
    rows(await u.ownerB.db.from("profiles").select("id").in("id", [u.ownerA.id, u.memberA.id]), 0));
  await check("owner B cannot find the platform admin's profile", async () =>
    rows(await u.ownerB.db.from("profiles").select("id").eq("id", u.platform.id), 0));
  await check("member updates own theme", async () =>
    count(await u.memberA.db.from("profiles").update({ theme: "dark" }, { count: "exact" }).eq("id", u.memberA.id), 1));
  await check("member cannot store an unknown theme", async () =>
    denied(await u.memberA.db.from("profiles").update({ theme: "neon" }).eq("id", u.memberA.id), ["23514"]));
  await check("member cannot edit a roommate's profile", async () => {
    count(await u.memberA.db.from("profiles").update({ full_name: "Forged" }, { count: "exact" }).eq("id", u.ownerA.id), 0);
    const p = must(await s.from("profiles").select("full_name").eq("id", u.ownerA.id).single(), "read profile");
    if (p.full_name !== "QA Owner A") throw new Error(`profile changed: ${p.full_name}`);
  });
  await check("member cannot change own profile id", async () =>
    denied(await u.memberA.db.from("profiles").update({ id: u.ownerA.id }).eq("id", u.memberA.id)));
  await check("member cannot insert a profile", async () =>
    denied(await u.memberA.db.from("profiles").insert({ id: u.memberA.id, full_name: "Twice" })));
  await check("member cannot delete own profile", async () => denied(await u.memberA.db.from("profiles").delete().eq("id", u.memberA.id)));
  // 0020: the personal time zone, written like the name and the theme (own row, column grant, check list).
  await check("a new profile follows the room's zone (timezone null)", async () => {
    const p = must(await s.from("profiles").select("timezone").eq("id", u.memberA.id).single(), "read profile");
    if (p.timezone !== null) throw new Error(JSON.stringify(p));
  });
  await check("member sets own timezone and clears it again", async () => {
    count(await u.memberA.db.from("profiles").update({ timezone: "America/Los_Angeles" }, { count: "exact" }).eq("id", u.memberA.id), 1);
    const p = must(await s.from("profiles").select("timezone, full_name, theme").eq("id", u.memberA.id).single(), "read profile");
    // Only the zone changed: the name and the theme (dark, from the check above) are as they were.
    if (p.timezone !== "America/Los_Angeles" || p.full_name !== "QA Member A" || p.theme !== "dark") throw new Error(JSON.stringify(p));
    count(await u.memberA.db.from("profiles").update({ timezone: null }, { count: "exact" }).eq("id", u.memberA.id), 1);
  });
  await check("member cannot store a zone outside the list", async () => {
    for (const tz of ["Europe/Berlin", "America/Detroit", ""]) denied(await u.memberA.db.from("profiles").update({ timezone: tz }).eq("id", u.memberA.id), ["23514"]);
  });
  await check("member cannot set a roommate's timezone", async () => {
    count(await u.memberA.db.from("profiles").update({ timezone: "Pacific/Honolulu" }, { count: "exact" }).eq("id", u.ownerA.id), 0);
    const p = must(await s.from("profiles").select("timezone").eq("id", u.ownerA.id).single(), "read profile");
    if (p.timezone !== null) throw new Error(`roommate's zone changed: ${p.timezone}`);
  });
  await check("owner B cannot set a timezone in room A", async () =>
    count(await u.ownerB.db.from("profiles").update({ timezone: "America/Denver" }, { count: "exact" }).eq("id", u.memberA.id), 0));
  await check("a timezone write cannot carry another protected column", async () => {
    denied(await u.memberA.db.from("profiles").update({ timezone: "America/Denver", created_at: "2000-01-01T00:00:00Z" }).eq("id", u.memberA.id));
    denied(await u.memberA.db.from("profiles").update({ timezone: "America/Denver", id: u.ownerA.id }).eq("id", u.memberA.id));
    const p = must(await s.from("profiles").select("timezone").eq("id", u.memberA.id).single(), "read profile");
    if (p.timezone !== null) throw new Error(`zone written by a refused update: ${p.timezone}`);
  });
  await check("anon cannot set a timezone", async () => {
    const res = await a.from("profiles").update({ timezone: "America/Denver" }).eq("id", u.memberA.id).select("id");
    if (!(res.error && DENIED.includes(res.error.code)) && (res.error || res.data.length !== 0)) throw new Error(`anon update: ${describe(res)}`);
    const p = must(await s.from("profiles").select("timezone").eq("id", u.memberA.id).single(), "read profile");
    if (p.timezone !== null) throw new Error(`anon changed the zone: ${p.timezone}`);
  });
  await check("platform admin reads any member's profile", async () =>
    rows(await u.platform.db.from("profiles").select("id").in("id", [u.ownerA.id, u.ownerB.id]), 2));
  await check("anon reads nothing", async () => none(await a.from("profiles").select("id")));
  // 0030: created_at and updated_at would tell a roommate that an invited person's account is older than
  // their membership. No client reads them from the table; the person and a platform admin use profile_timestamps.
  const stamps = async (id) => must(await s.from("profiles").select("created_at, updated_at").eq("id", id).single(), "read timestamps");
  await check("member cannot read a roommate's created_at or updated_at", async () => {
    denied(await u.memberA.db.from("profiles").select("created_at").eq("id", u.ownerA.id));
    denied(await u.memberA.db.from("profiles").select("updated_at").eq("id", u.ownerA.id));
    denied(await u.memberA.db.from("profiles").select("*").eq("id", u.ownerA.id));
    denied(await u.memberA.db.from("profiles").select("id").order("created_at").eq("id", u.ownerA.id));
  });
  await check("member cannot filter on a roommate's created_at", async () =>
    denied(await u.memberA.db.from("profiles").select("id").lt("created_at", "2100-01-01T00:00:00Z").eq("id", u.ownerA.id)));
  await check("member still reads a roommate's name", async () => {
    const p = must(await u.memberA.db.from("profiles").select("id, full_name").eq("id", u.ownerA.id).single(), "read roommate");
    if (p.full_name !== "QA Owner A") throw new Error(JSON.stringify(p));
  });
  await check("profile_timestamps: no row for a roommate", async () =>
    rows(await u.memberA.db.rpc("profile_timestamps", { p_user: u.ownerA.id }), 0));
  await check("profile_timestamps: no row for another room's owner", async () =>
    rows(await u.ownerB.db.rpc("profile_timestamps", { p_user: u.memberA.id }), 0));
  await check("profile_timestamps: the person reads their own", async () => {
    const res = await u.memberA.db.rpc("profile_timestamps", { p_user: u.memberA.id });
    rows(res, 1);
    const want = await stamps(u.memberA.id);
    if (Date.parse(res.data[0].created_at) !== Date.parse(want.created_at) || Date.parse(res.data[0].updated_at) !== Date.parse(want.updated_at))
      throw new Error(`${JSON.stringify(res.data[0])} vs ${JSON.stringify(want)}`);
  });
  await check("profile_timestamps: a platform admin reads anyone's", async () => {
    const res = await u.platform.db.rpc("profile_timestamps", { p_user: u.ownerA.id });
    rows(res, 1);
    if (Date.parse(res.data[0].created_at) !== Date.parse((await stamps(u.ownerA.id)).created_at)) throw new Error(JSON.stringify(res.data[0]));
  });
  await check("profile_timestamps: anon is refused", async () => denied(await a.rpc("profile_timestamps", { p_user: u.memberA.id })));

  check = checker("platform_admins");
  await check("platform admin reads own row", async () => rows(await u.platform.db.from("platform_admins").select("user_id"), 1));
  await check("ordinary user reads 0 rows", async () => rows(await u.memberA.db.from("platform_admins").select("user_id"), 0));
  await check("ordinary user cannot see another user's row by id", async () =>
    rows(await u.ownerA.db.from("platform_admins").select("user_id").eq("user_id", u.platform.id), 0));
  await check("ordinary user cannot insert themselves", async () =>
    denied(await u.memberA.db.from("platform_admins").insert({ user_id: u.memberA.id })));
  await check("ordinary user cannot update a row", async () =>
    denied(await u.memberA.db.from("platform_admins").update({ user_id: u.memberA.id }).eq("user_id", u.platform.id)));
  await check("platform admin cannot add another platform admin", async () =>
    denied(await u.platform.db.from("platform_admins").insert({ user_id: u.memberA.id })));
  await check("ordinary user cannot delete a row", async () => {
    denied(await u.memberA.db.from("platform_admins").delete().eq("user_id", u.platform.id));
    rows(await s.from("platform_admins").select("user_id").eq("user_id", u.platform.id), 1);
  });
  await check("anon reads nothing", async () => none(await a.from("platform_admins").select("user_id")));

  check = checker("helpers");
  await check("owner B: member_org_ids has B, not A", async () => {
    const res = await u.ownerB.db.rpc("member_org_ids");
    includes(res, B);
    includes(res, A, false);
  });
  await check("owner B: module/edit/admin_org_ids never return A", async () => {
    includes(await u.ownerB.db.rpc("module_org_ids", { p_module: "loads" }), A, false);
    includes(await u.ownerB.db.rpc("edit_org_ids", { p_module: "loads" }), A, false);
    includes(await u.ownerB.db.rpc("admin_org_ids"), A, false);
  });
  await check("owner B does not share a room with owner A", async () =>
    equals(await u.ownerB.db.rpc("shares_org_with", { p_user: u.ownerA.id }), false));
  await check("member shares a room with owner A", async () =>
    equals(await u.memberA.db.rpc("shares_org_with", { p_user: u.ownerA.id }), true));
  await check("member without modules: no module, edit or admin rooms", async () => {
    includes(await u.memberA.db.rpc("member_org_ids"), A);
    includes(await u.memberA.db.rpc("module_org_ids", { p_module: "loads" }), A, false);
    includes(await u.memberA.db.rpc("edit_org_ids", { p_module: "loads" }), A, false);
    includes(await u.memberA.db.rpc("admin_org_ids"), A, false);
  });
  await check("viewer: module room yes, edit room no", async () => {
    includes(await u.viewerA.db.rpc("module_org_ids", { p_module: "loads" }), A);
    includes(await u.viewerA.db.rpc("edit_org_ids", { p_module: "loads" }), A, false);
  });
  await check("admin: every module of the room", async () => {
    includes(await u.adminA.db.rpc("admin_org_ids"), A);
    includes(await u.adminA.db.rpc("edit_org_ids", { p_module: "payroll" }), A);
  });
  await check("disabled module is closed even to the owner; admin stays open", async () => {
    includes(await u.ownerB.db.rpc("module_org_ids", { p_module: "loads" }), B);
    includes(await u.ownerB.db.rpc("module_org_ids", { p_module: "payroll" }), B, false);
    includes(await u.ownerB.db.rpc("edit_org_ids", { p_module: "payroll" }), B, false);
    includes(await u.ownerB.db.rpc("admin_org_ids"), B);
  });
  await check("platform admin: every helper returns both rooms", async () => {
    for (const [fn, args] of [["member_org_ids"], ["module_org_ids", { p_module: "payroll" }], ["edit_org_ids", { p_module: "loads" }], ["admin_org_ids"]]) {
      const res = await u.platform.db.rpc(fn, args);
      includes(res, A);
      includes(res, B);
    }
  });
  await check("is_platform_admin is false for an ordinary user, true for the admin", async () => {
    equals(await u.memberA.db.rpc("is_platform_admin"), false);
    equals(await u.platform.db.rpc("is_platform_admin"), true);
  });
  await check("anon cannot call the helpers", async () => {
    denied(await a.rpc("member_org_ids"));
    denied(await a.rpc("verified_uid"));
    denied(await a.rpc("is_platform_admin"));
  });

  check = checker("schemas");
  for (const [schema, table] of [["auth", "users"], ["auth", "mfa_factors"], ["vault", "secrets"], ["vault", "decrypted_secrets"], ["storage", "objects"]]) {
    await check(`user cannot read ${schema}.${table}`, async () => {
      // PGRST106: the schema is not exposed. Any other error (500, network) is not proof.
      denied(await u.ownerA.db.schema(schema).from(table).select("*").limit(1), ["PGRST106"]);
    });
  }

  // Last: these change memberships and archive room B.
  check = checker("lifecycle");
  await check("deactivated member loses the room", async () => {
    ok(await s.from("organization_members").update({ is_active: false }).eq("user_id", u.viewerA.id));
    includes(await u.viewerA.db.rpc("member_org_ids"), A, false);
    rows(await u.viewerA.db.from("organizations").select("id"), 0);
    rows(await u.viewerA.db.from("organization_members").select("id"), 0);
  });
  await check("archived room disappears for its members and from platform helpers", async () => {
    ok(await s.from("organizations").update({ archived_at: new Date().toISOString() }).eq("id", B));
    includes(await u.ownerB.db.rpc("member_org_ids"), B, false);
    includes(await u.ownerB.db.rpc("admin_org_ids"), B, false);
    rows(await u.ownerB.db.from("organizations").select("id").eq("id", B), 0);
    count(await u.ownerB.db.from("organizations").update({ name: "x" }, { count: "exact" }).eq("id", B), 0);
    if ((await roomName(B)) !== `${PREFIX} ${RUN} B`) throw new Error("archived room renamed");
    includes(await u.platform.db.rpc("member_org_ids"), B, false);
  });
  await check("platform admin still sees the archived room", async () =>
    rows(await u.platform.db.from("organizations").select("id").eq("id", B), 1));
}

// ── run ───────────────────────────────────────────────────────────────────

/**
 * Right after `npm run db:reset` PostgREST may still be loading its schema cache
 * (PGRST002, "Could not query the database for the schema cache"). Wait for it,
 * up to 60 s, instead of failing on the first request.
 */
async function waitForApi() {
  for (let i = 0; i < 120; i++) {
    const { error } = await svc.from("organizations").select("id").limit(1);
    if (!error) return;
    if (error.code !== "PGRST002" && !/schema cache/i.test(error.message)) throw new Error(`API not usable: ${error.message}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("API did not become ready within 60 s");
}

let exitCode = 0;
try {
  await waitForApi();
  await sweep();
  const ctx = await setup();
  for (const c of CASES) {
    if (c.custom) await c.custom({ ...ctx, check: checker(c.table) });
    else {
      await c.prepare?.(ctx);
      await genericCase(c, ctx);
    }
  }
  await platformChecks(ctx);
} catch (e) {
  console.error(`qa:rls stopped: ${e.message}`);
  exitCode = 1;
} finally {
  try {
    await sweep();
  } catch (e) {
    console.error(`qa:rls cleanup failed: ${e.message}`);
    exitCode = 1;
  }
}

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  FAIL ${f}`);
  exitCode = 1;
}
process.exit(exitCode);
