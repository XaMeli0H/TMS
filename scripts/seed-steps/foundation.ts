// Seed step 1: the foundation. The platform admin, the two demo rooms, their
// accounts, memberships and rights, exactly as scripts/seed-data/foundation.ts
// lists them. Accounts are created established (confirmed, with the demo
// password, no invite claim), so they sign in at once.
//
// Idempotent. Missing rows are created; a room or membership that differs from
// the data (rights, title, owner flag, deactivated, archived, modules, zone) is
// put back; an account that was locked by an invite or reset (banned,
// unconfirmed, or with an invite claim) gets the demo password back. A password
// changed through the app is not detected and is left alone. Extra rows
// (another member, another room) are left alone. Every demo account has read
// the release notes up to the latest one (profiles.release_seen), so the What's
// new dialog does not cover the demo screens or the end-to-end checks; a person
// invited later sees it on the first sign-in.
import { latestReleaseId } from "@/lib/releases/notes";
import { MODULE_KEYS, type ModuleAccess } from "@/lib/rights/modules";
import { DEMO_ACCOUNTS, DEMO_PASSWORD, DEMO_ROOMS, type RoomKey } from "../seed-data/foundation";
import { findUserByEmail } from "../lib/target";
import { must, type SeedContext } from "./context";

/** What later steps build on. */
export type Foundation = {
  rooms: Record<RoomKey, { id: string; name: string }>;
  /** By email: the account and, for a room member, the membership and its room. */
  users: Record<string, { id: string; memberId?: string; room?: RoomKey }>;
  platformAdminId: string;
};

type OrgRow = { id: string; name: string; timezone: string; enabled_modules: string[]; archived_at: string | null };
type MemberRow = { id: string; is_owner: boolean; is_active: boolean; title: string | null; module_access: ModuleAccess };

/** module_access in catalogue order, for comparing. */
function canonical(a: ModuleAccess): string {
  return JSON.stringify(MODULE_KEYS.filter((k) => a[k]).map((k) => [k, a[k]]));
}
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

async function seedRoom(ctx: SeedContext, room: (typeof DEMO_ROOMS)[number]): Promise<{ id: string; name: string }> {
  const found = must(
    await ctx.svc.from("organizations").select("id, name, timezone, enabled_modules, archived_at").eq("name", room.name).order("created_at").order("id").limit(1),
    `find room ${room.name}`,
  ) as OrgRow[];
  const want = { timezone: room.timezone, enabled_modules: room.enabledModules, archived_at: null };
  if (found.length === 0) {
    const made = must(await ctx.svc.from("organizations").insert({ name: room.name, ...want }).select("id").single(), `create room ${room.name}`) as { id: string };
    ctx.created(`room ${room.name}`);
    return { id: made.id, name: room.name };
  }
  const cur = found[0];
  const changed: string[] = [];
  if (cur.timezone !== want.timezone) changed.push("time zone");
  if (!sameSet(cur.enabled_modules, want.enabled_modules)) changed.push("modules");
  if (cur.archived_at !== null) changed.push("archived");
  if (changed.length > 0) {
    must(await ctx.svc.from("organizations").update(want).eq("id", cur.id).select("id").single(), `restore room ${room.name}`);
    ctx.restored(`room ${room.name} (${changed.join(", ")})`);
  }
  return { id: cur.id, name: cur.name };
}

async function seedAccount(ctx: SeedContext, email: string, fullName: string): Promise<string> {
  const user = await findUserByEmail(ctx.svc, email);
  const latest = latestReleaseId();
  if (!user) {
    const made = await ctx.svc.auth.admin.createUser({ email, password: DEMO_PASSWORD, email_confirm: true, user_metadata: { full_name: fullName } });
    if (made.error || !made.data.user) throw new Error(`create account ${email}: ${made.error?.message ?? "no user"}`);
    // The profile row comes from the auth trigger (handle_new_user).
    must(await ctx.svc.from("profiles").update({ release_seen: latest }).eq("id", made.data.user.id).select("id").single(), `release notes of ${email}`);
    ctx.created(`account ${email}`);
    return made.data.user.id;
  }
  const changed: string[] = [];
  const banned = !!user.banned_until && Date.parse(user.banned_until) > Date.now();
  const claims = must(await ctx.svc.from("invite_claims").select("id").eq("user_id", user.id), `claims of ${email}`) as { id: string }[];
  if (banned || !user.email_confirmed_at || claims.length > 0) {
    if (claims.length > 0) must(await ctx.svc.from("invite_claims").delete().eq("user_id", user.id), `drop the invite claim of ${email}`);
    const fixed = await ctx.svc.auth.admin.updateUserById(user.id, { password: DEMO_PASSWORD, email_confirm: true, ban_duration: "none" });
    if (fixed.error) throw new Error(`unlock ${email}: ${fixed.error.message}`);
    changed.push("sign-in with the demo password");
  }
  const profile = must(await ctx.svc.from("profiles").select("full_name, release_seen").eq("id", user.id).single(), `profile of ${email}`) as {
    full_name: string;
    release_seen: string | null;
  };
  if (profile.full_name !== fullName) {
    must(await ctx.svc.from("profiles").update({ full_name: fullName }).eq("id", user.id).select("id").single(), `name of ${email}`);
    changed.push("name");
  }
  if (profile.release_seen !== latest) {
    must(await ctx.svc.from("profiles").update({ release_seen: latest }).eq("id", user.id).select("id").single(), `release notes of ${email}`);
    changed.push("release notes read");
  }
  if (changed.length > 0) ctx.restored(`account ${email} (${changed.join(", ")})`);
  return user.id;
}

