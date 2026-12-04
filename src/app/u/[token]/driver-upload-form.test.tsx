import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const putCalls: { url: string; type: string; name: string }[] = [];
let putOk = true;
vi.mock("@/components/loads/upload-put", () => ({
  putFile: vi.fn(async (url: string, file: File, type: string, onProgress: (p: number) => void) => {
    putCalls.push({ url, type, name: file.name });
    onProgress(50);
    onProgress(100);
    return putOk;
  }),
}));

import { DriverUploadForm, LINK_INACTIVE } from "./driver-upload-form";

const TOKEN = "A".repeat(43);
type Answer = { status: number; body: unknown };
let answers: ((url: string, body: Record<string, unknown>) => Answer)[] = [];
const posts: { url: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  putCalls.length = 0;
  posts.length = 0;
  putOk = true;
  answers = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      posts.push({ url, body });
      expect(init.referrerPolicy).toBe("no-referrer");
      const next = answers.shift() ?? ((u: string) => (u.endsWith("/start") ? { status: 200, body: { upload: { url: "http://storage.test/up?token=jwt", file: "77777777-7777-4777-8777-777777777777.pdf", contentType: "application/pdf" } } } : { status: 200, body: { received: true } }));
      const a = next(url, body);
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pdf = (name: string, size = 2048) => new File([new Uint8Array(size)], name, { type: "application/pdf" });
function choose(files: File[]) {
  fireEvent.change(screen.getByLabelText("Files"), { target: { files } });
}
async function send() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
  });
}

