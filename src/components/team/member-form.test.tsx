import { act, fireEvent, render, screen } from "@testing-library/react";
import { MODULES, type ModuleKey } from "@/lib/rights/modules";
import { rightsLabel, type LevelChoice } from "@/lib/team/rules";

vi.mock("@/lib/actions/team", () => ({ inviteMember: vi.fn(), updateMember: vi.fn(), setMemberActive: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), unstable_rethrow: vi.fn() }));

import { inviteMember } from "@/lib/actions/team";
import { InviteForm, MemberForm, OWNER_HINT } from "./member-form";
import { RoomScope } from "@/components/shell/room-scope";

const rows = MODULES.map((m) => ({ key: m.key, label: m.label }));
const allowed = Object.fromEntries(MODULES.map((m) => [m.key, { none: true, view: true, edit: true }])) as Record<ModuleKey, Record<LevelChoice, boolean>>;
const member = { id: "m1", title: "Owner", isOwner: true, moduleAccess: {}, updatedAt: "2026-11-14T12:00:00Z" };

describe("MemberForm owner box", () => {
  it("an owner's own row: the box is locked and says why in their terms (found by the e2e walk)", () => {
    render(<MemberForm member={member} rows={rows} allowed={allowed} ownerChoice="self" self locked={null} closeHref="/settings/team" />);
    expect(screen.getByRole("checkbox", { name: "Owner" })).toBeDisabled();
    expect(screen.getByText(OWNER_HINT.self)).toBeInTheDocument();
    expect(screen.queryByText("Only an owner can change who is an owner.")).not.toBeInTheDocument();
  });

  it("another member's row seen by an owner: the box can be changed", () => {
    render(<MemberForm member={{ ...member, isOwner: false }} rows={rows} allowed={allowed} ownerChoice="edit" self={false} locked={null} closeHref="/settings/team" />);
    expect(screen.getByRole("checkbox", { name: "Owner" })).toBeEnabled();
    expect(screen.getByText("Owners have full access and can change other owners.")).toBeInTheDocument();
  });

  it("a non-owner admin: the box is shown but locked", () => {
    render(<MemberForm member={member} rows={rows} allowed={allowed} ownerChoice="fixed" self={false} locked={null} closeHref="/settings/team" />);
    expect(screen.getByRole("checkbox", { name: "Owner" })).toBeDisabled();
    expect(screen.getByText("Only an owner can change who is an owner.")).toBeInTheDocument();
  });
});

const OWNER_ACCESS = "Owners have full access to every module.";

// p3: an owner's rights are not a matrix of "None"; one's own rights say why they are locked.
describe("MemberForm rights rows", () => {
  it("an owner's row: one line instead of the matrix", () => {
    render(<MemberForm member={member} rows={rows} allowed={allowed} ownerChoice="self" self locked={null} closeHref="/settings/team" />);
    expect(screen.getByText(OWNER_ACCESS)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it("ticking Owner on another member hides the matrix; unticking brings it back", () => {
    render(<MemberForm member={{ ...member, isOwner: false }} rows={rows} allowed={allowed} ownerChoice="edit" self={false} locked={null} closeHref="/settings/team" />);
    expect(screen.getAllByRole("radio").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("checkbox", { name: "Owner" }));
    expect(screen.getByText(OWNER_ACCESS)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Owner" }));
    expect(screen.queryByText(OWNER_ACCESS)).not.toBeInTheDocument();
    expect(screen.getAllByRole("radio").length).toBeGreaterThan(0);
  });

  it("one's own row, not an owner: the rights are locked and say why", () => {
    const self = { ...member, isOwner: false, moduleAccess: { admin: "edit" as const } };
    render(<MemberForm member={self} rows={rows} allowed={allowed} ownerChoice="fixed" self locked={null} closeHref="/settings/team" />);
    expect(screen.getByText("You can't change your own rights.")).toBeInTheDocument();
    for (const r of screen.getAllByRole("radio")) expect(r).toBeDisabled();
  });
});

// B2: the invite form has the Owner box for an actor who may grant ownership, and only for them.
describe("InviteForm owner box", () => {
  function renderInvite(ownerAllowed: boolean) {
    render(
      <RoomScope roomId="R-1">
        <InviteForm rows={rows} allowed={allowed} closeHref="/settings/team" platform={false} ownerAllowed={ownerAllowed} />
      </RoomScope>,
    );
  }

  it("not offered to an actor who may not make owners", () => {
    renderInvite(false);
    expect(screen.queryByRole("checkbox", { name: "Owner" })).not.toBeInTheDocument();
    expect(document.querySelector('input[name="is_owner"]')).toBeNull();
  });

  it("offered with the edit dialog's hint; ticked, the rights rows give way to one line and the flag is posted", async () => {
    renderInvite(true);
    const box = screen.getByRole("checkbox", { name: "Owner" });
    expect(box).toBeEnabled();
    expect(screen.getByText(OWNER_HINT.edit)).toBeInTheDocument();
    fireEvent.click(box);
    expect(screen.getByText(OWNER_ACCESS)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    vi.mocked(inviteMember).mockResolvedValueOnce({ error: "Enter the person's name.", field: "fullName" });
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Invite" }).closest("form")!);
    });
    const posted = vi.mocked(inviteMember).mock.calls[0][1] as FormData;
    expect(posted.get("is_owner")).toBe("true");
    // A refused invite keeps the box ticked.
    expect(screen.getByRole("checkbox", { name: "Owner" })).toBeChecked();
  });

  it("m4: the link it shows says it needs 20 seconds before it works (the room-create dialog's sentence)", async () => {
    renderInvite(false);
    vi.mocked(inviteMember).mockResolvedValueOnce({ inviteLink: "https://tms.example/l/abc" });
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Invite" }).closest("form")!);
    });
    expect(screen.getByRole("textbox", { name: "One-time link" })).toHaveValue("https://tms.example/l/abc");
    expect(screen.getByText("The link starts working 20 seconds after it was made and stays valid for 7 days.")).toBeInTheDocument();
  });
});

// R-8: the invite form does not take the focus itself (autoFocus ran before its dialog noted the
// opener, so closing left the focus on the body); the dialog puts it in the first field (focusFirstField).
describe("InviteForm focus (R-8)", () => {
  it("leaves the focus where it was on mount", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    render(
      <RoomScope roomId="R-1">
        <InviteForm rows={rows} allowed={allowed} closeHref="/settings/team" platform={false} ownerAllowed={false} />
      </RoomScope>,
    );
    expect(opener).toHaveFocus();
    opener.remove();
  });
});

