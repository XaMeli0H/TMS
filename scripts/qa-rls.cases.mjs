// Cases for scripts/qa-rls.mjs. One entry per table; later phases append theirs.
//
// Shape: { table, module, insertRow(orgId, ctx), patch, custom?(ctx) }
//   table      public table name
//   module     module key whose rights govern the table (spec 5.3)
//   insertRow  a valid new row for room `orgId`; must not set id or timestamps
//   patch      a harmless update the owner may make and the viewer may not
//   custom     replaces the generic matrix for tables with bespoke rules
//
// Without `custom`, qa-rls.mjs runs the generic matrix: B reads 0 rows of A; B
// cannot insert into A; the member without the module reads 0 rows; the viewer
// reads rows and cannot insert or update; the owner can insert and update;
// nobody can move a row to the other room; anon reads nothing.
//
// ctx: { svc, anon, A, B, u: { ownerA, viewerA, memberA, adminA, ownerB, platform },
//        check(label, fn), expect: { denied, ok, rows, atLeast, count, none } }
// Each user is { id, db } where db is a supabase client signed in as that user.

export const CASES = [
  {
    table: "organization_members",
    module: "admin",
    custom: membersCase,
  },
  {
    table: "audit_log",
    module: "admin",
    custom: auditCase,
  },
  {
    table: "user_table_prefs",
    module: null,
    custom: prefsCase,
  },
  {
    table: "login_attempts",
    module: null,
    custom: loginAttemptsCase,
  },
  // ── Phase 1 Task 1: trucks ──
  { table: "trucks", module: "trucks", insertRow: truckRow, patch: { notes: "qa" } },
  { table: "trucks", module: "trucks", custom: trucksUnitNumberCase },
  { table: "trucks", module: "trucks", custom: trucksRoomScopeCase },
  // ── end Phase 1 Task 1 ──
  // ── Phase 1 Task 5: customers ──
  { table: "customers", module: "customers", insertRow: customerRow, patch: { notes: "qa" } },
  { table: "customers", module: "customers", custom: customersMcNumberCase },
  { table: "customers", module: "customers", custom: customersRoomScopeCase },
  // ── end Phase 1 Task 5 ──
  // ── Phase 1 Task 6: places ──
  { table: "places", module: "places", insertRow: placeRow, patch: { notes: "qa" } },
  { table: "places", module: "places", custom: placesChecksCase },
  { table: "places", module: "places", custom: placesRoomScopeCase },
  // ── end Phase 1 Task 6 ──
];

