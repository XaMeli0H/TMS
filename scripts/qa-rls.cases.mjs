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
  {
    table: "invite_claims",
    module: null,
    custom: inviteClaimsCase,
  },
  {
    table: "auth.sessions (revocation)",
    module: null,
    custom: revocationCase,
  },
  // ── Phase 1 Task 1: trucks ──
  { table: "trucks", module: "trucks", insertRow: truckRow, patch: { notes: "qa" } },
  { table: "trucks", module: "trucks", custom: trucksUnitNumberCase },
  { table: "trucks", module: "trucks", custom: trucksRoomScopeCase },
  // ── end Phase 1 Task 1 ──
  // ── Phase 1 Task 2: trailers ──
  { table: "trailers", module: "trailers", insertRow: trailerRow, patch: { notes: "qa" } },
  { table: "trailers", module: "trailers", custom: trailersRulesCase },
  { table: "trailers", module: "trailers", custom: trailersRoomScopeCase },
  // ── end Phase 1 Task 2 ──
  // ── Phase 1 Task 3: teams and drivers (teams first: drivers reference them; sweep() walks the cases in reverse) ──
  { table: "teams", module: "drivers", insertRow: teamRow, patch: { name: "QA renamed team" } },
  { table: "drivers", module: "drivers", insertRow: driverRow, patch: { notes: "qa" } },
  { table: "drivers", module: "drivers", custom: driversRulesCase },
  { table: "drivers", module: "drivers", custom: driversReferencesCase },
  { table: "drivers", module: "drivers", custom: driversViewsCase },
  { table: "drivers", module: "drivers", custom: driversRoomScopeCase },
  // ── end Phase 1 Task 3 ──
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
  // ── Phase 1 Task 4: equipment assignments (last: sweep() walks the cases in reverse, so its rows go before drivers and units) ──
  { table: "equipment_assignments", module: "drivers", custom: equipmentAssignmentsCase, sweep: true },
  { table: "equipment_assignments", module: "drivers", custom: equipmentConcurrencyCase, sweep: true },
  { table: "equipment_assignments", module: "drivers", custom: equipmentRoomScopeCase, sweep: true },
  { table: "equipment_assignments", module: "drivers", custom: equipmentPeriodConstraintsCase, sweep: true },
  // ── end Phase 1 Task 4 ──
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
  await memberRightsChecks(ctx);
}

// Team settings (Task 7): direct PostgREST attacks on members and rights that
// the server actions must never be the only defence against. Every temporary
// change is undone in `finally`, so later sections see the original users.
async function memberRightsChecks(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { denied, ok, rows, count } = ctx.expect;
  const T = "organization_members";
  const memberA = await memberRow(ctx, A, u.memberA.id);
  const ownerA = await memberRow(ctx, A, u.ownerA.id);
  const adminA = await memberRow(ctx, A, u.adminA.id);
  const viewerA = await memberRow(ctx, A, u.viewerA.id);
  const ownerB = await memberRow(ctx, B, u.ownerB.id);
  const unchanged = async (row, what) => {
    const now = await memberRow(ctx, row.organization_id, row.user_id);
    for (const k of ["is_owner", "is_active", "title"]) if (now[k] !== row[k]) throw new Error(`${what}: ${k} changed to ${JSON.stringify(now[k])}`);
    if (JSON.stringify(now.module_access) !== JSON.stringify(row.module_access)) throw new Error(`${what}: module_access changed to ${JSON.stringify(now.module_access)}`);
  };

  await check("member without admin cannot update their own row (title, active)", async () => {
    count(await u.memberA.db.from(T).update({ title: "Self-titled" }, { count: "exact" }).eq("id", memberA.id), 0);
    count(await u.memberA.db.from(T).update({ is_active: false }, { count: "exact" }).eq("id", memberA.id), 0);
    await unchanged(memberA, "member row");
  });
  await check("member without admin cannot update anyone else's row", async () => {
    count(await u.memberA.db.from(T).update({ title: "Forged" }, { count: "exact" }).eq("id", ownerA.id), 0);
    count(await u.memberA.db.from(T).update({ is_active: false }, { count: "exact" }).eq("id", adminA.id), 0);
    count(await u.viewerA.db.from(T).update({ module_access: {} }, { count: "exact" }).eq("organization_id", A), 0);
    await unchanged(ownerA, "owner row");
    await unchanged(adminA, "admin row");
  });
  await check("admin of A cannot read or touch a member of room B by id", async () => {
    rows(await u.adminA.db.from(T).select("id").eq("id", ownerB.id), 0);
    count(await u.adminA.db.from(T).update({ title: "Hijacked" }, { count: "exact" }).eq("id", ownerB.id), 0);
    count(await u.adminA.db.from(T).update({ module_access: {} }, { count: "exact" }).eq("id", ownerB.id), 0);
    count(await u.ownerA.db.from(T).update({ is_active: false }, { count: "exact" }).eq("id", ownerB.id), 0);
    await unchanged(ownerB, "room B owner");
  });
  await check("admin (not owner) cannot remove the last owner directly", async () => {
    denied(await u.adminA.db.from(T).update({ is_active: false }).eq("id", ownerA.id), ["23514", "42501"]);
    denied(await u.adminA.db.from(T).update({ is_owner: false }).eq("id", ownerA.id), ["23514", "42501"]);
    await unchanged(ownerA, "owner row");
  });
  await check("admin (not owner) cannot make a roommate owner", async () => {
    denied(await u.adminA.db.from(T).update({ is_owner: true }).eq("id", memberA.id));
    await unchanged(memberA, "member row");
  });

  await check("a viewer of admin (admin: view) cannot edit members or raise their own rights", async () => {
    ok(await svc.from(T).update({ module_access: { ...viewerA.module_access, admin: "view" } }).eq("id", viewerA.id));
    try {
      count(await u.viewerA.db.from(T).update({ title: "Promoted" }, { count: "exact" }).eq("id", memberA.id), 0);
      count(await u.viewerA.db.from(T).update({ module_access: { admin: "edit" } }, { count: "exact" }).eq("id", viewerA.id), 0);
      count(await u.viewerA.db.from(T).update({ is_owner: true }, { count: "exact" }).eq("id", viewerA.id), 0);
      const now = await memberRow(ctx, A, u.viewerA.id);
      if (now.module_access.admin !== "view" || now.is_owner) throw new Error(`rights changed: ${JSON.stringify(now)}`);
      await unchanged(memberA, "member row");
    } finally {
      ok(await svc.from(T).update({ module_access: viewerA.module_access }).eq("id", viewerA.id));
    }
  });

  await check("a deactivated admin can neither edit members nor re-activate themselves", async () => {
    ok(await svc.from(T).update({ is_active: false }).eq("id", adminA.id));
    try {
      count(await u.adminA.db.from(T).update({ title: "Still here" }, { count: "exact" }).eq("id", memberA.id), 0);
      count(await u.adminA.db.from(T).update({ is_active: true }, { count: "exact" }).eq("id", adminA.id), 0);
      rows(await u.adminA.db.from(T).select("id").eq("organization_id", A), 0);
      if ((await memberRow(ctx, A, u.adminA.id)).is_active) throw new Error("admin re-activated");
      await unchanged(memberA, "member row");
    } finally {
      ok(await svc.from(T).update({ is_active: true }).eq("id", adminA.id));
    }
  });

  await check("crafted module_access shapes are rejected, not stored", async () => {
    for (const value of [{ admin: "owner" }, { admin: "EDIT" }, { loads: null }, ["admin"], "edit"]) {
      denied(await u.adminA.db.from(T).update({ module_access: value }).eq("id", memberA.id), ["23514"]);
    }
    await unchanged(memberA, "member row");
  });

  await check("a deactivated member loses every member row and can rejoin only through an admin", async () => {
    ok(await svc.from(T).update({ is_active: false }).eq("id", memberA.id));
    try {
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      count(await u.memberA.db.from(T).update({ is_active: true }, { count: "exact" }).eq("id", memberA.id), 0);
      if ((await memberRow(ctx, A, u.memberA.id)).is_active) throw new Error("member re-activated themselves");
      count(await u.adminA.db.from(T).update({ is_active: true }, { count: "exact" }).eq("id", memberA.id), 1);
    } finally {
      ok(await svc.from(T).update({ is_active: true }).eq("id", memberA.id));
    }
  });

  // The directory function (migration 0001c) is scoped to the room asked for.
  await check("team_auth_directory returns only members of the room asked for", async () => {
    const res = await svc.rpc("team_auth_directory", { p_org: A, p_user_ids: [u.ownerA.id, u.ownerB.id, u.platform.id] });
    ok(res);
    const ids = res.data.map((r) => r.user_id);
    if (ids.length !== 1 || ids[0] !== u.ownerA.id) throw new Error(`got ${JSON.stringify(ids)}`);
    const keys = Object.keys(res.data[0]).sort().join(",");
    if (keys !== "claim_state,email,full_name,in_other_room,is_platform_admin,last_sign_in_at,user_id") throw new Error(`unexpected columns ${keys}`);
    if (res.data[0].claim_state !== "none") throw new Error(`a seeded account has a claim: ${res.data[0].claim_state}`);
  });
  await check("auth_user_by_email: case-insensitive, null for an unknown email", async () => {
    const { data: user } = await svc.auth.admin.getUserById(u.ownerA.id);
    const res = await svc.rpc("auth_user_by_email", { p_email: `  ${user.user.email.toUpperCase()} ` });
    ok(res);
    if (res.data !== u.ownerA.id) throw new Error(JSON.stringify(res.data));
    const nobody = await svc.rpc("auth_user_by_email", { p_email: "nobody-qa-rls@example.test" });
    ok(nobody);
    if (nobody.data !== null) throw new Error(JSON.stringify(nobody.data));
  });
}

