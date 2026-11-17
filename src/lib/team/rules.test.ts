import type { OrganizationMember } from "@/types/database";
import { allowedLevels, canChangeMember, canGrantOwner, canInvite, canIssueLink, cleanTitle, keepOffModules, memberActions, PLATFORM_ACTOR, rightsSummary } from "./rules";

const ROOM = "00000000-0000-4000-8000-0000000000aa";

function member(id: string, extra: Partial<OrganizationMember>): OrganizationMember {
  return {
    id,
    organization_id: ROOM,
    user_id: `00000000-0000-4000-8000-${id.padStart(12, "0")}`,
    is_owner: false,
    is_active: true,
    title: null,
    module_access: {},
    created_at: "2026-11-14T12:00:00Z",
    updated_at: "2026-11-14T12:00:00Z",
    ...extra,
  };
}

const soleOwner = member("1", { is_owner: true });
const admin = member("2", { module_access: { admin: "edit" } });
const viewerAdmin = member("3", { module_access: { loads: "view", admin: "view" } });
const memberRow = member("4", { module_access: { loads: "view" } });
const owner2 = member("5", { is_owner: true });

describe("canChangeMember: contract values", () => {
  it("brief", () => {
    const member = memberRow;
    expect(canChangeMember(admin, soleOwner, { ...soleOwner, is_owner: false }, 1)).toEqual({ ok: false, code: "last_owner" });
    expect(canChangeMember(admin, soleOwner, { ...soleOwner, is_active: false }, 1)).toEqual({ ok: false, code: "last_owner" });
    expect(canChangeMember(viewerAdmin, member, { ...member, module_access: { loads: "edit" } }, 2)).toEqual({ ok: false, code: "grant_ceiling" }); // actor holds only loads: view
    // Fix round 1, ruling 4: one's own module rights do not change at all (was self_demote for a lowering).
    expect(canChangeMember(admin, admin, { ...admin, module_access: {} }, 2)).toEqual({ ok: false, code: "self_rights" });
  });
});