async function memberRow(ctx, orgId, userId) {
  const { data, error } = await ctx.svc
    .from("organization_members")
    .select("*")
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function membersCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, count, none } = ctx.expect;
  const T = "organization_members";
  const memberA = await memberRow(ctx, A, u.memberA.id);
  const ownerA = await memberRow(ctx, A, u.ownerA.id);
  const adminA = await memberRow(ctx, A, u.adminA.id);

  await check("member reads every member of own room", async () =>
    rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 4));
  await check("owner B reads 0 members of A", async () =>
    rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0));
  await check("owner B cannot insert themselves into A", async () =>
    denied(await u.ownerB.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id })));
  await check("owner B cannot insert themselves into A as owner", async () =>
    denied(await u.ownerB.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id, is_owner: true })));
  await check("member cannot add someone to own room", async () =>
    denied(await u.memberA.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id })));
  await check("member cannot set is_owner on own row", async () => {
    count(await u.memberA.db.from(T).update({ is_owner: true }, { count: "exact" }).eq("id", memberA.id), 0);
    if ((await memberRow(ctx, A, u.memberA.id)).is_owner) throw new Error("is_owner changed");
  });
  await check("member cannot give themselves admin", async () => {
    count(
      await u.memberA.db.from(T).update({ module_access: { admin: "edit" } }, { count: "exact" }).eq("id", memberA.id),
      0,
    );
    const now = await memberRow(ctx, A, u.memberA.id);
    if (now.module_access.admin) throw new Error("module_access changed");
  });
  await check("viewer cannot raise own rights", async () => {
    count(
      await u.viewerA.db
        .from(T)
        .update({ module_access: { loads: "edit" } }, { count: "exact" })
        .eq("user_id", u.viewerA.id),
      0,
    );
    const now = await memberRow(ctx, A, u.viewerA.id);
    if (now.module_access.loads !== "view") throw new Error(`module_access changed: ${JSON.stringify(now.module_access)}`);
  });
  await check("admin edits a member's title", async () =>
    count(await u.adminA.db.from(T).update({ title: "Dispatcher" }, { count: "exact" }).eq("id", memberA.id), 1));
  await check("admin (not owner) cannot make themselves owner", async () =>
    denied(await u.adminA.db.from(T).update({ is_owner: true }).eq("id", adminA.id)));
  await check("admin (not owner) cannot add an owner", async () =>
    denied(await u.adminA.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id, is_owner: true })));
  await check("admin (not owner) cannot deactivate or demote an owner", async () => {
    // A second owner first, so the refusal comes from the owner guard, not the last-owner guard.
    const viewer = await memberRow(ctx, A, u.viewerA.id);
    ok(await svc.from(T).update({ is_owner: true }).eq("id", viewer.id));
    try {
      denied(await u.adminA.db.from(T).update({ is_active: false }).eq("id", ownerA.id));
      denied(await u.adminA.db.from(T).update({ is_owner: false }).eq("id", ownerA.id));
      denied(await u.adminA.db.from(T).update({ title: "Former owner" }).eq("id", ownerA.id));
    } finally {
      ok(await svc.from(T).update({ is_owner: false }).eq("id", viewer.id));
    }
  });
  // Memberships are created only by the server with the service key (no insert grant).
  await check("admin cannot add a member directly", async () => {
    denied(await u.adminA.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id, module_access: { loads: "view" } }));
    if (await memberRow(ctx, A, u.ownerB.id)) throw new Error("membership created");
  });
  await check("owner cannot add a member directly", async () => {
    denied(await u.ownerA.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id }));
    if (await memberRow(ctx, A, u.ownerB.id)) throw new Error("membership created");
  });
  await check("platform admin cannot add a member directly", async () =>
    denied(await u.platform.db.from(T).insert({ organization_id: A, user_id: u.ownerB.id })));
  await check("owner cannot insert a member into room B", async () =>
    denied(await u.ownerA.db.from(T).insert({ organization_id: B, user_id: u.memberA.id })));
  for (const [label, value] of [
    ["an unknown access level", { loads: "owner" }],
    ["an array as access level", { loads: ["edit"] }],
    ["an object as access level", { loads: {} }],
    ["a boolean as access level", { loads: true }],
  ]) {
    await check(`owner cannot store ${label}`, async () =>
      denied(await u.ownerA.db.from(T).update({ module_access: value }).eq("id", memberA.id), ["23514"]));
  }
  await check("owner can store view and edit levels", async () => {
    count(
      await u.ownerA.db.from(T).update({ module_access: { loads: "edit", reports: "view" } }, { count: "exact" }).eq("id", memberA.id),
      1,
    );
    ok(await svc.from(T).update({ module_access: {} }).eq("id", memberA.id));
  });
  await check("owner makes another member owner", async () => {
    count(await u.ownerA.db.from(T).update({ is_owner: true }, { count: "exact" }).eq("id", adminA.id), 1);
    ok(await svc.from(T).update({ is_owner: false }).eq("id", adminA.id));
  });
  await check("last owner cannot demote themselves", async () =>
    denied(await u.ownerA.db.from(T).update({ is_owner: false }).eq("id", ownerA.id), ["23514"]));
  await check("last owner cannot deactivate themselves", async () =>
    denied(await u.ownerA.db.from(T).update({ is_active: false }).eq("id", ownerA.id), ["23514"]));
  await check("service key cannot remove the last owner either", async () => {
    denied(await svc.from(T).update({ is_owner: false }).eq("id", ownerA.id), ["23514"]);
    denied(await svc.from(T).delete().eq("id", ownerA.id), ["23514"]);
  });
  await check("owner cannot delete a member", async () => {
    denied(await u.ownerA.db.from(T).delete().eq("id", memberA.id));
    if (!(await memberRow(ctx, A, u.memberA.id))) throw new Error("row deleted");
  });
  await check("owner cannot repoint a membership to another user", async () =>
    denied(await u.ownerA.db.from(T).update({ user_id: u.ownerB.id }).eq("id", memberA.id)));
  await check("owner cannot move a member to room B", async () =>
    denied(await u.ownerA.db.from(T).update({ organization_id: B }).eq("id", memberA.id)));
  await check("platform admin cannot move a member to room B", async () =>
    denied(await u.platform.db.from(T).update({ organization_id: B }).eq("id", memberA.id)));
  await check("service key cannot move a member to room B (prevent_org_change)", async () =>
    denied(await svc.from(T).update({ organization_id: B }).eq("id", memberA.id)));
  await check("platform admin edits a member of a room they are not in", async () =>
    count(await u.platform.db.from(T).update({ title: "Driver manager" }, { count: "exact" }).eq("id", memberA.id), 1));
  await check("anon reads nothing", async () => none(await anon.from(T).select("id")));
}

