// What the admin sees after a link was issued: the link itself only when email
// is not set up; "We emailed the link to …" without any link when it went out;
// when sending failed, the reason, "Send again", and for a platform admin only
// "Show link". The invite dialog, "Reset access" and the invite form's note.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MODULES, type ModuleKey } from "@/lib/rights/modules";
import { EMAILED_LIFETIME_NOTE, SHOWN_AFTER_FAILURE_NOTE } from "@/lib/team/email-note";
import type { LevelChoice } from "@/lib/team/rules";

vi.mock("@/lib/actions/team", () => ({ inviteMember: vi.fn(), updateMember: vi.fn(), setMemberActive: vi.fn(), regenerateInviteLink: vi.fn() }));
vi.mock("@/lib/actions/platform-links", () => ({ platformShowLink: vi.fn(), platformResendLink: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), unstable_rethrow: vi.fn() }));

import { RoomScope } from "@/components/shell/room-scope";
import { platformShowLink } from "@/lib/actions/platform-links";
import { inviteMember, regenerateInviteLink } from "@/lib/actions/team";
import { InviteLink, LINK_EMAIL_NOTE, LINK_NOTE, LinkOutcome, NewLinkButton } from "./invite-link";
import { InviteForm } from "./member-form";

const LINK = "https://tms.example/l/abc";
const LINK2 = "https://tms.example/l/def";
const SENT = "We emailed the link to dana@example.com.";
const FAILED = "We could not email the link to dana@example.com. Check the address and send a new link.";
const rows = MODULES.map((m) => ({ key: m.key, label: m.label }));
const allowed = Object.fromEntries(MODULES.map((m) => [m.key, { none: true, view: true, edit: true }])) as Record<ModuleKey, Record<LevelChoice, boolean>>;

const linkBox = () => screen.queryByRole("textbox", { name: "One-time link" });

beforeEach(() => {
  vi.mocked(regenerateInviteLink).mockReset();
  vi.mocked(platformShowLink).mockReset();
  vi.mocked(inviteMember).mockReset();
});

describe("InviteLink", () => {
  it("email not set up: today's note and the link", () => {
    render(<InviteLink link={LINK} />);
    expect(screen.getByText(LINK_NOTE)).toBeInTheDocument();
    expect(linkBox()).toHaveValue(LINK);
  });
});

