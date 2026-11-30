import { cleanup, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";

const redirect = vi.fn((href: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${href};307;` });
});
vi.mock("next/navigation", () => ({ redirect: (h: string) => redirect(h), unstable_rethrow: vi.fn() }));
const requireSession = vi.fn();
vi.mock("@/lib/auth/guards", () => ({ requireSession: () => requireSession() }));
/** The reader's admin right: none, view or edit. */
let admin: "none" | "view" | "edit" = "none";
vi.mock("@/lib/auth/session", () => ({
  hasModuleAccess: (_s: unknown, m: string, level: "view" | "edit" = "view") => m === "admin" && (level === "view" ? admin !== "none" : admin === "edit"),
}));
vi.mock("./company-form", () => ({ CompanyForm: (p: { readOnly: boolean }) => <div data-testid="form" data-readonly={String(p.readOnly)} /> }));
const filesSection = vi.fn<(p: unknown) => React.ReactNode>(() => <div>files</div>);
vi.mock("@/components/files/files-section", () => ({ FilesSection: (p: unknown) => filesSection(p) }));
const auditFeed = vi.fn<(p: unknown) => React.ReactNode>(() => <div>changes</div>);
vi.mock("@/components/masterdata/audit-feed", () => ({ AuditFeed: (p: unknown) => auditFeed(p) }));

import CompanyPage from "./page";
import { SETTINGS_SECTIONS } from "../sections";

const ROOM = "99999999-9999-4999-8999-999999999999";
const session = { organization: { id: ROOM, name: "Acme", timezone: "America/Chicago", updated_at: "t" }, displayTimezone: "America/Chicago" };

afterEach(cleanup);
beforeEach(() => {
  filesSection.mockClear();
  auditFeed.mockClear();
  requireSession.mockReset().mockResolvedValue(session);
});

describe("Settings > Company", () => {
  it("renders for a member without admin: read-only form, files listed, no upload rights, no change history", async () => {
    admin = "none";
    render(<RoomScope roomId={ROOM}>{await CompanyPage()}</RoomScope>);
    expect(screen.getByTestId("form").getAttribute("data-readonly")).toBe("true");
    expect(filesSection).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ROOM, owner: { type: "company", id: ROOM }, canEdit: false }));
    expect(auditFeed).not.toHaveBeenCalled();
  });

  it("with admin edit the form is editable and files can be added", async () => {
    admin = "edit";
    render(<RoomScope roomId={ROOM}>{await CompanyPage()}</RoomScope>);
    expect(screen.getByTestId("form").getAttribute("data-readonly")).toBe("false");
    expect(filesSection).toHaveBeenCalledWith(expect.objectContaining({ canEdit: true }));
  });

  it("with admin view the room's change history follows the files: who added or removed company papers", async () => {
    for (const level of ["view", "edit"] as const) {
      admin = level;
      auditFeed.mockClear();
      const { container, unmount } = render(<RoomScope roomId={ROOM}>{await CompanyPage()}</RoomScope>);
      expect(auditFeed).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ROOM, entityType: "organization", entityId: ROOM, tz: "America/Chicago" }));
      expect(container.textContent).toMatch(/files.*changes/);
      unmount();
    }
    expect(filesSection).toHaveBeenLastCalledWith(expect.objectContaining({ canEdit: true }));
  });

  it("without a room it goes to Profile, which needs none", async () => {
    requireSession.mockResolvedValue({ organization: null });
    await expect(CompanyPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith("/settings/profile");
  });

  it("is no longer marked admin-only", () => {
    expect(SETTINGS_SECTIONS.find((x) => x.key === "company")?.admin).toBe(false);
  });
});