describe("DriverUploadForm", () => {
  it("offers the five driver kinds and a multi-file input with the allowed types", () => {
    render(<DriverUploadForm token={TOKEN} />);
    expect(screen.getAllByRole("radio").map((r) => (r as HTMLInputElement).value)).toEqual(["bol", "pod", "lumper_receipt", "permit", "other"]);
    const input = screen.getByLabelText("Files") as HTMLInputElement;
    expect(input.multiple).toBe(true);
    expect(input.accept).toContain("image/jpeg");
    expect(input.accept).toContain("application/pdf");
  });

  it("asks for a kind and for a file before sending anything", async () => {
    render(<DriverUploadForm token={TOKEN} />);
    await send();
    expect(screen.getByRole("alert").textContent).toBe("Choose what you are sending.");
    fireEvent.click(screen.getByLabelText("POD"));
    await send();
    expect(screen.getByRole("alert").textContent).toBe("Choose a file or take a photo.");
    expect(posts).toEqual([]);
  });

  it("sends each file through start, the storage PUT and confirm, then says Received", async () => {
    render(<DriverUploadForm token={TOKEN} />);
    fireEvent.click(screen.getByLabelText("BOL"));
    choose([pdf("bol-1.pdf"), pdf("bol-2.pdf")]);
    await send();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Received" })).toBeTruthy());
    expect(screen.getByText("All 2 files reached the office.")).toBeTruthy();
    expect(posts.map((p) => p.url)).toEqual([`/api/u/${TOKEN}/start`, `/api/u/${TOKEN}/confirm`, `/api/u/${TOKEN}/start`, `/api/u/${TOKEN}/confirm`]);
    expect(posts[0].body).toEqual({ kind: "bol", name: "bol-1.pdf", size: 2048 });
    expect(posts[1].body).toEqual({ kind: "bol", name: "bol-1.pdf", file: "77777777-7777-4777-8777-777777777777.pdf" });
    expect(putCalls.map((c) => [c.url, c.type, c.name])).toEqual([
      ["http://storage.test/up?token=jwt", "application/pdf", "bol-1.pdf"],
      ["http://storage.test/up?token=jwt", "application/pdf", "bol-2.pdf"],
    ]);
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["bol-1.pdfReceived", "bol-2.pdfReceived"]);
    expect(screen.getByRole("button", { name: "Send more" })).toBeTruthy();
  });

  it("shows each file's own refusal and goes on with the next", async () => {
    answers = [() => ({ status: 422, body: { error: "file_type_mismatch" } })];
    render(<DriverUploadForm token={TOKEN} />);
    fireEvent.click(screen.getByLabelText("Other"));
    choose([pdf("odd.pdf"), pdf("fine.pdf")]);
    await send();
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy());
    const [first, second] = screen.getAllByRole("listitem");
    expect(first.textContent).toContain("Not sent");
    expect(first.textContent).toContain("This file's contents do not match its name.");
    expect(second.textContent).toContain("Received");
    expect(screen.queryByRole("heading", { name: "Received" })).toBeNull();
  });

  it("refuses a file over 25 MB or of another type without calling the server", async () => {
    render(<DriverUploadForm token={TOKEN} />);
    fireEvent.click(screen.getByLabelText("POD"));
    choose([pdf("huge.pdf", 26 * 1024 * 1024), new File(["x"], "page.html", { type: "text/html" })]);
    await send();
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy());
    expect(screen.getByText("This file is over 25 MB.")).toBeTruthy();
    expect(screen.getByText("Upload a PDF, JPEG, PNG, HEIC or TIFF file.")).toBeTruthy();
    expect(posts).toEqual([]);
  });

  it("a failed storage upload is that file's failure", async () => {
    putOk = false;
    render(<DriverUploadForm token={TOKEN} />);
    fireEvent.click(screen.getByLabelText("POD"));
    choose([pdf("pod.pdf")]);
    await send();
    await waitFor(() => expect(screen.getByText("The upload failed. Check your connection and try again.")).toBeTruthy());
    expect(posts.map((p) => p.url)).toEqual([`/api/u/${TOKEN}/start`]);
  });

  it("a dead link at any step turns the page into the one sentence", async () => {
    answers = [() => ({ status: 404, body: { error: "link_inactive" } })];
    render(<DriverUploadForm token={TOKEN} />);
    fireEvent.click(screen.getByLabelText("POD"));
    choose([pdf("a.pdf"), pdf("b.pdf")]);
    await send();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(LINK_INACTIVE));
    expect(LINK_INACTIVE).toBe("This link is no longer active. Ask your dispatcher for a new one.");
    expect(screen.queryByRole("button")).toBeNull();
    expect(posts.length).toBe(1);
  });

  it("a link that fills mid-batch keeps the list of what arrived and says the rest were not taken (review ruling 4)", async () => {
    const ok = (u: string): Answer =>
      u.endsWith("/start")
        ? { status: 200, body: { upload: { url: "http://storage.test/up?token=jwt", file: "77777777-7777-4777-8777-777777777777.pdf", contentType: "application/pdf" } } }
        : { status: 200, body: { received: true } };
    answers = [ok, ok, () => ({ status: 404, body: { error: "link_inactive" } })];
    render(<DriverUploadForm token={TOKEN} />);
    fireEvent.click(screen.getByLabelText("POD"));
    choose([pdf("a.pdf"), pdf("b.pdf"), pdf("c.pdf")]);
    await send();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(LINK_INACTIVE));
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["a.pdfReceived", "b.pdfNot sent", "c.pdfNot sent"]);
    expect(screen.getByRole("alert").textContent).toContain("Files marked Not sent did not reach the office.");
    expect(screen.queryByRole("heading", { name: "Received" })).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(posts.length).toBe(3);
  });

  it("an answer that is not ours (a proxy's page) is a failed upload, never shown raw", async () => {
    answers = [() => ({ status: 502, body: { error: "<html>Bad gateway</html>" } })];
    render(<DriverUploadForm token={TOKEN} />);
    fireEvent.click(screen.getByLabelText("POD"));
    choose([pdf("a.pdf")]);
    await send();
    await waitFor(() => expect(screen.getByText("The upload failed. Check your connection and try again.")).toBeTruthy());
    expect(document.body.textContent).not.toContain("Bad gateway");
  });
});
