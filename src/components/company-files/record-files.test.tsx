import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/lib/auth/session";

const list = vi.fn();
const folders = vi.fn();
vi.mock("@/lib/company-files/queries", () => ({ listRecordCompanyFiles: (...a: unknown[]) => list(...a) }));
vi.mock("@/lib/company-files/access", () => ({ folderKeysFor: (...a: unknown[]) => folders(...a) }));

import { RecordFiles } from "./record-files";

const s = { organization: { id: "room-1" }, timezone: "America/Chicago", displayTimezone: "America/Chicago" } as unknown as SessionContext;
const row = { id: "f1", folder_key: "ifta", category_name: "Returns", name: "a.pdf", note: null, document_date: null, expires_on: null, link_type: "truck", link_id: "t1", link_label: "T-1", uploaded_by_name: "Dana", size_bytes: 2048, created_at: "2026-11-14T21:54:00Z" };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("RecordFiles", () => {
  it("is hidden, and reads nothing, without a folder right", async () => {
    folders.mockReturnValue([]);
    expect(await RecordFiles({ session: s, link: { type: "truck", id: "t1" } })).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });
  it("lists the record's files with their folder, view only", async () => {
    folders.mockReturnValue(["ifta"]);
    list.mockResolvedValue([row]);
    render(<>{await RecordFiles({ session: s, link: { type: "truck", id: "t1" } })}</>);
    expect(list).toHaveBeenCalledWith("room-1", ["ifta"], { type: "truck", id: "t1" });
    expect(folders).toHaveBeenCalledWith(s, "view");
    expect(screen.getByText("IFTA · Returns")).toBeTruthy();
    expect(screen.getByRole("link", { name: "View a.pdf" }).getAttribute("href")).toBe("/files/company/f1");
    // The card is the linked record: it does not link to itself.
    expect(screen.queryByRole("link", { name: "Truck T-1" })).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("says when there are none", async () => {
    folders.mockReturnValue(["ifta"]);
    list.mockResolvedValue([]);
    render(<>{await RecordFiles({ session: s, link: { type: "load", id: "l1" } })}</>);
    expect(screen.getByText("No company files yet")).toBeTruthy();
  });
});
