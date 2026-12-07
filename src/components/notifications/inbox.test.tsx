import { act, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/notifications", () => ({ markNotificationsRead: vi.fn(async () => ({ ok: true })), markAllNotificationsRead: vi.fn(async () => ({ ok: true })) }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
// /notifications/<id> is a GET handler that marks the row read: a Next <Link> could prefetch it, so the rows must be plain anchors.
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} data-next-link="" {...rest}>{children}</a> }));

import { markAllNotificationsRead, markNotificationsRead } from "@/lib/actions/notifications";
import { InboxList, type InboxItem } from "./inbox";

const item = (o: Partial<InboxItem> = {}): InboxItem => ({ id: "n1", kindLabel: "All papers in", title: "All papers in", body: "Load 1042 is ready to bill", due: "Fri 12/4 9:00 AM", unread: true, resolved: false, ...o });

describe("InboxList", () => {
  it("lists rows with the kind, text and due time, each opening through /notifications/<id>", () => {
    render(<InboxList items={[item(), item({ id: "n2", unread: false, title: "POD missing", kindLabel: "POD missing" })]} />);
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/notifications/n1", "/notifications/n2"]);
    expect(links.filter((l) => l.hasAttribute("data-next-link"))).toEqual([]);
    expect(screen.getAllByText("Load 1042 is ready to bill")).toHaveLength(2);
    expect(screen.getAllByText("Fri 12/4 9:00 AM")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Mark read" })).toHaveLength(1);
  });

  it("shows only what the server listed: a row the inbox hid is not drawn", () => {
    render(<InboxList items={[item()]} />);
    expect(screen.queryByText("Late risk")).toBeNull();
  });

  it("mark read and mark all read call the actions and refresh", async () => {
    render(<InboxList items={[item()]} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Mark read" })));
    expect(markNotificationsRead).toHaveBeenCalledWith(["n1"]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Mark all read" })));
    expect(markAllNotificationsRead).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("empty: says nothing needs attention", () => {
    render(<InboxList items={[]} />);
    expect(screen.getByText("Nothing needs attention")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark all read" })).toBeNull();
  });
});
