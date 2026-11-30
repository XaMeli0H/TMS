// Stream P, P-5: the phone hint gives the same example as the refusal.
import { render, screen } from "@testing-library/react";
import { errorMessage } from "@/lib/errors/messages";
import { DriverForm } from "./driver-form";

vi.mock("@/lib/actions/drivers", () => ({ saveDriver: vi.fn(async () => ({})) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

beforeAll(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

describe("DriverForm", () => {
  it("hints the phone format with the refusal's example", () => {
    render(<DriverForm row={null} closeHref="/drivers" teams={[]} members={[]} />);
    expect(screen.getByText("US number, like 312-555-0100")).toBeTruthy();
    expect(screen.queryByText(/10-digit/)).toBeNull();
    expect(errorMessage("invalid_phone")).toContain("312-555-0100");
  });

  it("names the fleet manager field Dispatcher (dispatchers Task 6)", () => {
    render(<DriverForm row={null} closeHref="/drivers" teams={[]} members={[{ value: "M-1", label: "Dana Kowal" }]} />);
    expect(screen.getByLabelText("Dispatcher")).toBeTruthy();
    expect(screen.queryByText("Fleet manager")).toBeNull();
  });
});
