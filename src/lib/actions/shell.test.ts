// The profile action against mocked Next and Supabase: what it writes and that
// it asks Next to re-render the layout (form and sidebar show the saved name).
const revalidatePath = vi.fn();
const update = vi.fn();
const eq = vi.fn();
let updateResult: { data: { id: string }[] | null; error: { message: string } | null } = { data: [{ id: "u1" }], error: null };

vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: vi.fn(), get: vi.fn(), delete: vi.fn() }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ requireSession: async () => ({ userId: "u1", memberships: [], isPlatformAdmin: false }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      update: (row: unknown) => {
        update(row);
        return {
          eq: (...a: unknown[]) => {
            eq(...a);
            return { select: async () => updateResult };
          },
        };
      },
    }),
  }),
}));

import { latestReleaseId } from "@/lib/releases/notes";
import { markReleasesRead, updateProfile } from "./shell";

const form = (name: string) => {
  const f = new FormData();
  f.set("full_name", name);
  return f;
};

beforeEach(() => {
  revalidatePath.mockClear();
  update.mockClear();
  eq.mockClear();
  updateResult = { data: [{ id: "u1" }], error: null };
});

describe("updateProfile", () => {
  it("saves the cleaned name and revalidates the layout", async () => {
    await expect(updateProfile(undefined, form("  Bob ‮ Carter ")) ).resolves.toEqual({ saved: true });
    expect(update).toHaveBeenCalledWith({ full_name: "Bob Carter" });
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("does not revalidate when nothing was saved", async () => {
    updateResult = { data: [], error: null };
    const res = await updateProfile(undefined, form("Bob"));
    expect(res.error).toBeTruthy();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses an empty name without writing", async () => {
    expect(await updateProfile(undefined, form(" \u0000 "))).toEqual({ error: "Enter your name." });
    expect(update).not.toHaveBeenCalled();
  });
});

describe("markReleasesRead", () => {
  it("takes nothing from the client, stores the newest release id in the user's own row, and revalidates nothing", async () => {
    expect(markReleasesRead.length).toBe(0);
    await expect(markReleasesRead()).resolves.toEqual({ saved: true });
    expect(update).toHaveBeenCalledWith({ release_seen: latestReleaseId() });
    expect(eq).toHaveBeenCalledWith("id", "u1");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("says so when no row was updated", async () => {
    updateResult = { data: [], error: null };
    expect(await markReleasesRead()).toEqual({ error: "We could not save that. Try again." });
  });

  it("says so when the update fails", async () => {
    updateResult = { data: null, error: { message: "boom" } };
    expect(await markReleasesRead()).toEqual({ error: "We could not save that. Try again." });
  });
});
