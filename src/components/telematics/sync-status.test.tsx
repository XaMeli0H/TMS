// Fix wave C-5: a failed sync is stated once on the page, in the status line;
// the message under "Sync now" does not repeat its sentence.
import { act, fireEvent, render, screen } from "@testing-library/react";

const sync = vi.fn();
vi.mock("@/lib/actions/telematics", () => ({ syncTelematicsNow: (...a: unknown[]) => sync(...a) }));

import { SyncStatus } from "./sync-status";

const SENTENCE = "Samsara is not answering. The next sync will try again.";

async function press() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
  });
}

describe("SyncStatus", () => {
  it("a run that failed on the provider says only that it failed; the status line carries the reason", async () => {
    sync.mockResolvedValue({ result: { ok: false, positions: 0, clocks: 0, code: "unavailable" } });
    render(<SyncStatus tone="bad" text={`Last sync failed: ${SENTENCE}`} canEdit />);
    await press();
    expect((await screen.findByRole("alert")).textContent).toBe("Sync failed.");
    expect(document.body.textContent?.split(SENTENCE)).toHaveLength(2);
  });

  it("a run that lost its claim keeps its own sentence (it is not stored as the last error); a good run its counts", async () => {
    sync.mockResolvedValue({ result: { ok: false, positions: 0, clocks: 0, code: "stale_claim" } });
    const { unmount } = render(<SyncStatus tone="ok" text="Last sync Sat 11/14 12:00" canEdit />);
    await press();
    expect((await screen.findByRole("alert")).textContent).toMatch(/^The settings changed while this sync ran/);
    unmount();
    sync.mockResolvedValue({ result: { ok: true, positions: 3, clocks: 2 } });
    render(<SyncStatus tone="ok" text="Last sync Sat 11/14 12:00" canEdit />);
    await press();
    expect((await screen.findByRole("status")).textContent).toBe("Synced: 3 truck positions, 2 driver clocks.");
  });
});