async function auditCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, atLeast, none } = ctx.expect;
  const T = "audit_log";
  const row = (orgId, actorId, extra = {}) => ({
    organization_id: orgId,
    entity_type: "qa",
    entity_id: null,
    action: "qa.check",
    actor_id: actorId,
    payload: { by: "qa-rls" },
    ...extra,
  });

  await check("member appends as themselves in own room", async () => ok(await u.memberA.db.from(T).insert(row(A, u.memberA.id))));
  await check("member cannot append as another user", async () => denied(await u.memberA.db.from(T).insert(row(A, u.ownerA.id))));
  await check("member cannot append without actor", async () => denied(await u.memberA.db.from(T).insert(row(A, null))));
  await check("member cannot append into room B", async () => denied(await u.memberA.db.from(T).insert(row(B, u.memberA.id))));
  await check("owner B cannot append into room A", async () => denied(await u.ownerB.db.from(T).insert(row(A, u.ownerB.id))));
  await check("payload must be a JSON object", async () => {
    denied(await u.memberA.db.from(T).insert(row(A, u.memberA.id, { payload: ["x"] })), ["23514"]);
    denied(await u.memberA.db.from(T).insert(row(A, u.memberA.id, { payload: "x" })), ["23514"]);
  });
  await check("member cannot backdate created_at", async () =>
    denied(await u.memberA.db.from(T).insert(row(A, u.memberA.id, { created_at: "2000-01-01T00:00:00Z" }))));
  await check("member without admin reads 0 audit rows", async () =>
    rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0));
  await check("viewer reads 0 audit rows", async () =>
    rows(await u.viewerA.db.from(T).select("id").eq("organization_id", A), 0));
  await check("owner reads the room's audit rows", async () =>
    atLeast(await u.ownerA.db.from(T).select("id").eq("organization_id", A), 1));
  await check("admin reads the room's audit rows", async () =>
    atLeast(await u.adminA.db.from(T).select("id").eq("organization_id", A), 1));
  await check("owner B reads 0 audit rows of A", async () =>
    rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0));

  // A row written by the server, so the checks below do not depend on the ones above.
  const { data: one, error } = await svc.from(T).insert(row(A, u.ownerA.id)).select("id").single();
  if (error) throw new Error(`seed audit row: ${error.message}`);
  await check("owner cannot update an audit row", async () =>
    denied(await u.ownerA.db.from(T).update({ action: "qa.forged" }).eq("id", one.id)));
  await check("owner cannot delete an audit row", async () => {
    denied(await u.ownerA.db.from(T).delete().eq("id", one.id));
    rows(await svc.from(T).select("id").eq("id", one.id), 1);
  });
  await check("service key cannot move an audit row to room B (prevent_org_change)", async () =>
    denied(await svc.from(T).update({ organization_id: B }).eq("id", one.id)));
  await check("platform admin appends as themselves in a room they are not in", async () =>
    ok(await u.platform.db.from(T).insert(row(A, u.platform.id))));
  await check("platform admin cannot append as another user", async () =>
    denied(await u.platform.db.from(T).insert(row(A, u.ownerA.id))));
  await check("platform admin reads audit of a room they are not in", async () =>
    atLeast(await u.platform.db.from(T).select("id").eq("actor_id", u.platform.id).eq("organization_id", A), 1));
  await check("anon cannot append", async () => denied(await anon.from(T).insert(row(A, null))));
  await check("anon reads nothing", async () => none(await anon.from(T).select("id")));
}

async function prefsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, count, none } = ctx.expect;
  const T = "user_table_prefs";
  const pref = (userId, orgId, key = "loads.list") => ({
    user_id: userId,
    organization_id: orgId,
    table_key: key,
    columns: [{ key: "load_number", visible: true }],
  });

  await check("member saves own prefs in own room", async () => ok(await u.memberA.db.from(T).insert(pref(u.memberA.id, A))));
  await check("member reads own prefs", async () => rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 1));
  await check("member updates own prefs", async () =>
    count(await u.memberA.db.from(T).update({ columns: [] }, { count: "exact" }).eq("organization_id", A), 1));
  await check("member cannot save prefs for another user", async () =>
    denied(await u.memberA.db.from(T).insert(pref(u.ownerA.id, A, "other"))));
  await check("member cannot save prefs in room B", async () =>
    denied(await u.memberA.db.from(T).insert(pref(u.memberA.id, B, "other"))));
  await check("owner of the room reads 0 of another user's prefs", async () =>
    rows(await u.ownerA.db.from(T).select("id").eq("user_id", u.memberA.id), 0));
  const memberPrefs = async () => {
    const { data, error } = await svc.from(T).select("columns").eq("user_id", u.memberA.id).eq("organization_id", A);
    if (error) throw new Error(error.message);
    return data;
  };
  await check("owner of the room cannot update another user's prefs", async () => {
    count(await u.ownerA.db.from(T).update({ columns: [{ key: "forged" }] }, { count: "exact" }).eq("user_id", u.memberA.id), 0);
    const now = await memberPrefs();
    if (now.length !== 1 || JSON.stringify(now[0].columns).includes("forged")) throw new Error(`prefs changed: ${JSON.stringify(now)}`);
  });
  await check("owner of the room cannot delete another user's prefs", async () => {
    count(await u.ownerA.db.from(T).delete({ count: "exact" }).eq("user_id", u.memberA.id), 0);
    if ((await memberPrefs()).length !== 1) throw new Error("prefs deleted");
  });
  await check("owner B reads 0 prefs of A", async () => rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0));
  await check("member cannot move own prefs to room B", async () =>
    denied(await u.memberA.db.from(T).update({ organization_id: B }).eq("user_id", u.memberA.id)));
  await check("member cannot hand own prefs to another user", async () =>
    denied(await u.memberA.db.from(T).update({ user_id: u.ownerA.id }).eq("user_id", u.memberA.id)));
  await check("service key cannot move prefs to room B (prevent_org_change)", async () =>
    denied(await svc.from(T).update({ organization_id: B }).eq("user_id", u.memberA.id)));
  await check("platform admin saves own prefs in a room they are not in", async () =>
    ok(await u.platform.db.from(T).insert(pref(u.platform.id, A))));
  await check("anon reads nothing", async () => none(await anon.from(T).select("id")));
  await check("member deletes own prefs", async () =>
    count(await u.memberA.db.from(T).delete({ count: "exact" }).eq("user_id", u.memberA.id), 1));
}