// Invite claims (migration 0001c): service key only. Signed-in users (ordinary,
// owner, platform admin) and anon can neither read nor write the table nor run
// the invite functions; each refusal is a permission error (42501). The invite
// flow itself is exercised by scripts/qa-invites.ts.
async function inviteClaimsCase(ctx) {
  const { svc, anon, A, u, check } = ctx;
  const { denied, ok } = ctx.expect;
  const T = "invite_claims";
  const email = `qa-rls-claim-${Date.now()}@example.test`;
  const seeded = await svc.from(T).insert({ email, organization_id: A }).select("id").single();
  ok(seeded);
  try {
    const fns = [
      ["auth_user_by_email", { p_email: email }],
      ["team_auth_directory", { p_org: A, p_user_ids: [u.ownerA.id] }],
      ["invite_account_state", { p_email: email, p_user_id: null }],
      ["invite_issue", { p_user_id: u.ownerA.id, p_org: A, p_by: u.ownerA.id, p_actor: "platform", p_purpose: "invite", p_link_hash: "0".repeat(64) }],
      ["invite_prepare", { p_link_hash: "0".repeat(64), p_min_age_s: 0, p_max_age_s: 1 }],
      ["invite_finish", { p_link_hash: "0".repeat(64), p_min_age_s: 0, p_max_age_s: 1 }],
      ["invite_bind_session", { p_user_id: u.ownerA.id, p_session_id: u.ownerA.id }],
      ["invite_enroll_check", { p_user_id: u.ownerA.id, p_session_id: u.ownerA.id }],
      ["invite_enroll", { p_user_id: u.ownerA.id, p_session_id: u.ownerA.id }],
      ["invite_end_sessions", { p_user_id: u.ownerA.id }],
      ["invite_random_password", { p_user_id: u.ownerA.id }],
      ["invite_strip_routes", { p_user_id: u.ownerA.id }],
      // The platform's cross-room list (0001d): service key only, a platform admin's own client included.
      ["platform_room_list", { p_archived: false, p_q: "", p_sort: "name", p_desc: false, p_limit: 50, p_offset: 0 }],
    ];
    for (const [who, db] of [["member", u.memberA.db], ["owner", u.ownerA.db], ["platform admin", u.platform.db], ["anon", anon]]) {
      await check(`${who} cannot read invite_claims or its fingerprint column`, async () => {
        denied(await db.from(T).select("id"));
        denied(await db.from(T).select("link_hash"));
      });
      await check(`${who} cannot insert into invite_claims`, async () => denied(await db.from(T).insert({ email: `x-${email}`, organization_id: A })));
      await check(`${who} cannot update invite_claims`, async () => denied(await db.from(T).update({ link_hash: "0".repeat(64) }).eq("id", seeded.data.id)));
      await check(`${who} cannot delete from invite_claims`, async () => denied(await db.from(T).delete().eq("id", seeded.data.id)));
      await check(`${who} cannot execute the invite and lookup functions`, async () => {
        for (const [fn, args] of fns) denied(await db.rpc(fn, args));
      });
    }
    await check("the claim is untouched after the refused calls", async () => {
      const r = await svc.from(T).select("link_hash, user_id, organization_id").eq("id", seeded.data.id).single();
      ok(r);
      if (r.data.link_hash !== null || r.data.user_id !== null || r.data.organization_id !== A) throw new Error("claim changed");
    });
    await check("a second claim for the same email is refused (unique)", async () =>
      denied(await svc.from(T).insert({ email, organization_id: A }), ["23505"]));
    await check("a link hash needs a bound user and an issue time, and must be a sha256", async () => {
      denied(await svc.from(T).update({ link_hash: "a".repeat(64) }).eq("id", seeded.data.id), ["23514"]);
      denied(await svc.from(T).update({ link_hash: "not-a-hash" }).eq("id", seeded.data.id), ["23514"]);
    });
    await check("an email that is not normalised is rejected", async () =>
      denied(await svc.from(T).insert({ email: ` Mixed-${email.toUpperCase()}`, organization_id: A }), ["23514"]));
    await check("service key cannot move a claim to another room (prevent_org_change)", async () =>
      denied(await svc.from(T).update({ organization_id: ctx.B }).eq("id", seeded.data.id)));
  } finally {
    await svc.from(T).delete().eq("id", seeded.data.id);
  }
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

// D5: RLS honours revocation at once. An access token stays valid for up to an
// hour, but verified_uid() answers null when the token's session row is gone or
// the user is banned, so every policy refuses it immediately. Throwaway users
// (qa-rls- prefix) so the shared ones keep their sessions.
async function revocationCase(ctx) {
  const { svc, A, check } = ctx;
  const { ok, rows, count } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const o = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const password = `qa-rls-rev-${Date.now()}-pw`;
  const made = [];
  const signedIn = async (tag) => {
    const email = `qa-rls-rev-${tag}-${Date.now()}@example.test`;
    const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw new Error(error.message);
    made.push(data.user.id);
    ok(await svc.from("organization_members").insert({ organization_id: A, user_id: data.user.id, module_access: { admin: "edit" } }));
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, o);
    const s = await db.auth.signInWithPassword({ email, password });
    if (s.error) throw new Error(s.error.message);
    return { id: data.user.id, db };
  };
  const reads = async (db) => (await db.from("organization_members").select("id").eq("organization_id", A)).data?.length ?? 0;
  const writes = async (db) => (await db.from("organizations").update({ name: `qa-rls revoked ${Date.now()}` }, { count: "exact" }).eq("id", A)).count ?? 0;
  const roomName = async () => (await svc.from("organizations").select("name").eq("id", A).single()).data.name;
  try {
    const normal = await signedIn("normal");
    const gone = await signedIn("gone");
    const banned = await signedIn("banned");
    await check("a normal session reads and is still admitted", async () => {
      if ((await reads(normal.db)) < 1) throw new Error("normal session reads nothing");
      rows(await normal.db.rpc("member_org_ids"), 1);
    });
    await check("after its session row is deleted, the still-unexpired access token reads and writes nothing", async () => {
      if ((await reads(gone.db)) < 1) throw new Error("did not read before");
      // Auth's own global sign-out deletes every session row of the user; the access token itself stays unexpired.
      const signedOut = await svc.auth.admin.signOut((await gone.db.auth.getSession()).data.session.access_token, "global");
      if (signedOut.error) throw new Error(signedOut.error.message);
      const before = await roomName();
      if ((await reads(gone.db)) !== 0) throw new Error("revoked token still reads members");
      count({ data: null, error: null, count: await writes(gone.db) }, 0);
      if ((await roomName()) !== before) throw new Error("revoked token renamed the room");
      rows(await gone.db.rpc("member_org_ids"), 0);
    });
    await check("a banned user's live access token reads and writes nothing", async () => {
      ok(await svc.auth.admin.updateUserById(banned.id, { ban_duration: "100h" }));
      const before = await roomName();
      if ((await reads(banned.db)) !== 0) throw new Error("banned token still reads members");
      count({ data: null, error: null, count: await writes(banned.db) }, 0);
      if ((await roomName()) !== before) throw new Error("banned token renamed the room");
      ok(await svc.auth.admin.updateUserById(banned.id, { ban_duration: "none" }));
      if ((await reads(banned.db)) < 1) throw new Error("lifting the ban did not restore access");
    });
    await check("the normal session is unaffected by the others' revocation", async () => {
      if ((await reads(normal.db)) < 1) throw new Error("normal session lost access");
    });
  } finally {
    for (const id of made) await svc.auth.admin.deleteUser(id);
  }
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

// ── Phase 1 Task 2: trailers ────────────────────────────────────────────────

let trailerSeq = 0;
/** A fresh unit number on every call: the matrix inserts several trailers per room. */
function trailerRow(orgId) {
  trailerSeq += 1;
  return { organization_id: orgId, unit_number: `QA-T${trailerSeq}` };
}

// The trucks rules, for trailers: unit numbers normalised and unique per room
// among live trailers, the same number in another room is fine, restoring a
// trailer whose number was reused is refused; the column checks (equipment
// type, length 10..60 ft, the trailer statuses), no delete, no timestamps.
async function trailersRulesCase(ctx) {
  const { A, B, u, check } = ctx;
  const { denied, ok, count } = ctx.expect;
  const T = "trailers";
  const insert = (db, row) => db.from(T).insert(row).select("id").single();

  const first = await insert(u.ownerA.db, { organization_id: A, unit_number: "27734" });
  await check("owner A inserts trailer 27734", async () => ok(first));
  await check("a second live trailer 27734 in room A is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "27734" }), ["23505"]));
  await check("an untrimmed trailer unit number is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: " 27734" }), ["23514"]));
  await check("a lower-case trailer unit number is refused", async () =>
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "r-27734" }), ["23514"]));
  await check("owner B inserts trailer 27734 in room B", async () => ok(await insert(u.ownerB.db, { organization_id: B, unit_number: "27734" })));
  await check("archive A's trailer 27734, insert a new one, restoring the old one is refused", async () => {
    count(await u.ownerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 1);
    ok(await insert(u.ownerA.db, { organization_id: A, unit_number: "27734" }));
    denied(await u.ownerA.db.from(T).update({ archived_at: null }).eq("id", first.data.id), ["23505"]);
  });
  for (const [label, row] of [
    ["a trailer status trucks have but trailers do not (on_hold)", { status: "on_hold" }],
    ["an unknown equipment type", { equipment_type: "tanker" }],
    ["a length of 61 ft", { length_ft: 61 }],
    ["a length of 9 ft", { length_ft: 9 }],
    ["a trailer VIN with an O", { vin: "1JJV532D8KL12345O" }],
    ["an unknown trailer plate state", { plate_state: "XX" }],
  ]) {
    await check(`${label} is refused`, async () =>
      denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-TCHK", ...row }), ["23514"]));
  }
  await check("a 53 ft reefer with plate state IN is accepted, defaults dry_van otherwise", async () => {
    ok(await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-TOK", equipment_type: "reefer", length_ft: 53, plate_state: "IN" }));
    const r = await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-TDEF" });
    ok(r);
    const row = await u.ownerA.db.from(T).select("status, equipment_type, ownership").eq("id", r.data.id).eq("organization_id", A).single();
    ok(row);
    if (row.data.status !== "active" || row.data.equipment_type !== "dry_van" || row.data.ownership !== "owned") throw new Error(JSON.stringify(row.data));
  });
  await check("viewer cannot archive a trailer", async () =>
    count(await u.viewerA.db.from(T).update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 0));
  await check("owner cannot delete a trailer", async () => denied(await u.ownerA.db.from(T).delete().eq("id", first.data.id)));
  await check("owner cannot set a trailer's created_at or updated_at", async () => {
    denied(await insert(u.ownerA.db, { organization_id: A, unit_number: "QA-TTS", created_at: "2000-01-01T00:00:00Z" }));
    denied(await u.ownerA.db.from(T).update({ updated_at: "2000-01-01T00:00:00Z" }).eq("id", first.data.id));
  });
}

// Room binding for trailers, as trucksRoomScopeCase: one member with trailers
// view in A and B, the same unit in each. The page query reproduces the filter
// set runList emits for the "all" tab with a unit search (without the or());
// the detail lookup is trailer-detail.tsx's loadTrailer.
async function trailersRoomScopeCase(ctx) {
  const { svc, A, B, check } = ctx;
  const { ok } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const email = `qa-rls-tworooms-trailers-${crypto.randomUUID()}@example.test`;
  const password = `qa-rls-${crypto.randomUUID()}`;
  const T = "trailers";
  const unit = "QA-TROOM";
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  const user = must(await svc.auth.admin.createUser({ email, password, email_confirm: true }), "create two-room user").user;
  try {
    must(
      await svc.from("organization_members").insert([
        { organization_id: A, user_id: user.id, module_access: { trailers: "view" } },
        { organization_id: B, user_id: user.id, module_access: { trailers: "view" } },
      ]),
      "memberships",
    );
    const [tA, tB] = [
      must(await svc.from(T).insert({ organization_id: A, unit_number: unit }).select("id").single(), "trailer A"),
      must(await svc.from(T).insert({ organization_id: B, unit_number: unit }).select("id").single(), "trailer B"),
    ];
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
    must(await db.auth.signInWithPassword({ email, password }), "sign in two-room user");

    const page = (bound) => {
      let q = db.from(T).select("id", { count: "exact" });
      if (bound) q = q.eq("organization_id", A);
      return q.is("archived_at", null).eq("unit_number", unit).order("unit_number", { ascending: true }).order("id", { ascending: true }).range(0, 49);
    };
    await check("without the room filter a two-room member sees trailers of both rooms (why the layer binds it)", async () => {
      const r = await page(false);
      ok(r);
      if (r.data.length !== 2) throw new Error(`expected 2 rows, got ${r.data.length}`);
    });
    await check("the list layer's room-A query returns only A's trailer, count 1", async () => {
      const r = await page(true);
      ok(r);
      if (r.data.length !== 1 || r.count !== 1 || r.data[0].id !== tA.id) throw new Error(JSON.stringify({ rows: r.data, count: r.count }));
    });
    await check("the detail lookup of B's trailer under room A finds nothing", async () => {
      const r = await db.from(T).select("id").eq("id", tB.id).eq("organization_id", A).maybeSingle();
      ok(r);
      if (r.data !== null) throw new Error(`found ${JSON.stringify(r.data)}`);
    });
  } finally {
    await svc.from(T).delete().eq("unit_number", unit).in("organization_id", [A, B]);
    await svc.from("organization_members").delete().eq("user_id", user.id);
    await svc.auth.admin.deleteUser(user.id);
  }
}
// ── end Phase 1 Task 2 ──

// ── Phase 1 Task 3: teams and drivers ───────────────────────────────────────

let teamSeq = 0;
/** A fresh name on every call: the matrix inserts several teams per room. */
function teamRow(orgId) {
  teamSeq += 1;
  return { organization_id: orgId, name: `QA team ${teamSeq}` };
}

let driverSeq = 0;
/** A fresh driver number on every call: the matrix inserts several drivers per room. */
function driverRow(orgId) {
  driverSeq += 1;
  return { organization_id: orgId, driver_number: `QA-D${driverSeq}`, first_name: "Quinn", last_name: `Tester ${driverSeq}` };
}

/** The membership id of `userId` in `orgId` (service key). */
async function memberIdOf(ctx, orgId, userId) {
  const { data, error } = await ctx.svc.from("organization_members").select("id").eq("organization_id", orgId).eq("user_id", userId).single();
  if (error) throw new Error(`member of ${userId}: ${error.message}`);
  return data.id;
}

// Driver numbers and team names: normalised, unique per room among live rows,
// the same in another room is fine, restoring over a reused one is refused.
// The column checks (status, type, states, phone, email, termination dates),
// the default status, no delete, no timestamps, no user_id from clients.
async function driversRulesCase(ctx) {
  const { A, B, u, check } = ctx;
  const { denied, ok, count } = ctx.expect;
  const insert = (db, T, row) => db.from(T).insert(row).select("id").single();
  const driver = (row) => ({ organization_id: A, first_name: "Ray", last_name: "Okafor", ...row });

  const first = await insert(u.ownerA.db, "drivers", driver({ driver_number: "D-107" }));
  await check("owner A inserts driver D-107", async () => ok(first));
  await check("a second live D-107 in room A is refused", async () => denied(await insert(u.ownerA.db, "drivers", driver({ driver_number: "D-107" })), ["23505"]));
  await check("an untrimmed or lower-case driver number is refused", async () => {
    denied(await insert(u.ownerA.db, "drivers", driver({ driver_number: " D-107" })), ["23514"]);
    denied(await insert(u.ownerA.db, "drivers", driver({ driver_number: "d-108" })), ["23514"]);
  });
  await check("owner B inserts D-107 in room B", async () =>
    ok(await insert(u.ownerB.db, "drivers", { organization_id: B, driver_number: "D-107", first_name: "Ray", last_name: "Okafor" })));
  await check("archive A's D-107, insert a new one, restoring the old one is refused", async () => {
    count(await u.ownerA.db.from("drivers").update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 1);
    ok(await insert(u.ownerA.db, "drivers", driver({ driver_number: "D-107" })));
    denied(await u.ownerA.db.from("drivers").update({ archived_at: null }).eq("id", first.data.id), ["23505"]);
  });
  for (const [label, row] of [
    ["an unknown driver status", { status: "retired" }],
    ["an unknown driver type", { driver_type: "lease" }],
    ["an unknown CDL state", { cdl_state: "XX" }],
    ["a lower-case home state", { home_state: "il" }],
    ["a phone not stored as +1XXXXXXXXXX", { phone: "312-555-0143" }],
    ["an upper-case email", { email: "Ray@Example.test" }],
    ["terminated without a date", { status: "terminated" }],
    ["a termination before the hire date", { hired_on: "2026-05-01", terminated_on: "2026-04-30" }],
  ]) {
    await check(`${label} is refused`, async () => denied(await insert(u.ownerA.db, "drivers", driver({ driver_number: "QA-DCHK", ...row })), ["23514"]));
  }
  await check("a full valid driver is accepted; status defaults to pre_hire, type to company", async () => {
    ok(
      await insert(
        u.ownerA.db,
        "drivers",
        driver({ driver_number: "QA-DOK", phone: "+13125550143", email: "ray@example.test", cdl_state: "IL", home_state: "IN", status: "terminated", hired_on: "2024-01-02", terminated_on: "2026-01-02" }),
      ),
    );
    const r = await insert(u.ownerA.db, "drivers", driver({ driver_number: "QA-DDEF" }));
    ok(r);
    const row = await u.ownerA.db.from("drivers").select("status, driver_type").eq("id", r.data.id).eq("organization_id", A).single();
    ok(row);
    if (row.data.status !== "pre_hire" || row.data.driver_type !== "company") throw new Error(JSON.stringify(row.data));
  });
  await check("viewer cannot archive a driver", async () =>
    count(await u.viewerA.db.from("drivers").update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", first.data.id), 0));
  await check("owner cannot delete a driver or a team", async () => {
    denied(await u.ownerA.db.from("drivers").delete().eq("id", first.data.id));
    denied(await u.ownerA.db.from("teams").delete().eq("organization_id", A));
  });
  await check("owner cannot set a driver's timestamps or user_id", async () => {
    denied(await insert(u.ownerA.db, "drivers", driver({ driver_number: "QA-DTS", created_at: "2000-01-01T00:00:00Z" })));
    denied(await u.ownerA.db.from("drivers").update({ updated_at: "2000-01-01T00:00:00Z" }).eq("id", first.data.id));
    denied(await insert(u.ownerA.db, "drivers", driver({ driver_number: "QA-DUID", user_id: u.ownerA.id })));
    denied(await u.ownerA.db.from("drivers").update({ user_id: u.ownerA.id }).eq("id", first.data.id));
  });

  const north = await insert(u.ownerA.db, "teams", { organization_id: A, name: "North" });
  await check("owner A inserts team North", async () => ok(north));
  await check("a second live team named north (any case) in room A is refused", async () =>
    denied(await insert(u.ownerA.db, "teams", { organization_id: A, name: "north" }), ["23505"]));
  await check("an untrimmed team name is refused", async () => denied(await insert(u.ownerA.db, "teams", { organization_id: A, name: " North" }), ["23514"]));
  await check("owner B inserts team North in room B", async () => ok(await insert(u.ownerB.db, "teams", { organization_id: B, name: "North" })));
  await check("archive North, create another North, restoring the old one is refused", async () => {
    count(await u.ownerA.db.from("teams").update({ archived_at: new Date().toISOString() }, { count: "exact" }).eq("id", north.data.id), 1);
    ok(await insert(u.ownerA.db, "teams", { organization_id: A, name: "NORTH" }));
    denied(await u.ownerA.db.from("teams").update({ archived_at: null }).eq("id", north.data.id), ["23505"]);
  });
  await check("viewer cannot insert or rename a team", async () => {
    denied(await insert(u.viewerA.db, "teams", { organization_id: A, name: "Viewer team" }));
    count(await u.viewerA.db.from("teams").update({ name: "x" }, { count: "exact" }).eq("id", north.data.id), 0);
  });
}

// References stay in the room: a driver (or team) of room A cannot point at a
// team or a member of room B, also with the key of a user who is in both
// rooms; references inside the room are accepted.
async function driversReferencesCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { denied, ok } = ctx.expect;
  const insert = (db, T, row) => db.from(T).insert(row).select("id").single();
  const teamB = (await insert(svc, "teams", { organization_id: B, name: "QA ref team B" })).data;
  const teamA = (await insert(svc, "teams", { organization_id: A, name: "QA ref team A" })).data;
  const memberB = await memberIdOf(ctx, B, u.ownerB.id);
  const memberA = await memberIdOf(ctx, A, u.viewerA.id);
  const base = { organization_id: A, first_name: "Ref", last_name: "Driver" };

  await check("a driver in room A cannot reference a team of room B", async () =>
    denied(await insert(u.ownerA.db, "drivers", { ...base, driver_number: "QA-REF1", team_id: teamB.id }), ["23503"]));
  await check("a driver in room A cannot reference a member of room B", async () =>
    denied(await insert(u.ownerA.db, "drivers", { ...base, driver_number: "QA-REF2", fleet_manager_member_id: memberB }), ["23503"]));
  await check("a team in room A cannot have a manager of room B", async () =>
    denied(await insert(u.ownerA.db, "teams", { organization_id: A, name: "QA ref bad", manager_member_id: memberB }), ["23503"]));
  await check("even the service key cannot point a driver of A at B's team", async () =>
    denied(await insert(svc, "drivers", { ...base, driver_number: "QA-REF3", team_id: teamB.id }), ["23503"]));
  const good = await insert(u.ownerA.db, "drivers", { ...base, driver_number: "QA-REF4", team_id: teamA.id, fleet_manager_member_id: memberA });
  await check("a driver in room A may reference A's team and A's member", async () => ok(good));
  await check("moving that driver to B's team by update is refused", async () =>
    denied(await u.ownerA.db.from("drivers").update({ team_id: teamB.id }).eq("id", good.data.id), ["23503"]));
  await check("a team in room A may have A's member as manager", async () =>
    ok(await insert(u.ownerA.db, "teams", { organization_id: A, name: "QA ref good", manager_member_id: memberA })));
}

// The views: security_invoker (the caller's RLS applies), names of the team
// and the fleet manager, the live-driver count of the same room, a
// deactivated manager's name read as null without an error, read-only.
async function driversViewsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, rows, none, ok } = ctx.expect;
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };
  const email = `qa-rls-manager-${crypto.randomUUID()}@example.test`;
  const manager = must(await svc.auth.admin.createUser({ email, password: `qa-rls-${crypto.randomUUID()}`, email_confirm: true, user_metadata: { full_name: "Dana Whitfield" } }), "create manager").user;
  try {
    const managerMember = must(await svc.from("organization_members").insert({ organization_id: A, user_id: manager.id, module_access: {} }).select("id").single(), "manager membership").id;
    const team = must(await svc.from("teams").insert({ organization_id: A, name: "QA view team", manager_member_id: managerMember }).select("id").single(), "team");
    const teamB = must(await svc.from("teams").insert({ organization_id: B, name: "QA view team" }).select("id").single(), "team B");
    const d = (n, row = {}) => ({ organization_id: A, driver_number: `QA-V${n}`, first_name: "View", last_name: `Driver ${n}`, team_id: team.id, ...row });
    const d1 = must(await svc.from("drivers").insert(d(1, { fleet_manager_member_id: managerMember })).select("id").single(), "driver 1");
    must(await svc.from("drivers").insert([d(2), d(3, { archived_at: new Date().toISOString() })]), "drivers 2 and 3");
    must(await svc.from("drivers").insert({ organization_id: B, driver_number: "QA-V1", first_name: "B", last_name: "Driver", team_id: teamB.id }), "driver B");

    await check("viewer reads driver_list with the team and fleet manager names", async () => {
      const r = await u.viewerA.db.from("driver_list").select("id, team_name, fleet_manager_name").eq("organization_id", A).eq("id", d1.id).single();
      ok(r);
      if (r.data.team_name !== "QA view team" || r.data.fleet_manager_name !== "Dana Whitfield") throw new Error(JSON.stringify(r.data));
    });
    await check("team_list counts the room's live drivers only (2 of 3; B's driver not counted) and names the manager", async () => {
      const r = await u.viewerA.db.from("team_list").select("driver_count, manager_name").eq("organization_id", A).eq("id", team.id).single();
      ok(r);
      if (r.data.driver_count !== 2 || r.data.manager_name !== "Dana Whitfield") throw new Error(JSON.stringify(r.data));
    });
    await check("member without the module reads 0 rows of both views", async () => {
      rows(await u.memberA.db.from("driver_list").select("id").eq("organization_id", A), 0);
      rows(await u.memberA.db.from("team_list").select("id").eq("organization_id", A), 0);
    });
    await check("owner B reads 0 rows of A through both views", async () => {
      rows(await u.ownerB.db.from("driver_list").select("id").eq("organization_id", A), 0);
      rows(await u.ownerB.db.from("team_list").select("id").eq("organization_id", A), 0);
    });
    await check("anon reads nothing from both views", async () => {
      none(await anon.from("driver_list").select("id"));
      none(await anon.from("team_list").select("id"));
    });
    // No insert or update grant on the views (0004 self-test); Postgres may first answer that a joined view is not updatable (55000).
    await check("the views are read-only for the owner", async () => {
      denied(await u.ownerA.db.from("driver_list").update({ notes: "x" }).eq("id", d1.id), ["42501", "55000"]);
      denied(await u.ownerA.db.from("team_list").insert({ organization_id: A, name: "x" }), ["42501", "55000"]);
    });
    await check("a deactivated manager's name reads as null in both views, without an error", async () => {
      must(await svc.from("organization_members").update({ is_active: false }).eq("id", managerMember), "deactivate");
      const dl = await u.viewerA.db.from("driver_list").select("fleet_manager_name, fleet_manager_member_id").eq("organization_id", A).eq("id", d1.id).single();
      ok(dl);
      if (dl.data.fleet_manager_name !== null || dl.data.fleet_manager_member_id !== managerMember) throw new Error(JSON.stringify(dl.data));
      const tl = await u.viewerA.db.from("team_list").select("manager_name").eq("organization_id", A).eq("id", team.id).single();
      ok(tl);
      if (tl.data.manager_name !== null) throw new Error(JSON.stringify(tl.data));
    });
  } finally {
    await svc.from("drivers").delete().like("driver_number", "QA-V%").in("organization_id", [A, B]);
    await svc.from("teams").delete().eq("name", "QA view team").in("organization_id", [A, B]);
    await svc.from("organization_members").delete().eq("user_id", manager.id);
    await svc.auth.admin.deleteUser(manager.id);
  }
}

