import { render, screen } from "@testing-library/react";
import { MODULES, type ModuleKey } from "@/lib/rights/modules";
import type { LevelChoice } from "@/lib/team/rules";

vi.mock("@/lib/actions/team", () => ({ inviteMember: vi.fn(), updateMember: vi.fn(), setMemberActive: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), unstable_rethrow: vi.fn() }));

import { MemberForm, OWNER_HINT } from "./member-form";

const rows = MODULES.map((m) => ({ key: m.key, label: m.label }));
const allowed = Object.fromEntries(MODULES.map((m) => [m.key, { none: true, view: true, edit: true }])) as Record<ModuleKey, Record<LevelChoice, boolean>>;
const member = { id: "m1", title: "Owner", isOwner: true, moduleAccess: {}, updatedAt: "2026-11-14T12:00:00Z" };

describe("MemberForm owner box", () => {
  it("an owner's own row: the box is locked and says why in their terms (found by the e2e walk)", () => {
    render(<MemberForm member={member} rows={rows} allowed={allowed} ownerChoice="self" locked={null} closeHref="/settings/team" />);
    expect(screen.getByRole("checkbox", { name: "Owner" })).toBeDisabled();
    expect(screen.getByText(OWNER_HINT.self)).toBeInTheDocument();
    expect(screen.queryByText("Only an owner can change who is an owner.")).not.toBeInTheDocument();
  });

  it("another member's row seen by an owner: the box can be changed", () => {
    render(<MemberForm member={{ ...member, isOwner: false }} rows={rows} allowed={allowed} ownerChoice="edit" locked={null} closeHref="/settings/team" />);
    expect(screen.getByRole("checkbox", { name: "Owner" })).toBeEnabled();
    expect(screen.getByText("Owners have full access and can change other owners.")).toBeInTheDocument();
  });

  it("a non-owner admin: the box is shown but locked", () => {
    render(<MemberForm member={member} rows={rows} allowed={allowed} ownerChoice="fixed" locked={null} closeHref="/settings/team" />);
    expect(screen.getByRole("checkbox", { name: "Owner" })).toBeDisabled();
    expect(screen.getByText("Only an owner can change who is an owner.")).toBeInTheDocument();
  });
});