describe("canChangeMember", () => {
  it("an admin edits an ordinary member's rights both ways", () => {
    expect(canChangeMember(admin, memberRow, { ...memberRow, module_access: { loads: "edit", trucks: "view" } }, 1)).toEqual({ ok: true });
    expect(canChangeMember(admin, memberRow, { ...memberRow, module_access: {} }, 1)).toEqual({ ok: true });
    expect(canChangeMember(admin, memberRow, { ...memberRow, module_access: { admin: "edit" } }, 1)).toEqual({ ok: true });
  });

  it("a harmless re-save by a lower granter passes; only increases are checked", () => {
    const strong = member("6", { module_access: { loads: "edit", payroll: "edit" } });
    expect(canChangeMember(viewerAdmin, strong, { ...strong }, 1)).toEqual({ ok: true });
    expect(canChangeMember(viewerAdmin, strong, { ...strong, module_access: { loads: "edit" } }, 1)).toEqual({ ok: true });
    expect(canChangeMember(viewerAdmin, strong, { ...strong, module_access: { ...strong.module_access, trucks: "view" } }, 1)).toEqual({ ok: false, code: "grant_ceiling" });
  });

  it("the last active owner can be neither demoted nor deactivated, by anyone", () => {
    expect(canChangeMember(soleOwner, soleOwner, { ...soleOwner, is_owner: false }, 1)).toEqual({ ok: false, code: "last_owner" });
    expect(canChangeMember(soleOwner, soleOwner, { ...soleOwner, is_active: false }, 1)).toEqual({ ok: false, code: "last_owner" });
  });

  it("with a second owner, an owner may demote or deactivate another owner", () => {
    expect(canChangeMember(soleOwner, owner2, { ...owner2, is_owner: false }, 2)).toEqual({ ok: true });
    expect(canChangeMember(soleOwner, owner2, { ...owner2, is_active: false }, 2)).toEqual({ ok: true });
  });

  it("an owner may not step down or reduce their own rights", () => {
    expect(canChangeMember(soleOwner, soleOwner, { ...soleOwner, is_owner: false }, 2)).toEqual({ ok: false, code: "self_demote" });
  });

  it("nobody deactivates themselves", () => {
    expect(canChangeMember(admin, admin, { ...admin, is_active: false }, 1)).toEqual({ ok: false, code: "cannot_deactivate_self" });
    expect(canChangeMember(soleOwner, soleOwner, { ...soleOwner, is_active: false }, 2)).toEqual({ ok: false, code: "cannot_deactivate_self" });
  });

  it("editing oneself without lowering anything is fine (title, same rights)", () => {
    expect(canChangeMember(admin, admin, { ...admin }, 1)).toEqual({ ok: true });
  });

  // Fix round 1, ruling 4: the form says "You can't change your own rights."; the rule agrees, both ways.
  it("one's own module rights neither rise nor fall (self_rights); the same rights written differently pass", () => {
    expect(canChangeMember(viewerAdmin, viewerAdmin, { ...viewerAdmin, module_access: { ...viewerAdmin.module_access, loads: "edit" } }, 1)).toEqual({ ok: false, code: "self_rights" });
    expect(canChangeMember(admin, admin, { ...admin, module_access: { admin: "edit", trucks: "view" } }, 1)).toEqual({ ok: false, code: "self_rights" });
    expect(canChangeMember(viewerAdmin, viewerAdmin, { ...viewerAdmin, module_access: { loads: "view" } }, 1)).toEqual({ ok: false, code: "self_rights" });
    expect(canChangeMember(admin, admin, { ...admin, module_access: { admin: "edit" } }, 1)).toEqual({ ok: true });
    const withNone = { ...admin, module_access: { admin: "edit", loads: "none" } } as unknown as typeof admin;
    expect(canChangeMember(admin, admin, withNone, 1)).toEqual({ ok: true });
  });

  it("only an owner touches ownership or an owner's row", () => {
    // ACC-11: a non-owner's owner flag is refused with the box's own sentence, not the module ceiling's.
    expect(canChangeMember(admin, memberRow, { ...memberRow, is_owner: true }, 1)).toEqual({ ok: false, code: "owner_flag_only" });
    expect(canChangeMember(admin, admin, { ...admin, is_owner: true }, 1)).toEqual({ ok: false, code: "owner_flag_only" });
    expect(canChangeMember(admin, owner2, { ...owner2, is_owner: false }, 2)).toEqual({ ok: false, code: "owner_only" });
    expect(canChangeMember(admin, owner2, { ...owner2, is_active: false }, 2)).toEqual({ ok: false, code: "owner_only" });
    expect(canChangeMember(admin, owner2, { ...owner2, module_access: { loads: "view" } }, 2)).toEqual({ ok: false, code: "owner_only" });
    expect(canChangeMember(soleOwner, memberRow, { ...memberRow, is_owner: true }, 1)).toEqual({ ok: true });
  });

  it("re-activating counts as granting the member's rights again", () => {
    const off = member("7", { is_active: false, module_access: { payroll: "edit" } });
    expect(canChangeMember(viewerAdmin, off, { ...off, is_active: true }, 1)).toEqual({ ok: false, code: "grant_ceiling" });
    expect(canChangeMember(admin, off, { ...off, is_active: true }, 1)).toEqual({ ok: true });
    const offOwner = member("8", { is_active: false, is_owner: true });
    expect(canChangeMember(admin, offOwner, { ...offOwner, is_active: true }, 1)).toEqual({ ok: false, code: "owner_only" });
    expect(canChangeMember(soleOwner, offOwner, { ...offOwner, is_active: true }, 1)).toEqual({ ok: true });
  });

  it("deactivating an ordinary member is allowed", () => {
    expect(canChangeMember(admin, memberRow, { ...memberRow, is_active: false }, 1)).toEqual({ ok: true });
  });
});

describe("canIssueLink", () => {
  it("only for another active member whose rights the actor could grant", () => {
    expect(canIssueLink(admin, memberRow)).toEqual({ ok: true });
    expect(canIssueLink(admin, admin)).toEqual({ ok: false, code: "forbidden" });
    expect(canIssueLink(admin, owner2)).toEqual({ ok: false, code: "owner_only" });
    expect(canIssueLink(soleOwner, owner2)).toEqual({ ok: true });
    expect(canIssueLink(admin, { ...memberRow, is_active: false })).toEqual({ ok: false, code: "member_inactive" });
    expect(canIssueLink(viewerAdmin, member("9", { module_access: { payroll: "view" } }))).toEqual({ ok: false, code: "grant_ceiling" });
  });
});