// Sign-in limiter (migration 0001b): service key only. Neither a signed-in user
// (ordinary or platform admin) nor anon may touch the table or call its
// functions. The reserve step is atomic: concurrent bursts get exactly the limit.
async function loginAttemptsCase(ctx) {
  const { svc, anon, u, check } = ctx;
  const { denied, ok } = ctx.expect;
  const T = "login_attempts";
  const run = `qa-rls-${Date.now()}`;
  const hash = (n) => n.toString(16).padStart(64, "0");
  const since = () => new Date(Date.now() - 15 * 60_000).toISOString();
  const reserve = (db, h, ip) => db.rpc("login_attempt_reserve", { p_email_hash: h, p_ip: ip, p_since: since(), p_pair_limit: 8, p_ip_limit: 40 }).single();
  const cleanup = async (ip) => {
    const { error } = await svc.from(T).delete().eq("ip", ip);
    if (error) throw new Error(`clean ${T}: ${error.message}`);
  };

  const ip0 = `${run}-basic`;
  try {
    await check("service key reserves, releases and clears", async () => {
      const r = await reserve(svc, hash(1), ip0);
      ok(r);
      if (!r.data.attempt_id || r.data.refused) throw new Error(JSON.stringify(r.data));
      ok(await svc.rpc("login_attempt_release", { p_attempt_id: r.data.attempt_id }));
      const after = await svc.from(T).select("id").eq("ip", ip0);
      if (after.data.length !== 0) throw new Error(`release left ${after.data.length} rows`);
      ok(await reserve(svc, hash(1), ip0));
      ok(await svc.rpc("login_failures_clear", { p_email_hash: hash(1), p_ip: ip0 }));
      const cleared = await svc.from(T).select("id").eq("ip", ip0);
      if (cleared.data.length !== 0) throw new Error(`clear left ${cleared.data.length} rows`);
    });
    const kept = await reserve(svc, hash(1), ip0);

    for (const [who, db] of [["member", u.memberA.db], ["platform admin", u.platform.db], ["anon", anon]]) {
      await check(`${who} cannot read the table`, async () => denied(await db.from(T).select("id")));
      await check(`${who} cannot insert`, async () => denied(await db.from(T).insert({ email_hash: hash(1), ip: ip0 })));
      await check(`${who} cannot update`, async () => denied(await db.from(T).update({ ip: "x" }).eq("ip", ip0)));
      await check(`${who} cannot delete`, async () => denied(await db.from(T).delete().eq("ip", ip0)));
      await check(`${who} cannot call login_attempt_reserve`, async () => denied(await reserve(db, hash(1), ip0)));
      await check(`${who} cannot call login_attempt_release`, async () =>
        denied(await db.rpc("login_attempt_release", { p_attempt_id: kept.data.attempt_id })));
      await check(`${who} cannot call login_failures_clear`, async () =>
        denied(await db.rpc("login_failures_clear", { p_email_hash: hash(1), p_ip: ip0 })));
    }
    await check("the reservation is still there after the refused calls", async () => {
      const r = await svc.from(T).select("id").eq("ip", ip0);
      if (r.error || r.data.length !== 1) throw new Error(JSON.stringify(r));
    });
  } finally {
    await cleanup(ip0);
  }

  // Real concurrency: all calls in flight at once against the local database.
  const ipPair = `${run}-pair`;
  try {
    await check("30 simultaneous reserves for one pair: exactly 8 granted", async () => {
      const results = await Promise.all(Array.from({ length: 30 }, () => reserve(svc, hash(2), ipPair)));
      for (const r of results) ok(r);
      const granted = results.filter((r) => r.data.attempt_id).length;
      const refused = results.filter((r) => r.data.refused === "pair").length;
      console.log(`      pair burst: ${granted} granted, ${refused} refused (pair)`);
      if (granted !== 8 || refused !== 22) throw new Error(`granted ${granted}, refused ${refused}`);
    });
  } finally {
    await cleanup(ipPair);
  }

  const ipBurst = `${run}-ip`;
  try {
    await check("60 simultaneous reserves from one IP, distinct emails: exactly 40 granted", async () => {
      const results = await Promise.all(Array.from({ length: 60 }, (_, i) => reserve(svc, hash(1000 + i), ipBurst)));
      for (const r of results) ok(r);
      const granted = results.filter((r) => r.data.attempt_id).length;
      const refused = results.filter((r) => r.data.refused === "ip").length;
      console.log(`      IP burst: ${granted} granted, ${refused} refused (ip)`);
      if (granted !== 40 || refused !== 20) throw new Error(`granted ${granted}, refused ${refused}`);
    });
  } finally {
    await cleanup(ipBurst);
  }

  await check("no limiter rows left behind", async () => {
    const r = await svc.from(T).select("id").like("ip", `${run}%`);
    if (r.error || r.data.length !== 0) throw new Error(JSON.stringify(r.data ?? r.error));
  });
}

// ── Phase 1 Task 1: trucks ──────────────────────────────────────────────────

