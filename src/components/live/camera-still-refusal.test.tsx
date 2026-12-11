// The unit card's "Camera" section when the provider refuses a requested photo: the card says
// why and offers the button again at once. Beside unit-card.test.tsx, which covers the rest.
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { CameraPanel, type CameraPanelProps } from "./camera-still";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }) }));
const requestPhoto = vi.fn();
const refreshPhoto = vi.fn();
vi.mock("@/lib/actions/truck-photo", () => ({
  requestTruckPhotoAction: (...a: unknown[]) => requestPhoto(...a),
  refreshTruckPhotoAction: (...a: unknown[]) => refreshPhoto(...a),
}));

const NOW = new Date("2026-12-11T15:05:00Z");
const at = (minAgo: number) => new Date(NOW.getTime() - minAgo * 60000).toISOString();
const NO_FOOTAGE = "Samsara has no camera footage for that moment. The camera may have been off. Try again when the truck is running.";
const UPLOAD_FAILED = "Samsara could not get the photo from the camera. Try again.";

const panel = (o: Partial<CameraPanelProps> = {}) => (
  <CameraPanel truckId="T1" still={null} samsara={null} canRequest dispatchEdit requestedAt={null} nowMs={NOW.getTime()} {...o} />
);
const button = () => screen.getByRole("button", { name: "Request new photo" });
const beat = async (ms = 20_000) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

beforeEach(() => {
  refresh.mockClear();
  requestPhoto.mockReset();
  refreshPhoto.mockReset();
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("CameraPanel: a refused photo request", () => {
  it("says why, frees the button at once, stops checking and reloads the card", async () => {
    refreshPhoto.mockResolvedValue({ state: "no_footage" });
    render(panel({ requestedAt: at(2) }));
    expect(screen.getByText("Photo requested · 2 min")).toBeInTheDocument();
    expect(button()).toBeDisabled();
    await beat();
    // The card's reading still names the request (the reload has not come back), yet the button is free.
    expect(screen.getByRole("status")).toHaveTextContent(NO_FOOTAGE);
    expect(screen.queryByText(/^Photo requested/)).toBeNull();
    expect(button()).toBeEnabled();
    expect(refresh).toHaveBeenCalledTimes(1);
    await beat(5 * 60_000);
    expect(refreshPhoto).toHaveBeenCalledTimes(1);
  });

  it("a failed upload has its own words, and the reason stays after the reload", async () => {
    refreshPhoto.mockResolvedValue({ state: "upload_failed" });
    const a = render(panel({ requestedAt: at(2) }));
    await beat();
    expect(screen.getByRole("status")).toHaveTextContent(UPLOAD_FAILED);
    a.rerender(panel({ requestedAt: null }));
    expect(screen.getByRole("status")).toHaveTextContent(UPLOAD_FAILED);
    expect(button()).toBeEnabled();
    expect(screen.queryByText("No photo yet. The truck may be offline.")).toBeNull();
  });

  it("an image that is not newer than the one shown is told, and the button is free", async () => {
    refreshPhoto.mockResolvedValue({ state: "no_newer" });
    render(panel({ requestedAt: at(2) }));
    await beat();
    expect(screen.getByRole("status")).toHaveTextContent("Samsara has no newer photo than this one. The camera may be off.");
    expect(button()).toBeEnabled();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a request made on this card and refused is told the same way", async () => {
    requestPhoto.mockResolvedValue({ ok: true });
    refreshPhoto.mockResolvedValue({ state: "no_footage" });
    render(panel());
    await act(async () => {
      fireEvent.click(button());
    });
    expect(screen.getByText(/^Photo requested/)).toBeInTheDocument();
    await beat();
    expect(screen.getByRole("status")).toHaveTextContent(NO_FOOTAGE);
    expect(button()).toBeEnabled();
  });

  it("asking again clears the reason and waits for the new request", async () => {
    refreshPhoto.mockResolvedValueOnce({ state: "no_footage" }).mockResolvedValue({ state: "pending" });
    requestPhoto.mockResolvedValue({ ok: true });
    const a = render(panel({ requestedAt: at(2) }));
    await beat();
    expect(screen.getByRole("status")).toBeInTheDocument();
    // Pressed before the reload came back: the card still reads the refused request.
    await act(async () => {
      fireEvent.click(button());
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText(/^Photo requested/)).toBeInTheDocument();
    expect(button()).toBeDisabled();
    // The reload brings the new open request: still waiting, and it is checked again.
    a.rerender(panel({ requestedAt: at(0) }));
    expect(screen.getByText(/^Photo requested/)).toBeInTheDocument();
    expect(button()).toBeDisabled();
    await beat();
    expect(refreshPhoto).toHaveBeenCalledTimes(2);
  });

  it("the photo coming in shows no reason", async () => {
    refreshPhoto.mockResolvedValue({ state: "fulfilled" });
    render(panel({ requestedAt: at(2) }));
    await beat();
    expect(screen.queryByRole("status")).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