describe("InviteForm role presets", () => {
  it("a preset fills the rows and the empty title; a typed title stays", () => {
    render(
      <RoomScope roomId="r1">
        <InviteForm rows={rows} allowed={allowed} closeHref="/settings/team" platform={false} ownerAllowed />
      </RoomScope>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Fleet manager" }));
    expect(screen.getByLabelText("Title")).toHaveValue("Fleet manager");
    expect(screen.getByRole("radio", { name: "Trucks: Edit" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Loads: View" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Accounting: None" })).toBeChecked();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Night shift" } });
    fireEvent.click(screen.getByRole("button", { name: "Accounting" }));
    expect(screen.getByLabelText("Title")).toHaveValue("Night shift");
    expect(screen.getByRole("radio", { name: "Accounting: Edit" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Trucks: None" })).toBeChecked();
  });

  it("a room with Safety and Maintenance off: the Safety preset leaves them at None, and their rows are disabled", () => {
    const offRows = MODULES.map((m) => ({ key: m.key, label: m.label, off: m.key === "safety" || m.key === "maintenance" }));
    render(
      <RoomScope roomId="r1">
        <InviteForm rows={offRows} allowed={allowed} closeHref="/settings/team" platform={false} ownerAllowed />
      </RoomScope>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Safety" }));
    expect(screen.getByRole("radio", { name: "Safety: None" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Maintenance: None" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Drivers: Edit" })).toBeChecked();
    for (const c of ["None", "View", "Edit"]) {
      expect(screen.getByRole("radio", { name: `Safety: ${c}` })).toBeDisabled();
      expect(screen.getByRole("radio", { name: `Maintenance: ${c}` })).toBeDisabled();
    }
    expect(screen.getByRole("radio", { name: "Drivers: View" })).toBeEnabled();
  });
});

describe("the Settings and team row (decision 10)", () => {
  it("is named for what it gives; Edit on it warns of full access and marks the other rows", () => {
    const named = MODULES.map((m) => ({ key: m.key, label: rightsLabel(m.key) }));
    render(
      <RoomScope roomId="r1">
        <InviteForm rows={named} allowed={allowed} closeHref="/settings/team" platform={false} ownerAllowed />
      </RoomScope>,
    );
    const warning = "This person will have full access to every module of this company, whatever the other rows say.";
    expect(screen.queryByText(warning)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Settings and team: Edit" }));
    expect(screen.getByRole("status")).toHaveTextContent(warning);
    expect(screen.getAllByText("Edit (full access)")).toHaveLength(MODULES.length - 1);
    expect(screen.getByRole("radio", { name: "Loads: None" })).toHaveAccessibleDescription(warning);
    fireEvent.click(screen.getByRole("radio", { name: "Settings and team: View" }));
    expect(screen.queryByText(warning)).toBeNull();
    expect(screen.queryByText("Edit (full access)")).toBeNull();
  });
});
