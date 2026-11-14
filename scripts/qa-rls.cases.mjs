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