// Room binding for drivers and teams, as trucksRoomScopeCase, on the views the
// screens read: one member with drivers view in A and B, the same driver
// number and team name in each. The page query reproduces the filter set
// runList emits for the "all" tab (without the search's or()); the detail
// lookups are driver-detail.tsx's loadDriver and team-detail.tsx's loadTeam.
async function driversRoomScopeCase(ctx) {
  const { svc, A, B, check } = ctx;
  const { ok } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const email = `qa-rls-tworooms-drivers-${crypto.randomUUID()}@example.test`;
  const password = `qa-rls-${crypto.randomUUID()}`;
  const number = "QA-DROOM";
  const teamName = "QA room team";
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  const user = must(await svc.auth.admin.createUser({ email, password, email_confirm: true }), "create two-room user").user;
  try {
    must(
      await svc.from("organization_members").insert([
        { organization_id: A, user_id: user.id, module_access: { drivers: "view" } },
        { organization_id: B, user_id: user.id, module_access: { drivers: "view" } },
      ]),
      "memberships",
    );
    const [tA, tB] = [
      must(await svc.from("teams").insert({ organization_id: A, name: teamName }).select("id").single(), "team A"),
      must(await svc.from("teams").insert({ organization_id: B, name: teamName }).select("id").single(), "team B"),
    ];
    const [dA, dB] = [
      must(await svc.from("drivers").insert({ organization_id: A, driver_number: number, first_name: "Room", last_name: "A", team_id: tA.id }).select("id").single(), "driver A"),
      must(await svc.from("drivers").insert({ organization_id: B, driver_number: number, first_name: "Room", last_name: "B", team_id: tB.id }).select("id").single(), "driver B"),
    ];
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
    must(await db.auth.signInWithPassword({ email, password }), "sign in two-room user");

    for (const [view, column, value, sortColumn, idA, idB] of [
      ["driver_list", "driver_number", number, "last_name", dA.id, dB.id],
      ["team_list", "name", teamName, "name", tA.id, tB.id],
    ]) {
      const page = (bound) => {
        let q = db.from(view).select("id", { count: "exact" });
        if (bound) q = q.eq("organization_id", A);
        return q.is("archived_at", null).eq(column, value).order(sortColumn, { ascending: true }).order("id", { ascending: true }).range(0, 49);
      };
      await check(`${view}: without the room filter a two-room member sees both rooms (why the layer binds it)`, async () => {
        const r = await page(false);
        ok(r);
        if (r.data.length !== 2) throw new Error(`expected 2 rows, got ${r.data.length}`);
      });
      await check(`${view}: the list layer's room-A query returns only A's row, count 1`, async () => {
        const r = await page(true);
        ok(r);
        if (r.data.length !== 1 || r.count !== 1 || r.data[0].id !== idA) throw new Error(JSON.stringify({ rows: r.data, count: r.count }));
      });
      await check(`${view}: the detail lookup of B's row under room A finds nothing`, async () => {
        const r = await db.from(view).select("id").eq("id", idB).eq("organization_id", A).maybeSingle();
        ok(r);
        if (r.data !== null) throw new Error(`found ${JSON.stringify(r.data)}`);
      });
    }
    await check("the team options and the team panel's drivers, bound to room A, hold only A's rows", async () => {
      const teams = await db.from("teams").select("id").eq("organization_id", A).is("archived_at", null).eq("name", teamName);
      ok(teams);
      if (teams.data.length !== 1 || teams.data[0].id !== tA.id) throw new Error(JSON.stringify(teams.data));
      const drivers = await db.from("drivers").select("id").eq("organization_id", A).eq("team_id", tB.id).is("archived_at", null);
      ok(drivers);
      if (drivers.data.length !== 0) throw new Error(JSON.stringify(drivers.data));
    });
  } finally {
    await svc.from("drivers").delete().eq("driver_number", number).in("organization_id", [A, B]);
    await svc.from("teams").delete().eq("name", teamName).in("organization_id", [A, B]);
    await svc.from("organization_members").delete().eq("user_id", user.id);
    await svc.auth.admin.deleteUser(user.id);
  }
}
// ── end Phase 1 Task 3 ──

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

