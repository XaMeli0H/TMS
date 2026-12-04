import { filesHref, parseFilesView } from "./url";

const ID = "55555555-5555-4555-8555-555555555555";

describe("parseFilesView", () => {
  it("keeps a visible folder and drops one the person cannot see", () => {
    expect(parseFilesView({ folder: "ifta", category: ID.toUpperCase(), q: " a ", page: "2", order: "1" }, ["ifta"])).toEqual({ folder: "ifta", category: ID, q: "a", page: 2, order: true });
    expect(parseFilesView({ folder: "factoring", category: ID }, ["ifta"])).toEqual({ folder: null, category: null, q: "", page: 1, order: false });
  });
  it("reads odd values as none", () => {
    expect(parseFilesView({ folder: ["ifta"], category: "x", page: "-1", q: ["a"] }, ["ifta"])).toEqual({ folder: null, category: null, q: "", page: 1, order: false });
  });
});

it("filesHref leaves defaults out", () => {
  expect(filesHref({ folder: null, category: null, q: "", page: 1, order: false })).toBe("/files");
  expect(filesHref({ folder: "ifta", category: ID, q: "a b", page: 2, order: true })).toBe(`/files?folder=ifta&category=${ID}&q=a+b&page=2&order=1`);
});