describe("cleanTitle", () => {
  it("trims, empties to null, limits length", () => {
    expect(cleanTitle("  Dispatcher ")).toEqual({ ok: true, value: "Dispatcher" });
    expect(cleanTitle("")).toEqual({ ok: true, value: null });
    expect(cleanTitle(null)).toEqual({ ok: true, value: null });
    expect(cleanTitle("x".repeat(81))).toEqual({ ok: false, code: "title_too_long" });
    expect(cleanTitle("Night‮dispatcher")).toEqual({ ok: true, value: "Nightdispatcher" });
  });
});

describe("rightsSummary", () => {
  it("owner, full access, a list, or nothing", () => {
    expect(rightsSummary({ is_owner: true, module_access: {} })).toBe("Owner, full access");
    expect(rightsSummary({ is_owner: false, module_access: { admin: "edit" } })).toBe("Settings and team, full access");
    // Decision 10: the admin row is named for what it gives.
    expect(rightsSummary({ is_owner: false, module_access: { admin: "view", loads: "edit" } })).toBe("Loads: edit, Settings and team: view");
    expect(rightsSummary({ is_owner: false, module_access: { trucks: "view", loads: "edit" } })).toBe("Loads: edit, Trucks: view");
    expect(rightsSummary({ is_owner: false, module_access: {} })).toBe("No access");
  });
});

describe("allowedLevels", () => {
  it("full rights: every choice on every module for someone else", () => {
    const a = allowedLevels(admin, memberRow);
    expect(a.loads).toEqual({ none: true, view: true, edit: true });
    expect(a.admin).toEqual({ none: true, view: true, edit: true });
  });

  it("a lower granter: up to their own level or what the member already holds", () => {
    const strong = member("6", { module_access: { payroll: "edit" } });
    const a = allowedLevels(viewerAdmin, strong);
    expect(a.loads).toEqual({ none: true, view: true, edit: false });
    expect(a.payroll).toEqual({ none: true, view: true, edit: true });
    expect(a.trucks).toEqual({ none: true, view: false, edit: false });
  });

  it("an invite (no member yet) is judged against the granter alone", () => {
    expect(allowedLevels(viewerAdmin, null).loads).toEqual({ none: true, view: true, edit: false });
  });

  it("oneself: only the current level (fix round 1, ruling 4)", () => {
    const a = allowedLevels(admin, admin);
    expect(a.admin).toEqual({ none: false, view: false, edit: true });
    expect(a.loads).toEqual({ none: true, view: false, edit: false });
  });

  it("agrees with canChangeMember on every single-module change", () => {
    const levels = [undefined, "view", "edit"] as const;
    const names = { undefined: "none", view: "view", edit: "edit" } as const;
    for (const actor of [admin, viewerAdmin, soleOwner]) {
      for (const target of [memberRow, admin, viewerAdmin, member("6", { module_access: { payroll: "edit" } })]) {
        if (target.is_owner && !actor.is_owner) continue;
        const allowed = allowedLevels(actor, target);
        for (const key of ["loads", "payroll", "admin"] as const) {
          for (const lvl of levels) {
            const next = { ...target.module_access };
            if (lvl) next[key] = lvl;
            else delete next[key];
            const ok = canChangeMember(actor, target, { is_owner: target.is_owner, is_active: true, module_access: next }, 2).ok;
            expect(ok, `${actor.id}->${target.id} ${key}=${lvl}`).toBe(allowed[key][names[String(lvl) as keyof typeof names]]);
          }
        }
      }
    }
  });
});

