import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FOLDERS, folderLabel, folderModule, isFolderKey, moveChangesReaders, orderedFolders, visibleFolders } from "./folders";
import { expiryState } from "./list";
import { companyFilePath, isCompanyFilePath } from "./paths";
import { canEditComment, canRemoveComment } from "@/lib/loads/comments";

const ORG = "11111111-1111-4111-8111-111111111111";
const FILE = "22222222-2222-4222-8222-222222222222";

describe("folders", () => {
  it("are the nine of the database, each with its module", () => {
    expect(FOLDERS.map((f) => f.key)).toEqual([
      "company_documentation", "accidents", "driver_qualification", "hours_of_service", "vehicle_maintenance", "drug_alcohol", "ifta", "accounting", "factoring",
    ]);
    const sql = readFileSync("supabase/migrations/20261203100000_0048_files_comments.sql", "utf8");
    const body = sql.slice(sql.indexOf("function public.company_folder_module("), sql.indexOf("function public.company_actor_level("));
    for (const group of ["safety", "accounting"] as const) {
      const keys = new RegExp(`in \\(([^)]*)\\) then '${group}'`).exec(body)?.[1].match(/[a-z_]+/g);
      expect(keys).toEqual(FOLDERS.filter((f) => f.module === group).map((f) => f.key));
    }
  });
  it("knows a key, its label and module", () => {
    expect(isFolderKey("ifta")).toBe(true);
    expect(isFolderKey("toString")).toBe(false);
    expect(folderModule("factoring")).toBe("accounting");
    expect(folderLabel("drug_alcohol")).toBe("Drug and alcohol");
  });
  it("shows the folders of the modules the person may view", () => {
    expect(visibleFolders((m) => m === "accounting")).toEqual(["accounting", "factoring"]);
    expect(visibleFolders(() => false)).toEqual([]);
    expect(visibleFolders(() => true)).toHaveLength(9);
  });
  it("keeps the code's order without rows and the room's order with them, safety first", () => {
    expect(orderedFolders(["ifta", "accidents", "factoring"], [])).toEqual(["accidents", "ifta", "factoring"]);
    expect(orderedFolders(["accidents", "ifta", "accounting", "factoring"], [
      { folder_key: "ifta", position: 0 }, { folder_key: "accidents", position: 1 }, { folder_key: "factoring", position: 0 }, { folder_key: "accounting", position: 1 },
    ])).toEqual(["ifta", "accidents", "factoring", "accounting"]);
  });
  it("a move between the modules changes who reads the file", () => {
    expect(moveChangesReaders("ifta", "accidents")).toBe(false);
    expect(moveChangesReaders("ifta", "factoring")).toBe(true);
  });
});

describe("expiryState", () => {
  const t = "2026-12-02";
  it.each([[null, null], ["2026-12-01", "expired"], ["2026-12-02", "soon"], ["2027-01-01", "soon"], ["2027-01-02", "ok"]] as const)("%s is %s", (d, want) => {
    expect(expiryState(d, t)).toBe(want);
  });
});

describe("companyFilePath", () => {
  it("is <org>/<uuid>.<ext> with no folder in it", () => {
    expect(companyFilePath(ORG, FILE, "pdf")).toBe(`${ORG}/${FILE}.pdf`);
    expect(isCompanyFilePath(ORG, `${ORG}/${FILE}.pdf`)).toBe(true);
    expect(isCompanyFilePath(FILE, `${ORG}/${FILE}.pdf`)).toBe(false);
    expect(isCompanyFilePath(ORG, `${ORG}/a/${FILE}.pdf`)).toBe(false);
    expect(isCompanyFilePath(ORG, `${ORG}/${FILE}.exe`)).toBe(false);
  });
});

describe("load comments", () => {
  const c = { author_id: "me", created_at: "2026-12-02T10:00:00Z", archived_at: null as string | null };
  const at = (s: string) => new Date(`2026-12-02T10:${s}Z`);
  it("the author edits for 15 minutes", () => {
    expect(canEditComment(c, "me", at("15:00"))).toBe(true);
    expect(canEditComment(c, "me", at("15:01"))).toBe(false);
    expect(canEditComment(c, "other", at("01:00"))).toBe(false);
    expect(canEditComment({ ...c, archived_at: "2026-12-02T10:01:00Z" }, "me", at("02:00"))).toBe(false);
    expect(canEditComment({ ...c, author_id: null }, "me", at("02:00"))).toBe(false);
  });
  it("an admin removes at any time, the author within the window", () => {
    expect(canRemoveComment(c, "other", true, at("59:00"))).toBe(true);
    expect(canRemoveComment(c, "me", false, at("15:01"))).toBe(false);
    expect(canRemoveComment({ ...c, archived_at: "x" }, "other", true, at("01:00"))).toBe(false);
  });
});
