import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { LoadEventView } from "@/types/database";

vi.mock("@/lib/actions/loads", () => ({ advanceLoad: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { advanceLoad } from "@/lib/actions/loads";
import { LoadHistory } from "./load-history";
import { NextStepButton } from "./next-step-button";
import { dateTimeValue, setDateTime } from "@/components/ui/date-time-field.testing";

const ROOM = "11111111-1111-4111-8111-111111111111";
const LOAD = "55555555-5555-4555-8555-555555555555";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);

const click = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};

describe("decision 12: the one-click step asks when it is too fast for the leg", () => {
  it("the question with now in the stop's zone; Save posts the time with confirm_time=1; Cancel closes it", async () => {
    const posted: Record<string, string>[] = [];
    vi.mocked(advanceLoad).mockImplementation(async (_p, form: FormData) => {
      const v = Object.fromEntries([...form.entries()].map(([k, x]) => [k, String(x)]));
      posted.push(v);
      return posted.length === 1 ? { fieldErrors: { at_local: "step_too_fast" }, values: { ...v, too_fast: "12;380;Prairie Foods DC", at_zone: "America/Denver" } } : { fieldErrors: { at_local: "time_in_future" }, values: v };
    });
    render(
      <RoomScope roomId={ROOM}>
        <NextStepButton loadId={LOAD} updatedAt="2026-11-16T15:00:00Z" label="Arrived at receiver" returnTo={`/loads?id=${LOAD}`} />
      </RoomScope>,
    );
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Arrived at receiver" }).closest("form") as HTMLFormElement);
    });
    const dialog = screen.getByRole("dialog", { name: "Confirm the time" });
    expect(dialog).toHaveTextContent("This is 12 min after the departure from Prairie Foods DC for a 380-mile leg. Use the real time?");
    expect(dateTimeValue(screen.getByLabelText(/^Time \(/))).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    // No refusal under the button: it is a question.
    expect(screen.queryByRole("alert")).toBeNull();
    setDateTime(screen.getByLabelText(/^Time \(/), "2026-11-16T09:30");
    await click("Save with this time");
    expect(posted[1]).toMatchObject({ confirm_time: "1", at_local: "2026-11-16T09:30", at_tz: "America/Denver", id: LOAD });
    // A refusal of the confirmed time stays in the question, with the typed time.
    expect(screen.getByRole("dialog", { name: "Confirm the time" })).toHaveTextContent("This time is in the future.");
    expect(dateTimeValue(screen.getByLabelText(/^Time \(/))).toBe("2026-11-16T09:30");
    await click("Cancel");
    expect(screen.queryByRole("dialog", { name: "Confirm the time" })).toBeNull();
  });

  it("the history says (time confirmed) on a confirmed step only", () => {
    const e = (id: string, time_confirmed: boolean | null): LoadEventView => ({
      id, organization_id: ROOM, load_id: LOAD, field: "status", from_status: "en_route_to_receiver", to_status: "at_receiver", stop_id: null,
      occurred_at: "2026-11-16T15:00:00Z", recorded_at: "2026-11-16T15:00:00Z", actor_id: null, source: "manual", note: null, created_at: "2026-11-16T15:00:00Z", actor_name: "Luis Ortega", time_confirmed,
    });
    const { container } = render(<LoadHistory events={[e("a", true), e("b", null)]} stops={[]} tz="America/Chicago" />);
    const items = container.querySelectorAll("li");
    expect(items[0]).toHaveTextContent("(time confirmed)");
    expect(items[1]).not.toHaveTextContent("(time confirmed)");
  });
});
