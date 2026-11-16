import { act, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/platform-rooms", () => ({ createRoom: vi.fn(), updateRoom: vi.fn(), enterRoom: vi.fn(), setRoomArchived: vi.fn() }));
vi.mock("@/lib/actions/team", () => ({ regenerateInviteLink: vi.fn() }));
vi.mock("@/lib/actions/platform-links", () => ({ platformResendLink: vi.fn(), platformShowLink: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn() }));

import { platformResendLink, platformShowLink } from "@/lib/actions/platform-links";
import { createRoom } from "@/lib/actions/platform-rooms";
import { CreateRoomForm } from "./room-form";

async function create() {
  await act(async () => {
    fireEvent.submit(screen.getByRole("button", { name: "Create room" }).closest("form")!);
  });
}

describe("CreateRoomForm", () => {
  it("m3: a refused save moves focus to the first bad field, as the master-data forms do", async () => {
    vi.mocked(createRoom).mockResolvedValueOnce({ error: "Enter the room name.", field: "name" });
    render(<CreateRoomForm closeHref="/platform/rooms" roomsPath="/platform/rooms" />);
    (document.activeElement as HTMLElement | null)?.blur();
    await create();
    expect(document.activeElement).toBe(screen.getByLabelText("Room name"));
  });

  it("m3: a form-level refusal focuses the alert", async () => {
    vi.mocked(createRoom).mockRejectedValueOnce(Object.assign(new Error("x"), { digest: "forbidden" }));
    render(<CreateRoomForm closeHref="/platform/rooms" roomsPath="/platform/rooms" />);
    await create();
    expect(document.activeElement).toBe(screen.getByRole("alert"));
    expect(screen.getByRole("alert")).toHaveTextContent("You don't have access to this.");
  });

  it("B2: a room without an owner: the button says it opens the room card, and the sentence names the way to an owner", async () => {
    vi.mocked(createRoom).mockResolvedValueOnce({ roomId: "R-1", roomName: "Prairie Haul" });
    render(<CreateRoomForm closeHref="/platform/rooms" roomsPath="/platform/rooms" />);
    await create();
    expect(screen.getByRole("link", { name: "Open room card" })).toHaveAttribute("href", "/platform/rooms?id=R-1");
    expect(screen.queryByRole("link", { name: "Open room" })).not.toBeInTheDocument();
    expect(screen.getByText("The room has no owner yet. Enter it and invite one from Team with Owner ticked.")).toBeInTheDocument();
  });

  it("m4: the owner's link says it needs 20 seconds, once", async () => {
    vi.mocked(createRoom).mockResolvedValueOnce({ roomId: "R-1", roomName: "Prairie Haul", inviteLink: "https://tms.example/l/abc" });
    render(<CreateRoomForm closeHref="/platform/rooms" roomsPath="/platform/rooms" />);
    await create();
    expect(screen.getAllByText("The link starts working 20 seconds after it was made and stays valid for 7 days.")).toHaveLength(1);
  });

  it("emailed: the owner and where the link went, no link box", async () => {
    vi.mocked(createRoom).mockResolvedValueOnce({ roomId: "R-1", roomName: "Prairie Haul", ownerMemberId: "M-1", emailSent: true, emailTo: "dana@example.com" });
    render(<CreateRoomForm closeHref="/platform/rooms" roomsPath="/platform/rooms" />);
    await create();
    expect(screen.getByText("We emailed the link to dana@example.com.")).toBeInTheDocument();
    expect(screen.getByText("It works once and expires in 7 days. If it does not arrive, send a new one.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "One-time link" })).toBeNull();
    expect(screen.queryByText("The room has no owner yet. Enter it and invite one from Team with Owner ticked.")).toBeNull();
  });

  it("sending failed: Send again and Show link act on this room's owner", async () => {
    vi.mocked(createRoom).mockResolvedValueOnce({ roomId: "R-1", roomName: "Prairie Haul", ownerMemberId: "M-1", emailSent: false, emailFailed: true, emailTo: "dana@example.com" });
    vi.mocked(platformResendLink).mockResolvedValueOnce({ emailSent: false, emailFailed: true, emailTo: "dana@example.com" });
    vi.mocked(platformShowLink).mockResolvedValueOnce({ inviteLink: "https://tms.example/l/new" });
    render(<CreateRoomForm closeHref="/platform/rooms" roomsPath="/platform/rooms" />);
    await create();
    expect(screen.getByText("We could not email the link to dana@example.com. Check the address and send a new link.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "One-time link" })).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send again" })));
    expect(platformResendLink).toHaveBeenCalledWith("R-1", "M-1");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show link" })));
    expect(platformShowLink).toHaveBeenCalledWith("R-1", "M-1");
    expect(screen.getByRole("textbox", { name: "One-time link" })).toHaveValue("https://tms.example/l/new");
  });
});