// ── Phase 1 Task 4: equipment assignments ───────────────────────────────────

let eqSeq = 0;
const eqMust = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.code} ${error.message}`);
  return data;
};
/** Fixtures of the equipment cases: fresh unit and driver numbers on every call. */
const eqFixture = {
  truck: async (db, org) => eqMust(await db.from("trucks").insert({ organization_id: org, unit_number: `QA-EQT${++eqSeq}` }).select("id, unit_number").single(), "truck"),
  trailer: async (db, org) => eqMust(await db.from("trailers").insert({ organization_id: org, unit_number: `QA-EQR${++eqSeq}` }).select("id, unit_number").single(), "trailer"),
  driver: async (db, org) =>
    eqMust(
      await db.from("drivers").insert({ organization_id: org, driver_number: `QA-EQD${++eqSeq}`, first_name: "Eq", last_name: `Driver ${eqSeq}`, status: "active" }).select("id").single(),
      "driver",
    ),
};
const STABLE = ["asset_taken", "driver_inactive", "asset_archived", "not_found", "already_closed"];
const assignRpc = (db, org, driverId, type, assetId, takeOver = false) =>
  db.rpc("assign_equipment", { p_organization_id: org, p_driver_id: driverId, p_asset_type: type, p_asset_id: assetId, p_take_over: takeOver });
const releaseRpc = (db, org, assignmentId) => db.rpc("release_equipment", { p_organization_id: org, p_assignment_id: assignmentId });

/** The refusal `code` with exactly `message` (the functions' stable codes travel in the message). */
function refusedWith(expect, res, code, message) {
  expect.denied(res, [code]);
  if (res.error.message !== message) throw new Error(`expected "${message}", got "${res.error.message}"`);
}
/** Success, or one of the stable codes: nothing else may reach a caller. */
function okOrStable(res) {
  if (!res.error) return;
  if (res.error.code !== "P0001" || !STABLE.includes(res.error.message)) throw new Error(`unexpected error ${res.error.code} ${res.error.message}`);
}

// Review Focus 2 and 3 of the brief: the RPCs, the guard, the automatic
// release, the rights (written with drivers:edit only; read with any of
// drivers|trucks|trailers view), the rooms. As owner A unless stated.
async function equipmentAssignmentsCase(ctx) {
  const { svc, anon, A, B, u, check } = ctx;
  const { denied, ok, rows, none } = ctx.expect;
  const T = "equipment_assignments";
  const db = u.ownerA.db;
  const read = async (id) => eqMust(await svc.from(T).select("*").eq("id", id).single(), "read assignment");
  const openOf = async (column, id) => eqMust(await svc.from(T).select("id, driver_id").eq(column, id).is("ended_at", null), "open rows");

  const [t1, t2, t3, t4, t6] = [await eqFixture.truck(db, A), await eqFixture.truck(db, A), await eqFixture.truck(db, A), await eqFixture.truck(db, A), await eqFixture.truck(db, A)];
  const r2 = await eqFixture.trailer(db, A);
  const drivers = [];
  for (let i = 0; i < 7; i++) drivers.push(await eqFixture.driver(db, A));
  const [D1, D2, D3, D4, D5, D6, D7] = drivers;

  // ── assign, idempotence, take-over, release ──
  const first = await assignRpc(db, A, D1.id, "truck", t1.id);
  await check("assign T1 → D1 returns an id", async () => {
    ok(first);
    if (typeof first.data !== "string") throw new Error(JSON.stringify(first.data));
  });
  await check("assign T1 → D1 again returns the same id", async () => {
    const again = await assignRpc(db, A, D1.id, "truck", t1.id);
    ok(again);
    if (again.data !== first.data) throw new Error(`${again.data} ≠ ${first.data}`);
    if ((await openOf("truck_id", t1.id)).length !== 1) throw new Error("more than one open row");
  });
  await check("assign T1 → D2 without take-over fails asset_taken", async () => {
    refusedWith(ctx.expect, await assignRpc(db, A, D2.id, "truck", t1.id), "P0001", "asset_taken");
    const open = await openOf("truck_id", t1.id);
    if (open.length !== 1 || open[0].driver_id !== D1.id) throw new Error(JSON.stringify(open));
  });
  const taken = await assignRpc(db, A, D2.id, "truck", t1.id, true);
  await check("with take-over D1's row has ended_at and D2's is open", async () => {
    ok(taken);
    if ((await read(first.data)).ended_at === null) throw new Error("D1's row still open");
    const open = await openOf("truck_id", t1.id);
    if (open.length !== 1 || open[0].id !== taken.data || open[0].driver_id !== D2.id) throw new Error(JSON.stringify(open));
  });
  await check("release_equipment closes D2's row; assigning T1 → D1 again makes a third row; the closed rows are unchanged", async () => {
    const before = await read(first.data);
    ok(await releaseRpc(db, A, taken.data));
    const releasedRow = await read(taken.data);
    if (releasedRow.ended_at === null) throw new Error("not closed");
    const third = await assignRpc(db, A, D1.id, "truck", t1.id);
    ok(third);
    if (third.data === first.data || third.data === taken.data) throw new Error("not a new row");
    const [a, b] = [await read(first.data), await read(taken.data)];
    if (a.ended_at !== before.ended_at || a.updated_at !== before.updated_at || b.ended_at !== releasedRow.ended_at || b.updated_at !== releasedRow.updated_at)
      throw new Error("a closed row changed");
  });
  await check("releasing a closed row again is not_found", async () => refusedWith(ctx.expect, await releaseRpc(db, A, taken.data), "P0001", "not_found"));

  // ── append-only for clients ──
  await check("direct update setting ended_at = null on a closed row: already_closed, row unchanged", async () => {
    const before = await read(first.data);
    refusedWith(ctx.expect, await db.from(T).update({ ended_at: null }).eq("id", first.data), "P0001", "already_closed");
    if ((await read(first.data)).ended_at !== before.ended_at) throw new Error("row changed");
  });
  await check("direct update moving the end of a closed row: already_closed", async () => {
    const before = await read(first.data);
    refusedWith(ctx.expect, await db.from(T).update({ ended_at: new Date().toISOString() }).eq("id", first.data), "P0001", "already_closed");
    if ((await read(first.data)).ended_at !== before.ended_at) throw new Error("row changed");
  });
  await check("direct update of started_at: no column grant (42501), row unchanged", async () => {
    const before = await read(first.data);
    denied(await db.from(T).update({ started_at: "2020-01-01T00:00:00Z" }).eq("id", first.data));
    if ((await read(first.data)).started_at !== before.started_at) throw new Error("row changed");
  });
  await check("direct delete: no grant (42501), row still there", async () => {
    denied(await db.from(T).delete().eq("id", first.data));
    await read(first.data);
  });
  // Fix round 1: the database, not the client, decides when a row closes. Whatever end a
  // client sends (near or far, past or future) is replaced by the database's clock, so the
  // next period of the unit and of the driver's asset type never overlaps the closed one.
  const historyOverlap = async (filters) => {
    let q = svc.from(T).select("started_at, ended_at").eq("organization_id", A);
    for (const [c, v] of Object.entries(filters)) q = q.eq(c, v);
    const h = eqMust(await q.order("started_at").order("id"), "history");
    for (let k = 0; k + 1 < h.length; k++) {
      if (h[k].ended_at === null || new Date(h[k].ended_at) > new Date(h[k + 1].started_at)) return JSON.stringify(h);
    }
    return null;
  };
  for (const [label, sent] of [
    ["4 minutes in the future", () => new Date(Date.now() + 240_000).toISOString()],
    ["4 minutes in the past", () => new Date(Date.now() - 240_000).toISOString()],
    ["far in the past (2020)", () => "2020-01-01T00:00:00Z"],
    ["an hour in the future", () => new Date(Date.now() + 3_600_000).toISOString()],
  ]) {
    await check(`a direct close sent ${label} stores the database's time; the unit's and the driver's next periods do not overlap`, async () => {
      const [da, dn] = [await eqFixture.driver(db, A), await eqFixture.driver(db, A)];
      const [ta, tn] = [await eqFixture.truck(db, A), await eqFixture.truck(db, A)];
      const row = eqMust(await assignRpc(db, A, da.id, "truck", ta.id), "assign");
      ctx.expect.count(await db.from(T).update({ ended_at: sent() }, { count: "exact" }).eq("id", row).eq("organization_id", A), 1);
      const closed = await read(row);
      const end = new Date(closed.ended_at).getTime();
      if (closed.ended_at === null || Math.abs(end - Date.now()) > 5000 || end < new Date(closed.started_at).getTime())
        throw new Error(`stored ${closed.ended_at} (started ${closed.started_at})`);
      eqMust(await assignRpc(db, A, dn.id, "truck", ta.id), "next driver of the unit");
      eqMust(await assignRpc(db, A, da.id, "truck", tn.id), "next truck of the driver");
      const unit = await historyOverlap({ truck_id: ta.id });
      if (unit) throw new Error(`the unit's history overlaps: ${unit}`);
      const driverType = await historyOverlap({ driver_id: da.id, asset_type: "truck" });
      if (driverType) throw new Error(`the driver's truck history overlaps: ${driverType}`);
    });
  }
  await check("an update of an already archived unit closes nothing (transition-only release)", async () => {
    const d = await eqFixture.driver(db, A);
    const t = await eqFixture.truck(db, A);
    eqMust(await db.from("trucks").update({ archived_at: new Date().toISOString() }).eq("id", t.id).eq("organization_id", A).select("id").single(), "archive");
    // Only the service key can leave an open row on an archived unit (the guard and the RPC refuse it).
    const row = eqMust(await svc.from(T).insert({ organization_id: A, driver_id: d.id, asset_type: "truck", truck_id: t.id }).select("id").single(), "service row").id;
    eqMust(await db.from("trucks").update({ notes: "touched while archived" }).eq("id", t.id).eq("organization_id", A).select("id").single(), "touch");
    if ((await read(row)).ended_at !== null) throw new Error("closed by an update that archived nothing");
    eqMust(await svc.from(T).update({ ended_at: new Date().toISOString() }).eq("id", row).select("id"), "tidy");
  });
  await check("an update of an already terminated driver closes nothing (transition-only release)", async () => {
    const d = await eqFixture.driver(db, A);
    const t = await eqFixture.truck(db, A);
    eqMust(await db.from("drivers").update({ status: "terminated", terminated_on: "2026-11-14" }).eq("id", d.id).eq("organization_id", A).select("id").single(), "terminate");
    const row = eqMust(await svc.from(T).insert({ organization_id: A, driver_id: d.id, asset_type: "truck", truck_id: t.id }).select("id").single(), "service row").id;
    eqMust(await db.from("drivers").update({ notes: "touched while terminated" }).eq("id", d.id).eq("organization_id", A).select("id").single(), "touch");
    if ((await read(row)).ended_at !== null) throw new Error("closed by an update that terminated nobody");
    eqMust(await svc.from(T).update({ ended_at: new Date().toISOString() }).eq("id", row).select("id"), "tidy");
  });
  await check("a direct insert naming started_at fails 42501", async () =>
    denied(await db.from(T).insert({ organization_id: A, driver_id: D6.id, asset_type: "truck", truck_id: t6.id, started_at: "2020-01-01T00:00:00Z" })));
  await check("a direct insert without it stores started_at within 5 s of now and created_by = the caller", async () => {
    const res = await db.from(T).insert({ organization_id: A, driver_id: D6.id, asset_type: "truck", truck_id: t6.id }).select("id").single();
    ok(res);
    const r = await read(res.data.id);
    if (Math.abs(new Date(r.started_at).getTime() - Date.now()) > 5000 || r.created_by !== u.ownerA.id || r.ended_at !== null) throw new Error(JSON.stringify(r));
  });
  await check("a direct insert of a second open row for a held truck fails 23505", async () =>
    denied(await db.from(T).insert({ organization_id: A, driver_id: D7.id, asset_type: "truck", truck_id: t6.id }), ["23505"]));
  await check("a direct insert whose type does not match the id is refused (23514)", async () =>
    denied(await db.from(T).insert({ organization_id: A, driver_id: D7.id, asset_type: "trailer", truck_id: t6.id }), ["23514"]));

  // ── concurrency: two assigns of the same unit ──
  await check("two concurrent assigns of T3 (to D3 and D4, no take-over): exactly one succeeds, one open row", async () => {
    const res = await Promise.all([assignRpc(db, A, D3.id, "truck", t3.id), assignRpc(db, A, D4.id, "truck", t3.id)]);
    res.forEach(okOrStable);
    const okCount = res.filter((r) => !r.error).length;
    if (okCount !== 1) throw new Error(`${okCount} succeeded: ${res.map((r) => r.error?.message ?? "ok").join(", ")}`);
    if (res.find((r) => r.error).error.message !== "asset_taken") throw new Error("the loser did not get asset_taken");
    if ((await openOf("truck_id", t3.id)).length !== 1) throw new Error("not exactly one open row");
  });

  // ── driver exit ──
  await check("D2 holds T2 and trailer R2; terminating D2 closes both; assigning T2 → D2 then fails driver_inactive", async () => {
    ok(await assignRpc(db, A, D2.id, "truck", t2.id));
    ok(await assignRpc(db, A, D2.id, "trailer", r2.id));
    eqMust(await db.from("drivers").update({ status: "terminated", terminated_on: "2026-11-14" }).eq("id", D2.id).eq("organization_id", A).select("id").single(), "terminate D2");
    if ((await openOf("driver_id", D2.id)).length !== 0) throw new Error("D2 still holds equipment");
    refusedWith(ctx.expect, await assignRpc(db, A, D2.id, "truck", t2.id), "P0001", "driver_inactive");
  });
  await check("a direct insert for a terminated driver fails driver_inactive", async () =>
    refusedWith(ctx.expect, await db.from(T).insert({ organization_id: A, driver_id: D2.id, asset_type: "truck", truck_id: t2.id }), "P0001", "driver_inactive"));
  await check("archiving a driver closes the driver's rows", async () => {
    const d = await eqFixture.driver(db, A);
    const t = await eqFixture.truck(db, A);
    ok(await assignRpc(db, A, d.id, "truck", t.id));
    eqMust(await db.from("drivers").update({ archived_at: new Date().toISOString() }).eq("id", d.id).eq("organization_id", A).select("id").single(), "archive driver");
    if ((await openOf("driver_id", d.id)).length !== 0) throw new Error("still open");
  });

  // ── unit archive ──
  await check("D5 holds T4; archiving T4 closes the row; assigning T4 → D5 then fails asset_archived", async () => {
    const res = await assignRpc(db, A, D5.id, "truck", t4.id);
    ok(res);
    eqMust(await db.from("trucks").update({ archived_at: new Date().toISOString() }).eq("id", t4.id).eq("organization_id", A).select("id").single(), "archive T4");
    if ((await read(res.data)).ended_at === null) throw new Error("still open");
    refusedWith(ctx.expect, await assignRpc(db, A, D5.id, "truck", t4.id), "P0001", "asset_archived");
  });
  await check("archiving a held trailer closes its row", async () => {
    const d = await eqFixture.driver(db, A);
    const r = await eqFixture.trailer(db, A);
    const res = await assignRpc(db, A, d.id, "trailer", r.id);
    ok(res);
    eqMust(await db.from("trailers").update({ archived_at: new Date().toISOString() }).eq("id", r.id).eq("organization_id", A).select("id").single(), "archive trailer");
    if ((await read(res.data)).ended_at === null) throw new Error("still open");
  });
  await check("an unknown asset type is invalid_input (22023); an unknown driver or unit is not_found", async () => {
    refusedWith(ctx.expect, await assignRpc(db, A, D5.id, "tractor", t1.id), "22023", "invalid_input");
    refusedWith(ctx.expect, await assignRpc(db, A, crypto.randomUUID(), "truck", t1.id), "P0001", "not_found");
    refusedWith(ctx.expect, await assignRpc(db, A, D5.id, "truck", crypto.randomUUID()), "P0001", "not_found");
    refusedWith(ctx.expect, await assignRpc(db, A, D5.id, "trailer", t1.id), "P0001", "not_found");
  });

  // ── rights ──
  await check("viewer A reads rows; assign and release fail forbidden (42501)", async () => {
    rows(await u.viewerA.db.from(T).select("id").eq("organization_id", A).eq("id", first.data), 1);
    refusedWith(ctx.expect, await assignRpc(u.viewerA.db, A, D5.id, "truck", t1.id, true), "42501", "forbidden");
    const open = (await openOf("truck_id", t1.id))[0];
    refusedWith(ctx.expect, await releaseRpc(u.viewerA.db, A, open.id), "42501", "forbidden");
    if ((await read(open.id)).ended_at !== null) throw new Error("closed by the viewer");
  });
  await check("viewer A cannot close a row directly (0 rows)", async () => {
    const open = (await openOf("truck_id", t1.id))[0];
    const res = await u.viewerA.db.from(T).update({ ended_at: new Date().toISOString() }, { count: "exact" }).eq("id", open.id);
    ctx.expect.count(res, 0);
  });
  const setMember = async (access) => eqMust(await svc.from("organization_members").update({ module_access: access }).eq("organization_id", A).eq("user_id", u.memberA.id).select("id"), "member access");
  try {
    await check("member A with { trucks: view } reads truck rows (not trailer rows) and cannot assign", async () => {
      await setMember({ trucks: "view" });
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A).eq("id", first.data), 1);
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A).eq("asset_type", "trailer"), 0);
      refusedWith(ctx.expect, await assignRpc(u.memberA.db, A, D5.id, "truck", t1.id, true), "42501", "forbidden");
    });
    await check("member A with { trucks: view } gets the driver's name and the unit through the labels", async () => {
      const res = await u.memberA.db.rpc("equipment_assignment_labels", { p_organization_id: A, p_assignment_ids: [first.data] });
      ok(res);
      if (res.data.length !== 1 || !res.data[0].driver_name?.startsWith("Eq Driver") || res.data[0].unit_number !== t1.unit_number) throw new Error(JSON.stringify(res.data));
    });
    await check("member A with { drivers: edit } only: the unit is invisible, assign is not_found", async () => {
      await setMember({ drivers: "edit" });
      refusedWith(ctx.expect, await assignRpc(u.memberA.db, A, D5.id, "truck", t1.id, true), "P0001", "not_found");
    });
    await check("member A with { drivers: view }: driver_list keeps the row with empty truck cells; labels give no unit", async () => {
      await setMember({ drivers: "view" });
      const r = await u.memberA.db.from("driver_list").select("id, truck_id, truck_unit, truck_since").eq("organization_id", A).eq("id", D1.id).single();
      ok(r);
      if (r.data.truck_id !== null || r.data.truck_unit !== null || r.data.truck_since !== null) throw new Error(JSON.stringify(r.data));
      const owner = await db.from("driver_list").select("truck_id, truck_unit, truck_since").eq("organization_id", A).eq("id", D1.id).single();
      ok(owner);
      if (owner.data.truck_id !== t1.id || owner.data.truck_unit !== t1.unit_number || owner.data.truck_since === null) throw new Error(JSON.stringify(owner.data));
      const res = await u.memberA.db.rpc("equipment_assignment_labels", { p_organization_id: A, p_assignment_ids: [first.data] });
      ok(res);
      if (res.data.length !== 1 || res.data[0].unit_number !== null || !res.data[0].driver_name) throw new Error(JSON.stringify(res.data));
    });
    await check("member A with { drivers: edit, trucks: view } assigns successfully", async () => {
      await setMember({ drivers: "edit", trucks: "view" });
      const t = await eqFixture.truck(db, A);
      const res = await assignRpc(u.memberA.db, A, D7.id, "truck", t.id);
      ok(res);
      if ((await read(res.data)).created_by !== u.memberA.id) throw new Error("created_by is not the member");
    });
    await check("member A without modules reads nothing and gets no labels", async () => {
      await setMember({});
      rows(await u.memberA.db.from(T).select("id").eq("organization_id", A), 0);
      const res = await u.memberA.db.rpc("equipment_assignment_labels", { p_organization_id: A, p_assignment_ids: [first.data] });
      ok(res);
      if (res.data.length !== 0) throw new Error(JSON.stringify(res.data));
    });
  } finally {
    await setMember({});
  }

  // ── rooms ──
  const tB = await eqFixture.truck(u.ownerB.db, B);
  const dB = await eqFixture.driver(u.ownerB.db, B);
  await check("owner B cannot assign A's truck (forbidden in room A, not_found from room B)", async () => {
    refusedWith(ctx.expect, await assignRpc(u.ownerB.db, A, D5.id, "truck", t1.id, true), "42501", "forbidden");
    refusedWith(ctx.expect, await assignRpc(u.ownerB.db, B, dB.id, "truck", t1.id, true), "P0001", "not_found");
    refusedWith(ctx.expect, await assignRpc(u.ownerB.db, B, D5.id, "truck", tB.id), "P0001", "not_found");
  });
  await check("A cannot assign B's truck to A's driver", async () => {
    refusedWith(ctx.expect, await assignRpc(db, A, D5.id, "truck", tB.id), "P0001", "not_found");
    refusedWith(ctx.expect, await assignRpc(db, B, dB.id, "truck", tB.id), "42501", "forbidden");
  });
  await check("even the service key cannot store a row pointing at another room's truck (23503)", async () =>
    denied(await svc.from(T).insert({ organization_id: A, driver_id: D5.id, asset_type: "truck", truck_id: tB.id }), ["23503"]));
  await check("owner B reads 0 rows of A; anon reads nothing and cannot call the functions", async () => {
    rows(await u.ownerB.db.from(T).select("id").eq("organization_id", A), 0);
    none(await anon.from(T).select("id"));
    denied(await anon.rpc("assign_equipment", { p_organization_id: A, p_driver_id: D5.id, p_asset_type: "truck", p_asset_id: t1.id }));
    denied(await anon.rpc("release_equipment", { p_organization_id: A, p_assignment_id: first.data }));
    denied(await anon.rpc("equipment_assignment_labels", { p_organization_id: A, p_assignment_ids: [first.data] }));
  });
  await check("owner B gets no labels of A's rows", async () => {
    const res = await u.ownerB.db.rpc("equipment_assignment_labels", { p_organization_id: A, p_assignment_ids: [first.data] });
    ok(res);
    if (res.data.length !== 0) throw new Error(JSON.stringify(res.data));
  });
}