describe("LinkOutcome", () => {
  it("emailed: the address and the lifetime, no link box", () => {
    render(<LinkOutcome result={{ emailSent: true, emailTo: "dana@example.com" }} />);
    expect(screen.getByText(SENT)).toBeInTheDocument();
    expect(screen.getByText(EMAILED_LIFETIME_NOTE)).toBeInTheDocument();
    expect(EMAILED_LIFETIME_NOTE).toBe("It works once and expires in 7 days. If it does not arrive, send a new one.");
    expect(linkBox()).toBeNull();
  });

  it("email not set up: the link, as before", () => {
    render(<LinkOutcome result={{ inviteLink: LINK, emailSent: false }} />);
    expect(screen.getByText(LINK_NOTE)).toBeInTheDocument();
    expect(linkBox()).toHaveValue(LINK);
  });

  it("sending failed, room admin: the reason and Send again, never a link or Show link", () => {
    render(<LinkOutcome result={{ emailSent: false, emailFailed: true, emailTo: "dana@example.com" }} resend={vi.fn()} />);
    expect(screen.getByText(FAILED)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show link" })).toBeNull();
    expect(linkBox()).toBeNull();
  });

  it("sending failed without the address: still says so", () => {
    render(<LinkOutcome result={{ emailSent: false, emailFailed: true }} resend={vi.fn()} />);
    expect(screen.getByText("We could not email the link. Check the address and send a new link.")).toBeInTheDocument();
  });

  it("Send again: the new outcome replaces the failure", async () => {
    const resend = vi.fn(async () => ({ emailSent: true, emailTo: "dana@example.com" }));
    render(<LinkOutcome result={{ emailSent: false, emailFailed: true, emailTo: "dana@example.com" }} resend={resend} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send again" })));
    expect(resend).toHaveBeenCalledTimes(1);
    expect(screen.getByText(SENT)).toBeInTheDocument();
    expect(linkBox()).toBeNull();
  });

  it("Send again refused: the reason under the buttons", async () => {
    const { ActionError } = await import("@/lib/actions/action-error");
    const resend = vi.fn(async () => {
      throw new ActionError("forbidden");
    });
    render(<LinkOutcome result={{ emailSent: false, emailFailed: true, emailTo: "dana@example.com" }} resend={resend} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send again" })));
    expect(screen.getAllByRole("alert")).toHaveLength(2);
  });

  it("sending failed, platform admin: Show link fetches a new link and shows it", async () => {
    const show = vi.fn(async () => ({ inviteLink: LINK2 }));
    render(<LinkOutcome result={{ emailSent: false, emailFailed: true, emailTo: "dana@example.com" }} resend={vi.fn()} showLink={show} />);
    expect(linkBox()).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show link" })));
    expect(show).toHaveBeenCalledTimes(1);
    expect(linkBox()).toHaveValue(LINK2);
    expect(screen.getByText(SHOWN_AFTER_FAILURE_NOTE)).toBeInTheDocument();
  });
});

describe("Reset access and the invite dialog", () => {
  it.each([
    [{ emailSent: true, emailTo: "dana@example.com" }, SENT, false],
    [{ inviteLink: LINK, emailSent: false }, LINK_NOTE, true],
    [{ emailSent: false, emailFailed: true, emailTo: "dana@example.com" }, FAILED, false],
  ])("Reset access: %j", async (result, line, hasLink) => {
    vi.mocked(regenerateInviteLink).mockResolvedValueOnce(result);
    render(
      <RoomScope roomId="R-1">
        <NewLinkButton memberId="m2" label="Reset access" voids={false} name="Dana" />
      </RoomScope>,
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Reset access" })));
    expect(screen.getByText(line)).toBeInTheDocument();
    if (hasLink) expect(linkBox()).toHaveValue(LINK);
    else expect(linkBox()).toBeNull();
  });

  it("Reset access failed for a platform admin: Show link calls the platform action for this room and member", async () => {
    vi.mocked(regenerateInviteLink).mockResolvedValueOnce({ emailSent: false, emailFailed: true, emailTo: "dana@example.com" });
    vi.mocked(platformShowLink).mockResolvedValueOnce({ inviteLink: LINK2 });
    render(
      <RoomScope roomId="R-1">
        <NewLinkButton memberId="m2" label="Reset access" voids={false} name="Dana" platform />
      </RoomScope>,
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Reset access" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show link" })));
    expect(platformShowLink).toHaveBeenCalledWith("R-1", "m2");
    expect(linkBox()).toHaveValue(LINK2);
  });

  it("Send again on Reset access issues again for the same member", async () => {
    vi.mocked(regenerateInviteLink)
      .mockResolvedValueOnce({ emailSent: false, emailFailed: true, emailTo: "dana@example.com" })
      .mockResolvedValueOnce({ emailSent: true, emailTo: "dana@example.com" });
    render(
      <RoomScope roomId="R-1">
        <NewLinkButton memberId="m2" label="Reset access" voids={false} name="Dana" />
      </RoomScope>,
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Reset access" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send again" })));
    expect(regenerateInviteLink).toHaveBeenNthCalledWith(2, "R-1", "m2");
    expect(screen.getByText(SENT)).toBeInTheDocument();
  });

  it.each([
    [{ memberId: "m-new", emailSent: true, emailTo: "dana@example.com" }, SENT, false],
    [{ memberId: "m-new", inviteLink: LINK, emailSent: false }, LINK_NOTE, true],
    [{ memberId: "m-new", emailSent: false, emailFailed: true, emailTo: "dana@example.com" }, FAILED, false],
  ])("invite dialog: %j", async (result, line, hasLink) => {
    vi.mocked(inviteMember).mockResolvedValueOnce(result);
    render(
      <RoomScope roomId="R-1">
        <InviteForm rows={rows} allowed={allowed} closeHref="/settings/team" platform={false} ownerAllowed={false} emailReady />
      </RoomScope>,
    );
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Invite" }).closest("form")!);
    });
    expect(screen.getByText(line)).toBeInTheDocument();
    if (hasLink) expect(linkBox()).toHaveValue(LINK);
    else expect(linkBox()).toBeNull();
    expect(screen.queryByRole("button", { name: "Show link" })).toBeNull();
  });

  it("invite dialog, sending failed: Send again re-issues for the new member", async () => {
    vi.mocked(inviteMember).mockResolvedValueOnce({ memberId: "m-new", emailSent: false, emailFailed: true, emailTo: "dana@example.com" });
    vi.mocked(regenerateInviteLink).mockResolvedValueOnce({ emailSent: true, emailTo: "dana@example.com" });
    render(
      <RoomScope roomId="R-1">
        <InviteForm rows={rows} allowed={allowed} closeHref="/settings/team" platform ownerAllowed={false} emailReady />
      </RoomScope>,
    );
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Invite" }).closest("form")!);
    });
    expect(screen.getByRole("button", { name: "Show link" })).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send again" })));
    expect(regenerateInviteLink).toHaveBeenCalledWith("R-1", "m-new");
    expect(screen.getByText(SENT)).toBeInTheDocument();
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
