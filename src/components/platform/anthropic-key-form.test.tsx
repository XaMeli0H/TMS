import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/platform-settings", () => ({
  saveAnthropicKey: vi.fn(async () => ({ done: "set" })),
  removeAnthropicKey: vi.fn(async () => ({ done: "removed" })),
}));

import { AnthropicKeyForm } from "./anthropic-key-form";

afterEach(cleanup);

describe("AnthropicKeyForm", () => {
  it("says what the last action did (final review, I6)", async () => {
    render(<AnthropicKeyForm isSet />);
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(await screen.findByText("Key saved")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Key removed")).toBeInTheDocument();
    expect(screen.queryByText("Key saved")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(await screen.findByText("Key saved")).toBeInTheDocument();
  });
});