let truckSeq = 0;
/** A fresh unit number on every call: the matrix inserts several trucks per room. */
function truckRow(orgId) {
  truckSeq += 1;
  return { organization_id: orgId, unit_number: `QA-${truckSeq}` };
}

// Review Focus 1: unit numbers are normalised and unique per room among live
// trucks; the same number in another room is fine; restoring a truck whose
// number was reused is refused by the database. Plus the column checks, the
// missing delete right and the state function's grants.
async function trucksUnitNumberCase(ctx) {
  const { anon, A, B, u, check } = ctx;
  const { denied, ok, count, equals } = ctx.expect;
  const T = "trucks";
  const insert = (db, row) => db.from(T).insert(row).select("id").single();

  const first = await insert(u.ownerA.db, { organization_id: A, unit_number: "1041" });
  await check("owner A inserts unit 1041", async () => ok(first));
  await check("a second live 1041 in room A is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "1041" }), ["23505"]));
  await check("an untrimmed unit number is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: " 1041" }), ["23514"]));
  await check("a lower-case unit number is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "t-1041" }), ["23514"]));
  await check("owner B inserts 1041 in room B", async () => ok(await insert(u.ownerB.db, { organization_id: B, unit_number: "1041" })));
  await check("archive A's 1041, insert a new 1041, restoring the old one is refused", async () => {
    count(await u.ownerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 1);
    ok(await insert(u.ownerA.db, { organization_id: A, unit_number: "1041" }));
    denied(await u.ownerA.db.from(T).update({ archived_at: null }).eq("id", first.data.id), ["23505"]);
  });
  for (const [label, row] of [
    ["a VIN with an O", { vin: "1FUJHHDR2NLMK123O" }],
    ["an unknown plate state", { plate_state: "XX" }],
    ["a lower-case plate state", { plate_state: "il" }],
    ["an unknown status", { status: "parked" }],
    ["a negative odometer", { odometer_mi: -1 }],
  ]) {
    await check(`${label} is refused`, async () =>
      denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-CHK", ...row }), ["23514"]));
  }
  await check("a valid plate state is accepted", async () =>
    ok(await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-IL", plate_state: "IL" })));
  await check("viewer cannot archive", async () =>
    count(await u.viewerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 0));
  await check("owner cannot delete a truck", async () => denied(await u.ownerA.db.from(T).delete().eq("id", first.data.id)));
  await check("owner cannot set created_at or updated_at", async () => {
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-TS", created_at: "2000-01-01T00:00:00Z" }));
    denied(await u.ownerA.db.from(T).update({ updated_at: "2000-01-01T00:00:00Z" }).eq("id", first.data.id));
  });
  await check("member calls is_us_state; anon cannot", async () => {
    equals(await u.memberA.db.rpc("is_us_state", { code: "IL" }), true);
    denied(await anon.rpc("is_us_state", { code: "IL" }));
  });
}

// R1 (fix round 1): RLS shows a member every room they may view; the list
// layer binds each query to the active room. One member with trucks view in A
// and B, the same unit in each. The queries below reproduce exactly the filter
// set src/lib/masterdata/run-list.ts emits for a page of the "all" tab with a
// unit-number search (its unit test with a recording builder proves the layer
// emits it), and the detail lookup of truck-detail.tsx's loadTruck.
// Plus R2: the PostgREST answer to a page past the end, which runList handles.
async function trucksRoomScopeCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { ok } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const email = `qa-rls-tworooms-${crypto.randomUUID()}@example.test`;
  const password = `qa-rls-${crypto.randomUUID()}`;
  const T = "trucks";
  const unit = "QA-ROOM";
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  const user = must(await svc.auth.admin.createUser({ email, password, email_confirm: true }), "create two-room user").user;
  try {
    must(
      await svc.from("organization_members").insert([
        { organization_id: A, user_id: user.id, module_access: { trucks: "view" } },
        { organization_id: B, user_id: user.id, module_access: { trucks: "view" } },
      ]),
      "memberships",
    );
    const [tA, tB] = [
      must(await svc.from(T).insert({ organization_id: A, unit_number: unit }).select("id").single(), "truck A"),
      must(await svc.from(T).insert({ organization_id: B, unit_number: unit }).select("id").single(), "truck B"),
    ];
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
    must(await db.auth.signInWithPassword({ email, password }), "sign in two-room user");

    // runList(A, planList(TRUCK_LIST, { tab: "all", q: unit }), { page: 1 }) without the search's or(): room, live rows, unit, order, range.
    const page = (bound) => {
      let q = db.from(T).select("id", { count: "exact" });
      if (bound) q = q.eq("organization_id", A);
      return q.is("archived_at", null).eq("unit_number", unit).order("unit_number", { ascending: true }).order("id", { ascending: true }).range(0, 49);
    };
    await check("without the room filter a two-room member sees both rooms (why the layer binds it)", async () => {
      const r = await page(false);
      ok(r);
      if (r.data.length !== 2) throw new Error(`expected 2 rows, got ${r.data.length}`);
    });
    await check("the list layer's room-A query returns only A's truck, count 1", async () => {
      const r = await page(true);
      ok(r);
      if (r.data.length !== 1 || r.count !== 1 || r.data[0].id !== tA.id) throw new Error(JSON.stringify({ rows: r.data, count: r.count }));
    });
    await check("the detail lookup of B's truck under room A finds nothing", async () => {
      const r = await db.from(T).select("id").eq("id", tB.id).eq("organization_id", A).maybeSingle();
      ok(r);
      if (r.data !== null) throw new Error(`found ${JSON.stringify(r.data)}`);
    });
  } finally {
    await svc.from(T).delete().eq("unit_number", unit).in("organization_id", [A, B]);
    await svc.from("organization_members").delete().eq("user_id", user.id);
    await svc.auth.admin.deleteUser(user.id);
  }

  // R2: what runList meets on a page past the end.
  const total = (await u.ownerA.db.from(T).select("id", { count: "exact", head: true }).eq("organization_id", A)).count;
  await check("PostgREST: a range starting past the total is 416 PGRST103 without a count (runList re-queries the last page)", async () => {
    const r = await u.ownerA.db.from(T).select("id", { count: "exact" }).eq("organization_id", A).order("id").range(total + 50, total + 99);
    if (r.status !== 416 || r.error?.code !== "PGRST103") throw new Error(`got ${r.status} ${r.error?.code}`);
  });
  await check("PostgREST: a range starting at the total is an empty page with the count", async () => {
    const r = await u.ownerA.db.from(T).select("id", { count: "exact" }).eq("organization_id", A).order("id").range(total, total + 49);
    ok(r);
    if (r.data.length !== 0 || r.count !== total) throw new Error(JSON.stringify({ rows: r.data.length, count: r.count }));
  });
}
// ── end Phase 1 Task 1 ──

// ── Phase 1 Task 5: customers ───────────────────────────────────────────────

let customerSeq = 0;
/** A fresh name on every call and no MC number, so repeated inserts never collide. */
function customerRow(orgId) {
  customerSeq += 1;
  return { organization_id: orgId, name: `QA customer ${customerSeq}` };
}

// MC numbers are digits only and unique per room among live customers; the
// same MC number in another room is fine; restoring a customer whose MC number
// was reused is refused by the database. Plus the column checks and the
// missing delete right.
async function customersMcNumberCase(ctx) {
  const { A, B, u, check } = ctx;
  const { denied, ok, count } = ctx.expect;
  const T = "customers";
  const insert = (db, row) => db.from(T).insert(row).select("id, payment_terms_days, status").single();

  const first = await insert(u.ownerA.db, { organization_id: A, name: "QA Northline", mc_number: "0451230" });
  await check("owner A inserts MC 0451230; defaults are Net 30 and active", async () => {
    ok(first);
    if (first.data.payment_terms_days !== 30 || first.data.status !== "active") throw new Error(JSON.stringify(first.data));
  });
  await check("a second live MC 0451230 in room A is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, name: "QA Other", mc_number: "0451230" }), ["23505"]));
  await check("two customers without an MC number are fine", async () => {
    ok(await insert(u.ownerA.db, { organization_id: A, name: "QA No MC 1" }));
    ok(await insert(u.ownerA.db, { organization_id: A, name: "QA No MC 2" }));
  });
  await check("owner B inserts MC 0451230 in room B", async () =>
    ok(await insert(u.ownerB.db, { organization_id: B, name: "QA Northline", mc_number: "0451230" })));
  await check("leading zeros do not make another MC: 451230 next to a live 0451230 in room A is refused; 000777 in A and 777 in B are fine", async () => {
    denied(await insert(u.ownerA.db, { organization_id: A, name: "QA Unpadded", mc_number: "451230" }), ["23505"]);
    ok(await insert(u.ownerA.db, { organization_id: A, name: "QA Padded 777", mc_number: "000777" }));
    ok(await insert(u.ownerB.db, { organization_id: B, name: "QA Unpadded 777", mc_number: "777" }));
  });
  await check("archive A's customer, insert a new one with its MC, restoring the old one is refused", async () => {
    count(await u.ownerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 1);
    ok(await insert(u.ownerA.db, { organization_id: A, name: "QA Northline 2", mc_number: "0451230" }));
    denied(await u.ownerA.db.from(T).update({ archived_at: null }).eq("id", first.data.id), ["23505"]);
  });
  for (const [label, row] of [
    ["an MC number with a prefix", { mc_number: "MC-123456" }],
    ["an MC number of 9 digits", { mc_number: "123456789" }],
    ["a DOT number with letters", { dot_number: "12A" }],
    ["an unknown status", { status: "potential" }],
    ["payment terms of 181 days", { payment_terms_days: 181 }],
    ["negative payment terms", { payment_terms_days: -1 }],
    ["a 4-digit ZIP", { zip: "4312" }],
    ["a lower-case state", { state: "oh" }],
    ["a phone not in +1XXXXXXXXXX form", { phone: "(614) 555-0188" }],
    ["an email without a domain", { billing_email: "ap@" }],
    ["an untrimmed name", { name: " QA " }],
    ["an empty name", { name: "" }],
  ]) {
    await check(`${label} is refused`, async () => denied(await insert(u.ownerA.db, { organization_id: A, name: "QA-CHK", ...row }), ["23514"]));
  }
  await check("a full valid customer is accepted", async () =>
    ok(
      await insert(u.ownerA.db, {
        organization_id: A,
        name: "QA Full",
        status: "prospect",
        dot_number: "2213456",
        phone: "+16145550188",
        email: "dispatch@example.test",
        billing_email: "ap@example.test",
        state: "OH",
        zip: "43125-1234",
        payment_terms_days: 0,
      }),
    ));
  await check("viewer cannot archive", async () =>
    count(await u.viewerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 0));
  await check("owner cannot delete a customer", async () => denied(await u.ownerA.db.from(T).delete().eq("id", first.data.id)));
  await check("owner cannot set created_at or updated_at", async () => {
    denied(await insert(u.ownerA.db, { organization_id: A, name: "QA-TS", created_at: "2000-01-01T00:00:00Z" }));
    denied(await u.ownerA.db.from(T).update({ updated_at: "2000-01-01T00:00:00Z" }).eq("id", first.data.id));
  });
}

// Every read is bound to the active room: one member with customers view in A
// and B, a customer of the same name in each. The queries reproduce the filter
// set run-list.ts emits for a page of the "all" tab (the search's or() replaced
// by an eq on name), and the detail lookup of customer-detail.tsx's loadCustomer.
async function customersRoomScopeCase(ctx) {
  const { svc, A, B, check } = ctx;
  const { ok } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const email = `qa-rls-tworooms-customers-${crypto.randomUUID()}@example.test`;
  const password = `qa-rls-${crypto.randomUUID()}`;
  const T = "customers";
  const name = "QA Room Customer";
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  const user = must(await svc.auth.admin.createUser({ email, password, email_confirm: true }), "create two-room user").user;
  try {
    must(
      await svc.from("organization_members").insert([
        { organization_id: A, user_id: user.id, module_access: { customers: "view" } },
        { organization_id: B, user_id: user.id, module_access: { customers: "view" } },
      ]),
      "memberships",
    );
    const [cA, cB] = [
      must(await svc.from(T).insert({ organization_id: A, name }).select("id").single(), "customer A"),
      must(await svc.from(T).insert({ organization_id: B, name }).select("id").single(), "customer B"),
    ];
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
    must(await db.auth.signInWithPassword({ email, password }), "sign in two-room user");

    const page = (bound) => {
      let q = db.from(T).select("id", { count: "exact" });
      if (bound) q = q.eq("organization_id", A);
      return q.is("archived_at", null).eq("name", name).order("name", { ascending: true }).order("id", { ascending: true }).range(0, 49);
    };
    await check("without the room filter a two-room member sees both rooms", async () => {
      const r = await page(false);
      ok(r);
      if (r.data.length !== 2) throw new Error(`expected 2 rows, got ${r.data.length}`);
    });
    await check("the list layer's room-A query returns only A's customer, count 1", async () => {
      const r = await page(true);
      ok(r);
      if (r.data.length !== 1 || r.count !== 1 || r.data[0].id !== cA.id) throw new Error(JSON.stringify({ rows: r.data, count: r.count }));
    });
    await check("the detail lookup of B's customer under room A finds nothing", async () => {
      const r = await db.from(T).select("id").eq("id", cB.id).eq("organization_id", A).maybeSingle();
      ok(r);
      if (r.data !== null) throw new Error(`found ${JSON.stringify(r.data)}`);
    });
  } finally {
    await svc.from(T).delete().eq("name", name).in("organization_id", [A, B]);
    await svc.from("organization_members").delete().eq("user_id", user.id);
    await svc.auth.admin.deleteUser(user.id);
  }
}
// ── end Phase 1 Task 5 ──

// ── Phase 1 Task 6: places ──────────────────────────────────────────────────

let placeSeq = 0;
/** A fresh name on every call; address and time zone are required, coordinates are not. */
function placeRow(orgId) {
  placeSeq += 1;
  return { organization_id: orgId, name: `QA place ${placeSeq}`, address_line1: "1200 W Fulton St", city: "Chicago", state: "IL", timezone: "America/Chicago" };
}

// Coordinates come in pairs and inside the US bounds; the time zone is one of
// the seven US zones; the defaults; the column checks and the missing delete right.
async function placesChecksCase(ctx) {
  const { A, u, check } = ctx;
  const { denied, ok, count } = ctx.expect;
  const T = "places";
  const base = { organization_id: A, name: "QA Prairie Foods DC", address_line1: "1200 W Fulton St", city: "Chicago", state: "IL", timezone: "America/Chicago" };
  const insert = (row) => u.ownerA.db.from(T).insert(row).select("id, lat, lng, geofence_radius_m, is_banned, overnight_parking, tags").single();

  const first = await insert(base);
  await check("owner A inserts a place without coordinates; defaults are 500 m, not banned, parking unknown, no tags", async () => {
    ok(first);
    const d = first.data;
    if (d.lat !== null || d.lng !== null || d.geofence_radius_m !== 500 || d.is_banned !== false || d.overnight_parking !== "unknown" || d.tags.length !== 0) {
      throw new Error(JSON.stringify(d));
    }
  });
  await check("a place with both coordinates is accepted", async () => ok(await insert({ ...base, lat: 41.8781, lng: -87.6298, tags: ["lumper", "drop yard"] })));
  for (const [label, row] of [
    ["latitude without longitude", { lat: 41.8781 }],
    ["longitude without latitude", { lng: -87.6298 }],
    ["a longitude east of Greenwich (87.63)", { lat: 41.88, lng: 87.63 }],
    ["a latitude south of 18", { lat: 17.9, lng: -87.63 }],
    ["a time zone outside the US list", { timezone: "Europe/Berlin" }],
    ["a lower-case state", { state: "il" }],
    ["a 4-digit ZIP", { zip: "6060" }],
    ["a geofence radius of 49 m", { geofence_radius_m: 49 }],
    ["a geofence radius of 5001 m", { geofence_radius_m: 5001 }],
    ["an unknown overnight parking value", { overnight_parking: "maybe" }],
    ["11 tags", { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }],
    ["a tag of 31 characters", { tags: ["x".repeat(31)] }],
    ["an empty tag", { tags: [""] }],
    ["a tag with a comma", { tags: ["a,b"] }],
    ["an empty address", { address_line1: "" }],
    ["an untrimmed name", { name: " QA " }],
  ]) {
    await check(`${label} is refused`, async () => denied(await insert({ ...base, ...row }), ["23514"]));
  }
  await check("a place without a time zone is refused", async () => {
    const noTz = { ...base };
    delete noTz.timezone;
    denied(await insert(noTz), ["23502"]);
  });
  await check("setting only one coordinate on an existing place is refused", async () =>
    denied(await u.ownerA.db.from(T).update({ lat: 41.8781 }).eq("id", first.data.id), ["23514"]));
  await check("viewer cannot archive", async () =>
    count(await u.viewerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 0));
  await check("owner archives and restores a place", async () => {
    count(await u.ownerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 1);
    count(await u.ownerA.db.from(T).update({ archived_at: null }, { count: "exact" }).eq("id", first.data.id), 1);
  });
  await check("owner cannot delete a place", async () => denied(await u.ownerA.db.from(T).delete().eq("id", first.data.id)));
  await check("owner cannot set created_at or updated_at", async () => {
    denied(await insert({ ...base, name: "QA-TS", created_at: "2000-01-01T00:00:00Z" }));
    denied(await u.ownerA.db.from(T).update({ updated_at: "2000-01-01T00:00:00Z" }).eq("id", first.data.id));
  });
}

// Every read is bound to the active room: one member with places view in A and
// B, a place of the same name in each. The queries reproduce the filter set
// run-list.ts emits for a page of the "missing_coordinates" tab (the search's
// or() replaced by an eq on name), and the lookup of place-detail.tsx's loadPlace.
async function placesRoomScopeCase(ctx) {
  const { svc, A, B, check } = ctx;
  const { ok } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const email = `qa-rls-tworooms-places-${crypto.randomUUID()}@example.test`;
  const password = `qa-rls-${crypto.randomUUID()}`;
  const T = "places";
  const name = "QA Room Place";
  const row = (orgId) => ({ organization_id: orgId, name, address_line1: "500 Industrial Pkwy", city: "Joliet", state: "IL", timezone: "America/Chicago" });
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  const user = must(await svc.auth.admin.createUser({ email, password, email_confirm: true }), "create two-room user").user;
  try {
    must(
      await svc.from("organization_members").insert([
        { organization_id: A, user_id: user.id, module_access: { places: "view" } },
        { organization_id: B, user_id: user.id, module_access: { places: "view" } },
      ]),
      "memberships",
    );
    const [pA, pB] = [must(await svc.from(T).insert(row(A)).select("id").single(), "place A"), must(await svc.from(T).insert(row(B)).select("id").single(), "place B")];
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
    must(await db.auth.signInWithPassword({ email, password }), "sign in two-room user");

    const page = (bound) => {
      let q = db.from(T).select("id", { count: "exact" });
      if (bound) q = q.eq("organization_id", A);
      return q.is("archived_at", null).is("lat", null).eq("name", name).order("name", { ascending: true }).order("id", { ascending: true }).range(0, 49);
    };
    await check("without the room filter a two-room member sees both rooms' places", async () => {
      const r = await page(false);
      ok(r);
      if (r.data.length !== 2) throw new Error(`expected 2 rows, got ${r.data.length}`);
    });
    await check("the list layer's room-A query returns only A's place, count 1", async () => {
      const r = await page(true);
      ok(r);
      if (r.data.length !== 1 || r.count !== 1 || r.data[0].id !== pA.id) throw new Error(JSON.stringify({ rows: r.data, count: r.count }));
    });
    await check("the detail lookup of B's place under room A finds nothing", async () => {
      const r = await db.from(T).select("id").eq("id", pB.id).eq("organization_id", A).maybeSingle();
      ok(r);
      if (r.data !== null) throw new Error(`found ${JSON.stringify(r.data)}`);
    });
  } finally {
    await svc.from(T).delete().eq("name", name).in("organization_id", [A, B]);
    await svc.from("organization_members").delete().eq("user_id", user.id);
    await svc.auth.admin.deleteUser(user.id);
  }
}
// ── end Phase 1 Task 6 ──
