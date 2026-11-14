import type { OrganizationMember } from "@/types/database";
import { allowedLevels, canChangeMember, canIssueLink, cleanTitle, rightsSummary } from "./rules";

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
    expect(canChangeMember(admin, admin, { ...admin, module_access: {} }, 2)).toEqual({ ok: false, code: "self_demote" });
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

  it("only an owner touches ownership or an owner's row", () => {
    expect(canChangeMember(admin, memberRow, { ...memberRow, is_owner: true }, 1)).toEqual({ ok: false, code: "grant_ceiling" });
    expect(canChangeMember(admin, admin, { ...admin, is_owner: true }, 1)).toEqual({ ok: false, code: "grant_ceiling" });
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
    expect(rightsSummary({ is_owner: false, module_access: { admin: "edit" } })).toBe("Admin, full access");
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

  it("oneself: nothing below the current level", () => {
    const a = allowedLevels(admin, admin);
    expect(a.admin).toEqual({ none: false, view: false, edit: true });
    expect(a.loads).toEqual({ none: true, view: true, edit: true });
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