// Ruling 8: races. Each runs a few rounds on fresh fixtures (both orders get a
// chance); after each, the three open-row rules hold and every error is a
// stable code. Outcomes are tallied in the check's label output on failure.
async function equipmentConcurrencyCase(ctx) {
  const { svc, A, u, check } = ctx;
  const db = u.ownerA.db;
  const T = "equipment_assignments";
  const ROUNDS = 4;
  const openOf = async (column, id) => eqMust(await svc.from(T).select("id, driver_id, truck_id, trailer_id").eq(column, id).is("ended_at", null), "open rows");
  /** The three open-row rules over the room's open rows. */
  const rulesHold = async () => {
    const open = eqMust(await svc.from(T).select("driver_id, asset_type, truck_id, trailer_id").eq("organization_id", A).is("ended_at", null), "open rows");
    const seen = new Set();
    for (const r of open) {
      for (const key of [`d:${r.driver_id}:${r.asset_type}`, r.truck_id ? `t:${r.truck_id}` : null, r.trailer_id ? `r:${r.trailer_id}` : null]) {
        if (!key) continue;
        if (seen.has(key)) throw new Error(`two open rows for ${key}`);
        seen.add(key);
      }
    }
  };
  const tally = (res) => res.map((r) => r.error?.message ?? "ok").join("+");

  await check("two concurrent assigns of two trucks to one driver: both succeed in turn, one open truck row, the other closed", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const d = await eqFixture.driver(db, A);
      const [ta, tb] = [await eqFixture.truck(db, A), await eqFixture.truck(db, A)];
      const res = await Promise.all([assignRpc(db, A, d.id, "truck", ta.id), assignRpc(db, A, d.id, "truck", tb.id)]);
      res.forEach(okOrStable);
      if (res.some((r) => r.error)) throw new Error(`round ${i}: ${tally(res)}`);
      const open = await openOf("driver_id", d.id);
      if (open.length !== 1) throw new Error(`round ${i}: ${open.length} open rows`);
      await rulesHold();
    }
  });
  await check("an assign racing a release of the driver's row: the row ends closed, the driver holds only the new unit", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const d = await eqFixture.driver(db, A);
      const [ta, tb] = [await eqFixture.truck(db, A), await eqFixture.truck(db, A)];
      const held = eqMust(await assignRpc(db, A, d.id, "truck", ta.id), "assign");
      const res = await Promise.all([releaseRpc(db, A, held), assignRpc(db, A, d.id, "truck", tb.id)]);
      res.forEach(okOrStable);
      if (res[1].error) throw new Error(`round ${i}: the assign failed: ${tally(res)}`);
      const open = await openOf("driver_id", d.id);
      if (open.length !== 1 || open[0].truck_id !== tb.id) throw new Error(`round ${i}: ${JSON.stringify(open)}`);
      await rulesHold();
    }
  });
  await check("a take-over racing a release of the holder's row: one open row for the unit, the new driver's", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [d1, d2] = [await eqFixture.driver(db, A), await eqFixture.driver(db, A)];
      const t = await eqFixture.truck(db, A);
      const held = eqMust(await assignRpc(db, A, d1.id, "truck", t.id), "assign");
      const res = await Promise.all([releaseRpc(db, A, held), assignRpc(db, A, d2.id, "truck", t.id, true)]);
      res.forEach(okOrStable);
      if (res[1].error) throw new Error(`round ${i}: the take-over failed: ${tally(res)}`);
      const open = await openOf("truck_id", t.id);
      if (open.length !== 1 || open[0].driver_id !== d2.id) throw new Error(`round ${i}: ${JSON.stringify(open)}`);
      await rulesHold();
    }
  });
  await check("an assign racing the driver's termination: the driver ends with no open row; the assign succeeds or gets driver_inactive", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const d = await eqFixture.driver(db, A);
      const t = await eqFixture.truck(db, A);
      const [res, term] = await Promise.all([
        assignRpc(db, A, d.id, "truck", t.id),
        db.from("drivers").update({ status: "terminated", terminated_on: "2026-11-14" }).eq("id", d.id).eq("organization_id", A).select("id"),
      ]);
      okOrStable(res);
      if (res.error && res.error.message !== "driver_inactive") throw new Error(`round ${i}: ${res.error.message}`);
      eqMust(term, "terminate");
      if ((await openOf("driver_id", d.id)).length !== 0) throw new Error(`round ${i}: the terminated driver holds a unit`);
      await rulesHold();
    }
  });
  await check("an assign racing the unit's archive: the unit ends with no open row; the assign succeeds or gets asset_archived", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const d = await eqFixture.driver(db, A);
      const t = await eqFixture.truck(db, A);
      const [res, arch] = await Promise.all([
        assignRpc(db, A, d.id, "truck", t.id),
        db.from("trucks").update({ archived_at: new Date().toISOString() }).eq("id", t.id).eq("organization_id", A).select("id"),
      ]);
      okOrStable(res);
      if (res.error && res.error.message !== "asset_archived") throw new Error(`round ${i}: ${res.error.message}`);
      eqMust(arch, "archive");
      if ((await openOf("truck_id", t.id)).length !== 0) throw new Error(`round ${i}: the archived unit is held`);
      await rulesHold();
    }
  });
  await check("a take-over racing another take-over: both succeed in turn, exactly one open row (the later driver's), the first holder's closed", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [d0, d1, d2] = [await eqFixture.driver(db, A), await eqFixture.driver(db, A), await eqFixture.driver(db, A)];
      const t = await eqFixture.trailer(db, A);
      const held = eqMust(await assignRpc(db, A, d0.id, "trailer", t.id), "assign");
      const res = await Promise.all([assignRpc(db, A, d1.id, "trailer", t.id, true), assignRpc(db, A, d2.id, "trailer", t.id, true)]);
      res.forEach(okOrStable);
      if (res.some((r) => r.error)) throw new Error(`round ${i}: ${tally(res)}`);
      const open = await openOf("trailer_id", t.id);
      if (open.length !== 1 || ![d1.id, d2.id].includes(open[0].driver_id)) throw new Error(`round ${i}: ${JSON.stringify(open)}`);
      if (eqMust(await svc.from(T).select("ended_at").eq("id", held).single(), "first holder").ended_at === null) throw new Error("first holder still open");
      // The unit's history does not overlap: each row ends no later than the next one starts.
      const history = eqMust(await svc.from(T).select("started_at, ended_at").eq("trailer_id", t.id).order("started_at").order("id"), "history");
      for (let k = 0; k + 1 < history.length; k++) {
        if (history[k].ended_at === null || new Date(history[k].ended_at) > new Date(history[k + 1].started_at)) throw new Error(`round ${i}: overlap ${JSON.stringify(history)}`);
      }
      await rulesHold();
    }
  });
  await check("a driver exit racing an archive of the driver's unit and a take-over of the driver's trailer: nothing open, no deadlock", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [d, other] = [await eqFixture.driver(db, A), await eqFixture.driver(db, A)];
      const [t, r] = [await eqFixture.truck(db, A), await eqFixture.trailer(db, A)];
      eqMust(await assignRpc(db, A, d.id, "truck", t.id), "assign truck");
      eqMust(await assignRpc(db, A, d.id, "trailer", r.id), "assign trailer");
      const [exit, arch, take] = await Promise.all([
        db.from("drivers").update({ status: "terminated", terminated_on: "2026-11-14" }).eq("id", d.id).eq("organization_id", A).select("id"),
        db.from("trucks").update({ archived_at: new Date().toISOString() }).eq("id", t.id).eq("organization_id", A).select("id"),
        assignRpc(db, A, other.id, "trailer", r.id, true),
      ]);
      eqMust(exit, "terminate");
      eqMust(arch, "archive");
      okOrStable(take);
      if (take.error) throw new Error(`round ${i}: take-over ${take.error.message}`);
      if ((await openOf("driver_id", d.id)).length !== 0 || (await openOf("truck_id", t.id)).length !== 0) throw new Error(`round ${i}: rows left open`);
      await rulesHold();
    }
  });
}

