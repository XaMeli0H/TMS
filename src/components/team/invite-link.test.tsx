// The line above a shown one-time link: emailed (with the address), email not
// set up (today's note), or sending failed. The invite dialog, "Reset access"
// and the invite form's note before sending.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MODULES, type ModuleKey } from "@/lib/rights/modules";
import type { LevelChoice } from "@/lib/team/rules";

vi.mock("@/lib/actions/team", () => ({ inviteMember: vi.fn(), updateMember: vi.fn(), setMemberActive: vi.fn(), regenerateInviteLink: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), unstable_rethrow: vi.fn() }));

import { RoomScope } from "@/components/shell/room-scope";
import { inviteMember, regenerateInviteLink } from "@/lib/actions/team";
import { InviteLink, LINK_EMAIL_NOTE, LINK_NOTE, NewLinkButton } from "./invite-link";
import { InviteForm } from "./member-form";

const LINK = "https://tms.example/l/abc";
const SENT = "We emailed the link to dana@example.com. You can also copy it here.";
const FAILED = "We could not email the link. Copy it and pass it on.";
const rows = MODULES.map((m) => ({ key: m.key, label: m.label }));
const allowed = Object.fromEntries(MODULES.map((m) => [m.key, { none: true, view: true, edit: true }])) as Record<ModuleKey, Record<LevelChoice, boolean>>;

describe("InviteLink: the email line", () => {
  it("sent: names the address, and today's note is gone", () => {
    render(<InviteLink link={LINK} email={{ emailSent: true, emailTo: "dana@example.com" }} />);
    expect(screen.getByText(SENT)).toBeInTheDocument();
    expect(screen.queryByText(LINK_NOTE)).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "One-time link" })).toHaveValue(LINK);
  });

  it("email not set up: today's note", () => {
    render(<InviteLink link={LINK} email={{ emailSent: false }} />);
    expect(screen.getByText(LINK_NOTE)).toBeInTheDocument();
  });

  it("no word about email at all: today's note", () => {
    render(<InviteLink link={LINK} />);
    expect(screen.getByText(LINK_NOTE)).toBeInTheDocument();
  });

  it("sending failed: says so, and the link is still there", () => {
    render(<InviteLink link={LINK} email={{ emailSent: false, emailError: FAILED }} />);
    expect(screen.getByText(FAILED)).toBeInTheDocument();
    expect(screen.queryByText(LINK_NOTE)).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "One-time link" })).toHaveValue(LINK);
  });

  it("the line sits above the link", () => {
    render(<InviteLink link={LINK} email={{ emailSent: true, emailTo: "dana@example.com" }} />);
    const line = screen.getByText(SENT);
    const box = screen.getByRole("textbox", { name: "One-time link" });
    expect(line.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("Reset access and the invite dialog show the line", () => {
  it.each([
    [{ emailSent: true, emailTo: "dana@example.com" }, SENT],
    [{ emailSent: false }, LINK_NOTE],
    [{ emailSent: false, emailError: FAILED }, FAILED],
  ])("Reset access: %j", async (email, line) => {
    vi.mocked(regenerateInviteLink).mockResolvedValueOnce({ inviteLink: LINK, ...email });
    render(
      <RoomScope roomId="R-1">
        <NewLinkButton memberId="m2" label="Reset access" voids={false} name="Dana" />
      </RoomScope>,
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Reset access" })));
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "One-time link" })).toHaveValue(LINK);
  });

  it.each([
    [{ emailSent: true, emailTo: "dana@example.com" }, SENT],
    [{ emailSent: false }, LINK_NOTE],
    [{ emailSent: false, emailError: FAILED }, FAILED],
  ])("invite dialog: %j", async (email, line) => {
    vi.mocked(inviteMember).mockResolvedValueOnce({ inviteLink: LINK, ...email });
    render(
      <RoomScope roomId="R-1">
        <InviteForm rows={rows} allowed={allowed} closeHref="/settings/team" platform={false} ownerAllowed={false} emailReady />
      </RoomScope>,
    );
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Invite" }).closest("form")!);
    });
    expect(screen.getByText(line)).toBeInTheDocument();
  });

  it("the invite form's note before sending follows whether email is set up", () => {
    const { unmount } = render(
      <RoomScope roomId="R-1">
        <InviteForm rows={rows} allowed={allowed} closeHref="/settings/team" platform={false} ownerAllowed={false} emailReady />
      </RoomScope>,
    );
    expect(screen.getByText(LINK_EMAIL_NOTE)).toBeInTheDocument();
    unmount();
    render(
      <RoomScope roomId="R-1">
        <InviteForm rows={rows} allowed={allowed} closeHref="/settings/team" platform={false} ownerAllowed={false} />
      </RoomScope>,
    );
    expect(screen.getByText(LINK_NOTE)).toBeInTheDocument();
  });
});
