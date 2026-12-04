import { render, screen } from "@testing-library/react";
import type { SessionContext } from "@/lib/auth/session";
import type { LoadCommentListRow } from "@/types/database";

const list = vi.fn();
const files = vi.fn();
vi.mock("@/lib/loads/comment-queries", () => ({ listLoadComments: (...a: unknown[]) => list(...a) }));
vi.mock("@/components/company-files/record-files", () => ({ RecordFiles: (p: unknown) => { files(p); return <p>Files block</p>; } }));
vi.mock("./load-comments", () => ({ LoadComments: (p: unknown) => <pre data-testid="comments">{JSON.stringify(p)}</pre> }));

import { loadCardExtras } from "./load-card-extras";

const NOW = new Date("2026-12-03T12:10:00Z");
const session = (o: Partial<SessionContext> = {}) =>
  ({ userId: "me", isPlatformAdmin: false, organization: { id: "room-1", enabled_modules: ["loads"] }, member: { is_owner: false, is_active: true, module_access: { loads: "edit" } }, displayTimezone: "America/Chicago", timezone: "America/Chicago", ...o }) as unknown as SessionContext;
const row = (o: Partial<LoadCommentListRow> = {}): LoadCommentListRow => ({
  id: "c1", organization_id: "room-1", load_id: "l1", body: "Hi", author_id: "me", author_name: null, edited_at: null, archived_at: null, created_at: "2026-12-03T12:00:00Z", updated_at: "v1", ...o,
});
const shown = async (s: SessionContext, load: { id: string; archived_at: string | null }, rows: LoadCommentListRow[]) => {
  list.mockResolvedValue(rows);
  const x = await loadCardExtras(s, load, NOW);
  render(<>{x.companyFiles}{x.comments}</>);
  return JSON.parse(screen.getByTestId("comments").textContent!) as { loadId: string; write: boolean; comments: Record<string, unknown>[] };
};

describe("loadCardExtras", () => {
  it("reads the active room's load and gives the author the window's buttons", async () => {
    const p = await shown(session(), { id: "l1", archived_at: null }, [row(), row({ id: "c2", author_id: "other", author_name: "Dana" })]);
    expect(list).toHaveBeenCalledWith("room-1", "l1");
    expect(p.write).toBe(true);
    expect(p.comments[0]).toMatchObject({ author: "Unknown user", canEdit: true, canRemove: true, edited: false, updatedAt: "v1" });
    expect(p.comments[1]).toMatchObject({ author: "Dana", canEdit: false, canRemove: false });
    expect(files.mock.calls.at(-1)![0]).toMatchObject({ link: { type: "load", id: "l1" } });
  });
  it("an owner may remove any comment, at any time", async () => {
    const s = session({ member: { is_owner: true, is_active: true, module_access: {} } as unknown as SessionContext["member"] });
    const p = await shown(s, { id: "l1", archived_at: null }, [row({ author_id: "other", created_at: "2026-01-01T00:00:00Z" })]);
    expect(p.comments[0]).toMatchObject({ canEdit: false, canRemove: true });
  });
  it("no writing with loads view only, nor on an archived load", async () => {
    const view = session({ member: { is_owner: false, is_active: true, module_access: { loads: "view" } } as unknown as SessionContext["member"] });
    expect((await shown(view, { id: "l1", archived_at: null }, [])).write).toBe(false);
    document.body.innerHTML = "";
    expect((await shown(session(), { id: "l1", archived_at: "2026-12-01T00:00:00Z" }, [])).write).toBe(false);
  });
});