// Ruling 2: the functions act only inside the room they are given, and the
// screens' reads are bound to the active room. One member with drivers:edit
// and trucks:view in A and B.
async function equipmentRoomScopeCase(ctx) {
  const { svc, A, B, u, check } = ctx;
  const { ok } = ctx.expect;
  const { createClient } = await import("@supabase/supabase-js");
  const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const email = `qa-rls-tworooms-equipment-${crypto.randomUUID()}@example.test`;
  const password = `qa-rls-${crypto.randomUUID()}`;
  const T = "equipment_assignments";
  const user = eqMust(await svc.auth.admin.createUser({ email, password, email_confirm: true }), "create two-room user").user;
  try {
    eqMust(
      await svc.from("organization_members").insert([
        { organization_id: A, user_id: user.id, module_access: { drivers: "edit", trucks: "view" } },
        { organization_id: B, user_id: user.id, module_access: { drivers: "edit", trucks: "view" } },
      ]),
      "memberships",
    );
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
    eqMust(await db.auth.signInWithPassword({ email, password }), "sign in two-room user");
    const [dA, tA] = [await eqFixture.driver(u.ownerA.db, A), await eqFixture.truck(u.ownerA.db, A)];
    const [dB, tB] = [await eqFixture.driver(u.ownerB.db, B), await eqFixture.truck(u.ownerB.db, B)];
    const rowA = eqMust(await assignRpc(db, A, dA.id, "truck", tA.id), "assign in A");
    const rowB = eqMust(await assignRpc(db, B, dB.id, "truck", tB.id), "assign in B (the member may, acting in B)");

    await check("acting in room A, the two-room member cannot assign B's truck (to A's or B's driver)", async () => {
      refusedWith(ctx.expect, await assignRpc(db, A, dA.id, "truck", tB.id, true), "P0001", "not_found");
      refusedWith(ctx.expect, await assignRpc(db, A, dB.id, "truck", tB.id, true), "P0001", "not_found");
      refusedWith(ctx.expect, await assignRpc(db, A, dB.id, "truck", tA.id, true), "P0001", "not_found");
    });
    await check("acting in room A, the two-room member cannot release B's assignment; it stays open", async () => {
      refusedWith(ctx.expect, await releaseRpc(db, A, rowB), "P0001", "not_found");
      if (eqMust(await svc.from(T).select("ended_at").eq("id", rowB).single(), "row B").ended_at !== null) throw new Error("closed");
    });
    await check("without the room filter the member sees both rooms' rows (why the reads bind it)", async () => {
      const r = await db.from(T).select("id").in("id", [rowA, rowB]);
      ok(r);
      if (r.data.length !== 2) throw new Error(`expected 2, got ${r.data.length}`);
    });
    // listAssignments({ truckId }) and listAssignableAssets("truck") of src/lib/equipment/queries.ts, bound to room A.
    await check("A's lists show nothing of B: history by B's truck or driver, the open rows, the assignable trucks, the labels", async () => {
      for (const [column, id] of [["truck_id", tB.id], ["driver_id", dB.id]]) {
        const r = await db.from(T).select("id").eq("organization_id", A).eq(column, id).order("started_at", { ascending: false }).order("id", { ascending: false }).limit(20);
        ok(r);
        if (r.data.length !== 0) throw new Error(`${column}: ${JSON.stringify(r.data)}`);
      }
      const open = await db.from(T).select("id").eq("organization_id", A).eq("asset_type", "truck").is("ended_at", null).order("id").range(0, 499);
      ok(open);
      if (open.data.some((x) => x.id === rowB)) throw new Error("B's open row in A's list");
      const units = await db.from("trucks").select("id").eq("organization_id", A).is("archived_at", null).order("unit_number").order("id").range(0, 499);
      ok(units);
      if (units.data.some((x) => x.id === tB.id)) throw new Error("B's truck in A's picker");
      const labels = await db.rpc("equipment_assignment_labels", { p_organization_id: A, p_assignment_ids: [rowA, rowB] });
      ok(labels);
      if (labels.data.length !== 1 || labels.data[0].assignment_id !== rowA) throw new Error(JSON.stringify(labels.data));
    });
    await check("driver_list bound to A shows A's truck on A's driver and nothing of B", async () => {
      const r = await db.from("driver_list").select("id, truck_id").eq("organization_id", A).in("id", [dA.id, dB.id]);
      ok(r);
      if (r.data.length !== 1 || r.data[0].truck_id !== tA.id) throw new Error(JSON.stringify(r.data));
    });
  } finally {
    await svc.from("organization_members").delete().eq("user_id", user.id);
    await svc.auth.admin.deleteUser(user.id);
  }
}
// Fix round 2: periods never overlap, declaratively (exclusion constraints on
// tstzrange(started_at, ended_at)), for every role and in any writer order.
// Written with the service key and explicit dates: the guard does not apply to
// the service role by design, the constraints do.
async function equipmentPeriodConstraintsCase(ctx) {
  const { svc, A, check } = ctx;
  const { ok, denied } = ctx.expect;
  const T = "equipment_assignments";
  const at = (d) => `2025-${d}T12:00:00Z`;
  const row = (driver, type, unit, from, to) => ({
    organization_id: A,
    driver_id: driver.id,
    asset_type: type,
    truck_id: type === "truck" ? unit.id : null,
    trailer_id: type === "trailer" ? unit.id : null,
    started_at: at(from),
    ended_at: to === null ? null : at(to),
  });
  const insert = (r) => svc.from(T).insert(r).select("id").single();
  const overlap = (res, constraint) => {
    denied(res, ["23P01"]);
    if (!res.error.message.includes(`"${constraint}"`)) throw new Error(`expected ${constraint}, got ${res.error.message}`);
  };
  const driver = () => eqFixture.driver(svc, A);

  await check("two closed periods of one truck that overlap: 23P01 on equipment_assignments_truck_period_excl", async () => {
    const t = await eqFixture.truck(svc, A);
    ok(await insert(row(await driver(), "truck", t, "01-01", "01-10")));
    overlap(await insert(row(await driver(), "truck", t, "01-05", "01-15")), "equipment_assignments_truck_period_excl");
  });
  await check("adjacent periods of one truck (one ends when the next starts) are accepted", async () => {
    const t = await eqFixture.truck(svc, A);
    ok(await insert(row(await driver(), "truck", t, "01-01", "01-10")));
    ok(await insert(row(await driver(), "truck", t, "01-10", "01-20")));
  });
  await check("a zero-length period inside another period of the truck is accepted (it is empty)", async () => {
    const t = await eqFixture.truck(svc, A);
    ok(await insert(row(await driver(), "truck", t, "01-01", "01-10")));
    ok(await insert(row(await driver(), "truck", t, "01-05", "01-05")));
  });
  await check("an open row of a truck and a closed row that overlaps it: 23P01", async () => {
    const t = await eqFixture.truck(svc, A);
    ok(await insert(row(await driver(), "truck", t, "02-01", null)));
    overlap(await insert(row(await driver(), "truck", t, "01-25", "02-05")), "equipment_assignments_truck_period_excl");
  });
  await check("two overlapping periods of one trailer: 23P01 on equipment_assignments_trailer_period_excl; an open one overlapping too", async () => {
    const r = await eqFixture.trailer(svc, A);
    ok(await insert(row(await driver(), "trailer", r, "03-01", "03-10")));
    overlap(await insert(row(await driver(), "trailer", r, "03-09", "03-12")), "equipment_assignments_trailer_period_excl");
    overlap(await insert(row(await driver(), "trailer", r, "03-02", null)), "equipment_assignments_trailer_period_excl");
    ok(await insert(row(await driver(), "trailer", r, "03-10", null)));
  });
  await check("one driver's two trucks with overlapping periods: 23P01 on equipment_assignments_driver_type_period_excl", async () => {
    const d = await driver();
    const [t1, t2] = [await eqFixture.truck(svc, A), await eqFixture.truck(svc, A)];
    ok(await insert(row(d, "truck", t1, "04-01", "04-10")));
    overlap(await insert(row(d, "truck", t2, "04-09", "04-20")), "equipment_assignments_driver_type_period_excl");
    ok(await insert(row(d, "truck", t2, "04-10", "04-20")));
  });
  await check("one driver's truck and trailer at the same time, and two trucks with two drivers at the same time, are accepted", async () => {
    const [d1, d2] = [await driver(), await driver()];
    const [t1, t2] = [await eqFixture.truck(svc, A), await eqFixture.truck(svc, A)];
    const r = await eqFixture.trailer(svc, A);
    ok(await insert(row(d1, "truck", t1, "05-01", "05-10")));
    ok(await insert(row(d1, "trailer", r, "05-01", "05-10")));
    ok(await insert(row(d2, "truck", t2, "05-01", "05-10")));
  });
  await check("closing cannot create an overlap either: an end past a later period of the unit is refused", async () => {
    const t = await eqFixture.truck(svc, A);
    const first = eqMust(await insert(row(await driver(), "truck", t, "06-01", null)), "open");
    // A later closed period can only be stored while the first is still open if it does not overlap: so close it by update instead.
    eqMust(await svc.from(T).update({ ended_at: at("06-10") }).eq("id", first.id).select("id"), "close at 06-10");
    ok(await insert(row(await driver(), "truck", t, "06-10", "06-20")));
    overlap(await svc.from(T).update({ ended_at: at("06-15") }).eq("id", first.id), "equipment_assignments_truck_period_excl");
  });
}
// ── end Phase 1 Task 4 ──