// B2 (exploratory fix wave): the invite form can make an owner. The membership row is written
// with the service role, so no database trigger catches a forged flag: this rule is the check.
describe("canInvite and canGrantOwner", () => {
  const ownerInvite = { is_owner: true, module_access: {} };
  it("an owner may invite an owner", () => {
    expect(canGrantOwner(soleOwner)).toBe(true);
    expect(canInvite(soleOwner, ownerInvite)).toEqual({ ok: true });
  });

  it("a platform admin may invite an owner", () => {
    expect(canGrantOwner(PLATFORM_ACTOR)).toBe(true);
    expect(canInvite(PLATFORM_ACTOR, ownerInvite)).toEqual({ ok: true });
  });

  it("an admin with edit who is not an owner is not offered the box", () => {
    expect(canGrantOwner(admin)).toBe(false);
    expect(canInvite(admin, { is_owner: false, module_access: { loads: "edit" } })).toEqual({ ok: true });
  });

  it("a hand-posted owner flag from a non-owner is refused with owner_flag_only (ACC-11)", () => {
    expect(canInvite(admin, ownerInvite)).toEqual({ ok: false, code: "owner_flag_only" });
    expect(canInvite(viewerAdmin, { is_owner: true, module_access: { loads: "view" } })).toEqual({ ok: false, code: "owner_flag_only" });
  });

  it("keeps the module ceiling for everyone else", () => {
    expect(canInvite(viewerAdmin, { is_owner: false, module_access: { loads: "edit" } })).toEqual({ ok: false, code: "grant_ceiling" });
    expect(canInvite(viewerAdmin, { is_owner: false, module_access: { loads: "view" } })).toEqual({ ok: true });
  });
});

// m9: the member panel offers only what the rules would let the viewer do (owner_only: never on an owner's row to a non-owner).
describe("memberActions", () => {
  it("a non-owner admin is offered neither Deactivate nor Edit on an owner's row, with one owner or several (fix round 1, ruling 1)", () => {
    // The owner count is not an input: the review's probe (admin on the sole owner, one owner) was { toggle: true, edit: false }.
    expect(memberActions(admin, soleOwner)).toEqual({ toggle: false, edit: false });
    expect(memberActions(admin, owner2)).toEqual({ toggle: false, edit: false });
    expect(memberActions(admin, { ...owner2, is_active: false })).toEqual({ toggle: false, edit: false });
    // canChangeMember with one owner answers last_owner, which used to mask owner_only.
    expect(canChangeMember(admin, soleOwner, { ...soleOwner, is_active: false }, 1)).toEqual({ ok: false, code: "last_owner" });
  });

  it("an owner and a platform admin are offered both on another owner's row", () => {
    expect(memberActions(soleOwner, owner2)).toEqual({ toggle: true, edit: true });
    expect(memberActions(PLATFORM_ACTOR, soleOwner)).toEqual({ toggle: true, edit: true });
    expect(memberActions(PLATFORM_ACTOR, owner2)).toEqual({ toggle: true, edit: true });
  });

  it("an admin is offered both on an ordinary member's row", () => {
    expect(memberActions(admin, memberRow)).toEqual({ toggle: true, edit: true });
  });

  it("nobody is offered Deactivate on their own row, the sole owner included, but Edit stays", () => {
    expect(memberActions(admin, admin)).toEqual({ toggle: false, edit: true });
    expect(memberActions(soleOwner, soleOwner)).toEqual({ toggle: false, edit: true });
  });

  it("an owner looking at another owner's row is offered both (a last_owner refusal answers after the press)", () => {
    expect(memberActions(owner2, soleOwner)).toEqual({ toggle: true, edit: true });
  });
});

describe("keepOffModules", () => {
  const enabled = ["loads", "drivers", "trucks"];
  it("drops a posted level for a module switched off for the room; an invite stores nothing there", () => {
    expect(keepOffModules({ loads: "edit", safety: "edit", maintenance: "view", admin: "view" }, {}, enabled)).toEqual({ loads: "edit", admin: "view" });
  });
  it("keeps what the member holds on an off module, whatever was posted", () => {
    expect(keepOffModules({ loads: "view" }, { safety: "edit", loads: "edit" }, enabled)).toEqual({ loads: "view", safety: "edit" });
    expect(keepOffModules({ loads: "view", safety: "view" }, {}, enabled)).toEqual({ loads: "view" });
  });
});