/** Exactly the listed account is a platform admin among the demo accounts (a platform admin sees every room). */
async function seedPlatformAdmin(ctx: SeedContext, userId: string, email: string, wanted: boolean): Promise<void> {
  const row = must(await ctx.svc.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle(), `platform admin ${email}`);
  if (wanted && !row) {
    must(await ctx.svc.from("platform_admins").insert({ user_id: userId }), `make ${email} a platform admin`);
    ctx.created(`platform admin ${email}`);
  } else if (!wanted && row) {
    must(await ctx.svc.from("platform_admins").delete().eq("user_id", userId).select("user_id"), `remove ${email} from platform admins`);
    ctx.restored(`account ${email} (no longer a platform admin)`);
  }
}

async function seedMembership(ctx: SeedContext, input: { roomId: string; roomName: string; userId: string; email: string; isOwner: boolean; title: string | null; moduleAccess: ModuleAccess }): Promise<string> {
  const want = { is_owner: input.isOwner, is_active: true, title: input.title, module_access: input.moduleAccess };
  const cur = must(
    await ctx.svc.from("organization_members").select("id, is_owner, is_active, title, module_access").eq("organization_id", input.roomId).eq("user_id", input.userId).maybeSingle(),
    `membership of ${input.email}`,
  ) as MemberRow | null;
  // Members are inserted with the service key: clients have no insert grant on organization_members.
  if (!cur) {
    const made = must(await ctx.svc.from("organization_members").insert({ organization_id: input.roomId, user_id: input.userId, ...want }).select("id").single(), `add ${input.email} to ${input.roomName}`) as { id: string };
    ctx.created(`membership of ${input.email} in ${input.roomName}`);
    return made.id;
  }
  const changed: string[] = [];
  if (cur.is_owner !== want.is_owner) changed.push("owner");
  if (!cur.is_active) changed.push("active");
  if (cur.title !== want.title) changed.push("title");
  if (canonical(cur.module_access) !== canonical(want.module_access)) changed.push("rights");
  if (changed.length > 0) {
    must(await ctx.svc.from("organization_members").update(want).eq("id", cur.id).select("id").single(), `restore ${input.email} in ${input.roomName}`);
    ctx.restored(`${changed.join(", ")} of ${input.email} in ${input.roomName}`);
  }
  return cur.id;
}

/** Seeds (or restores) the foundation and returns the ids later steps need. */
export async function seedFoundation(ctx: SeedContext): Promise<Foundation> {
  const rooms = {} as Foundation["rooms"];
  for (const room of DEMO_ROOMS) rooms[room.key] = await seedRoom(ctx, room);

  const users: Foundation["users"] = {};
  let platformAdminId = "";
  for (const a of DEMO_ACCOUNTS) {
    const id = await seedAccount(ctx, a.email, a.fullName);
    users[a.email] = { id };
    await seedPlatformAdmin(ctx, id, a.email, a.platformAdmin === true);
    if (a.platformAdmin) platformAdminId = id;
    if (a.membership) {
      const room = rooms[a.membership.room];
      const memberId = await seedMembership(ctx, { roomId: room.id, roomName: room.name, userId: id, email: a.email, ...a.membership });
      users[a.email] = { id, memberId, room: a.membership.room };
    }
  }
  if (!platformAdminId) throw new Error("the foundation data has no platform admin");
  return { rooms, users, platformAdminId };
}
