import { render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { DetailCtx } from "@/components/masterdata/master-list-page";
import type { AccidentListRow } from "@/types/database";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/actions/safety", () => ({ reopenAccident: vi.fn(), setAccidentArchived: vi.fn(), setAccidentStatus: vi.fn(), closeAccident: vi.fn() }));
vi.mock("@/lib/safety/queries", () => ({ getAccident: vi.fn(), listCrewOptions: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSessionContext: vi.fn() }));
const filesSection = vi.fn<(p: { owner: { type: string; id: string }; canEdit: boolean }) => null>(() => null);
vi.mock("@/components/files/files-section", () => ({ FilesSection: (p: { owner: { type: string; id: string }; canEdit: boolean }) => filesSection(p) }));
vi.mock("@/components/masterdata/audit-feed", () => ({ AuditFeed: () => null }));
vi.mock("@/components/shell/detail-panel", () => ({
  DetailPanel: ({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) => (
    <div>
      {children}
      <footer>{footer}</footer>
    </div>
  ),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));
const closeDialog = vi.fn<(p: { returnTo: string; closeHref: string }) => null>(() => null);
vi.mock("./close-accident-dialog", () => ({ CloseAccidentDialog: (p: { returnTo: string; closeHref: string }) => closeDialog(p) }));

import { withParams } from "@/lib/shell/params";
import { getAccident } from "@/lib/safety/queries";
import { renderAccidentDetail } from "./accident-detail";

const base = {
  id: "a1",
  organization_id: "o",
  occurred_at: "2026-11-03T15:00:00Z",
  created_at: "2026-11-03T16:00:00Z",
  updated_at: "2026-11-12T15:00:00Z",
  status_changed_at: "2026-11-12T15:00:00Z",
  status: "waiting_insurance",
  closed_at: null,
  closing_note: null,
  archived_at: null,
  severity: "minor",
  description: "x",
  notes: null,
  city: null,
  state: null,
  preventable: "undetermined",
  injuries: 0,
  fatalities: 0,
  damage_estimate_cents: null,
  dot_recordable: false,
  tow_away: false,
  citation_issued: false,
  driver_id: null,
  truck_id: null,
  trailer_id: null,
  load_id: null,
} as unknown as AccidentListRow;

const ctx = (canEdit: boolean): DetailCtx => ({
  organizationId: "o",
  canEdit,
  tz: "America/Chicago",
  displayTz: "America/Chicago",
  today: "2026-11-15",
  closeHref: "/safety/accidents",
  searchParams: {},
  href: (p) => `/safety/accidents?${Object.keys(p).join(",")}`,
});

async function show(row: AccidentListRow, canEdit: boolean) {
  vi.mocked(getAccident).mockResolvedValue(row);
  render(<RoomScope roomId="99999999-9999-4999-8999-999999999999">{await renderAccidentDetail("a1", ctx(canEdit))}</RoomScope>);
}

describe("accident card", () => {
  it("says how long it has been open and in its status, with the status form, Edit and Close", async () => {
    await show(base, true);
    expect(screen.getByText("Open 12 days · Waiting on insurance for 3 days")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change status" })).toBeTruthy();
    expect(screen.getByText("Edit")).toBeTruthy();
    expect(screen.getByText("Close accident")).toBeTruthy();
  });

  it("a closed case says how long it took, and offers Reopen instead", async () => {
    await show({ ...base, status: "closed", closed_at: "2026-11-18T15:00:00Z" } as AccidentListRow, true);
    expect(screen.getByText("Closed after 15 days")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change status" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reopen" })).toBeTruthy();
  });

  it("without safety edit there is no Edit and no status form", async () => {
    await show(base, false);
    expect(screen.getByText("Open 12 days · Waiting on insurance for 3 days")).toBeTruthy();
    expect(screen.queryByText("Edit")).toBeNull();
    expect(screen.queryByRole("button", { name: "Change status" })).toBeNull();
  });

  it("Close from a list filtered by status goes to the Closed tab without that filter, keeping the rest", async () => {
    const searchParams = { id: "a1", close: "1", "f.status": "waiting_insurance", q: "Joliet", sort: "-date" };
    vi.mocked(getAccident).mockResolvedValue(base);
    render(
      <RoomScope roomId="99999999-9999-4999-8999-999999999999">
        {await renderAccidentDetail("a1", { ...ctx(true), searchParams, href: (p) => withParams("/safety/accidents", searchParams, p) })}
      </RoomScope>,
    );
    const { returnTo, closeHref } = closeDialog.mock.calls.at(-1)![0];
    const back = new URL(returnTo, "http://tms.test");
    expect(back.pathname).toBe("/safety/accidents");
    expect(back.searchParams.get("tab")).toBe("closed");
    expect(back.searchParams.get("id")).toBe("a1");
    expect(back.searchParams.has("f.status")).toBe(false);
    expect(back.searchParams.has("close")).toBe(false);
    expect([back.searchParams.get("q"), back.searchParams.get("sort")]).toEqual(["Joliet", "-date"]);
    // Cancel stays on the filtered list it came from.
    expect(new URL(closeHref, "http://tms.test").searchParams.get("f.status")).toBe("waiting_insurance");
  });

  it("the Files section follows edit rights; a closed case still takes files, an archived one does not", async () => {
    const lastProps = () => filesSection.mock.calls.at(-1)![0];
    await show(base, true);
    expect(lastProps()).toMatchObject({ owner: { type: "accident", id: "a1" }, canEdit: true });
    await show({ ...base, status: "closed", closed_at: "2026-11-18T15:00:00Z" } as AccidentListRow, true);
    expect(lastProps().canEdit).toBe(true);
    await show({ ...base, archived_at: "2026-11-20T15:00:00Z" } as AccidentListRow, true);
    expect(lastProps().canEdit).toBe(false);
    await show(base, false);
    expect(lastProps().canEdit).toBe(false);
  });
});
