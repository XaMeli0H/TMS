import { act, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/push", () => ({
  savePushSubscription: vi.fn(async () => ({ ok: true })),
  removePushSubscription: vi.fn(async () => ({ ok: true })),
  sendTestPush: vi.fn(async () => ({ ok: true })),
  saveNotificationSettings: vi.fn(async () => ({ ok: true })),
}));

import { saveNotificationSettings } from "@/lib/actions/push";
import { PushSettings } from "./push-settings";

const KINDS = [
  { kind: "late_risk", label: "Late risk" },
  { kind: "pod_missing", label: "POD missing" },
];

describe("PushSettings", () => {
  it("shows the iPhone note and a switch per kind", () => {
    render(<PushSettings publicKey="BPk" muted={["pod_missing"]} pushEnabled kinds={KINDS} />);
    expect(screen.getByText("On iPhone, add TMS to the home screen first")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Late risk" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "POD missing" })).not.toBeChecked();
  });

  it("says push is not set up without a key, and still offers the kind switches", () => {
    render(<PushSettings publicKey={null} muted={[]} pushEnabled={false} kinds={KINDS} />);
    expect(screen.getByText("Push is not set up")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send a test" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Late risk" })).toBeInTheDocument();
  });

  it("turning a kind off saves the muted list", async () => {
    render(<PushSettings publicKey="BPk" muted={[]} pushEnabled kinds={KINDS} />);
    await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: "Late risk" })));
    expect(saveNotificationSettings).toHaveBeenCalledWith(["late_risk"], true);
  });
});
