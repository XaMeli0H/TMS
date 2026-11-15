import { cleanup, render, screen } from "@testing-library/react";

const page = vi.fn();
vi.mock("@/lib/documents/driver-upload", () => ({ driverPage: (...a: unknown[]) => page(...a) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "198.51.100.9" }) }));
vi.mock("@/components/loads/upload-put", () => ({ putFile: vi.fn() }));

import DriverUploadPage, { metadata } from "./page";

const TOKEN = "A".repeat(43);
const show = async () => render(await DriverUploadPage({ params: Promise.resolve({ token: TOKEN }) }));

afterEach(cleanup);

describe("/u/[token]", () => {
  it("is never indexed and sends no referrer", () => {
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
    expect(metadata.referrer).toBe("no-referrer");
  });

  it("asks driverPage with the path's token and the visitor's IP key", async () => {
    page.mockResolvedValue({ ok: false, code: "link_inactive" });
    await show();
    expect(page).toHaveBeenCalledWith(TOKEN, "198.51.100.9");
  });

  it("a live link shows the carrier, the load number and the two cities, then the form", async () => {
    page.mockResolvedValue({ ok: true, view: { carrier: "Prairie Line Freight", loadNumber: "L-2611-0042", pickup: "Peoria, IL", delivery: "Omaha, NE" } });
    await show();
    expect(screen.getByText("Prairie Line Freight")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Load L-2611-0042" })).toBeTruthy();
    expect(screen.getByText("Peoria, IL to Omaha, NE")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("a dead link is the one sentence and nothing else", async () => {
    page.mockResolvedValue({ ok: false, code: "link_inactive" });
    const { container } = await show();
    expect(container.textContent).toBe("This link is no longer active. Ask your dispatcher for a new one.");
  });

  it("the limiter and an outage have their own sentences", async () => {
    page.mockResolvedValue({ ok: false, code: "upload_rate_limited" });
    const a = await show();
    expect(a.container.textContent).toBe("Too many uploads from here. Wait 15 minutes and try again.");
    cleanup();
    page.mockResolvedValue({ ok: false, code: "upload_unavailable" });
    const b = await show();
    expect(b.container.textContent).toBe("Uploads are not working right now. Try again in a few minutes.");
  });
});
