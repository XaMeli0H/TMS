import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { ComboOption } from "@/components/ui/combobox";

vi.mock("@/lib/actions/loads", () => ({ assignLoad: vi.fn(async () => ({})) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { AssignDialog, followUnit, initialCrew, type AssignDialogProps } from "./assign-dialog";

const ROOM_ID = "11111111-1111-4111-8111-111111111111";
const LOAD_ID = "55555555-5555-4555-8555-555555555555";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);

const T_BAD: ComboOption = { value: "t1", label: "1031", detail: "Angela Ruiz", blocked: "Can't assign: annual inspection expired" };
const T_OK: ComboOption = { value: "t2", label: "1032" };
const R_BAD: ComboOption = { value: "r1", label: "53-07 · in repair", blocked: "Can't assign: registration expired" };
const R_OK: ComboOption = { value: "r2", label: "53-08" };

const PROPS: AssignDialogProps = {
  loadId: LOAD_ID,
  loadNumber: "2611-00005",
  updatedAt: "2026-11-11T20:10:00Z",
  closeHref: "/planner",
  returnTo: "/planner?id=x&assign=1",
  drivers: [
    { option: { value: "d1", label: "Angela Ruiz" }, truck_id: "t1", trailer_id: "r2" },
    { option: { value: "d2", label: "Curtis Pell" }, truck_id: "t2", trailer_id: "r1" },
  ],
  trucks: [T_BAD, T_OK],
  trailers: [R_BAD, R_OK],
  coDrivers: [
    { value: "d1", label: "Angela Ruiz" },
    { value: "d2", label: "Curtis Pell" },
  ],
  current: { driver: null, coDriver: null, truck: null, trailer: null },
};

describe("followUnit (OPS-1)", () => {
  it("fills in a unit the server takes", () => {
    expect(followUnit("truck", "t2", PROPS.trucks)).toEqual({ option: T_OK, hint: null });
  });
  it("leaves a blocked unit out, with a hint naming it and why", () => {
    expect(followUnit("truck", "t1", PROPS.trucks)).toEqual({ option: null, hint: "Truck 1031 can't be assigned: annual inspection expired. Choose another truck." });
    expect(followUnit("trailer", "r1", PROPS.trailers).hint).toBe("Trailer 53-07 can't be assigned: registration expired. Choose another trailer.");
  });
});

describe("initialCrew (OPS-1)", () => {
  it("the preselected driver's blocked truck is not pre-filled", () => {
    const c = initialCrew({ ...PROPS, preselectedDriverId: "d1" });
    expect(c.driver?.value).toBe("d1");
    expect(c.truck).toBeNull();
    expect(c.trailer).toEqual(R_OK);
    expect(c.hints).toEqual({ truck: "Truck 1031 can't be assigned: annual inspection expired. Choose another truck.", trailer: null });
  });
  it("a blocked unit does not fall back to the load's own either", () => {
    const c = initialCrew({ ...PROPS, current: { driver: null, coDriver: null, truck: T_OK, trailer: null }, preselectedDriverId: "d1" });
    expect(c.truck).toBeNull();
  });
});

describe("AssignDialog (OPS-1)", () => {
  it("opened for a driver whose trailer is blocked: the trailer field is empty and the hint says why", () => {
    render(
      <RoomScope roomId={ROOM_ID}>
        <AssignDialog {...PROPS} preselectedDriverId="d2" />
      </RoomScope>,
    );
    expect((document.querySelector('input[name="truck_id"]') as HTMLInputElement).value).toBe("t2");
    expect((document.querySelector('input[name="trailer_id"]') as HTMLInputElement).value).toBe("");
    expect(screen.getByText("Trailer 53-07 can't be assigned: registration expired. Choose another trailer.")).toBeInTheDocument();
  });

  it("decision 11: a chosen unit on hold or in repair gets a warning line under its field; the assignment stays possible", () => {
    const onHold: ComboOption = { value: "t3", label: "1043", tone: "warn", warning: "On hold" };
    const inRepair: ComboOption = { value: "r3", label: "27733", tone: "warn", warning: "In repair: Door seal torn" };
    render(
      <RoomScope roomId={ROOM_ID}>
        <AssignDialog {...PROPS} trucks={[...PROPS.trucks, onHold]} trailers={[...PROPS.trailers, inRepair]} drivers={[{ option: { value: "d3", label: "Lena Park" }, truck_id: "t3", trailer_id: "r3" }]} preselectedDriverId="d3" />
      </RoomScope>,
    );
    expect(screen.getByText("Truck 1043: On hold")).toHaveClass("text-warn");
    expect(screen.getByText("Trailer 27733: In repair: Door seal torn")).toBeInTheDocument();
    expect((document.querySelector('input[name="truck_id"]') as HTMLInputElement).value).toBe("t3");
  });
});

describe("AssignDialog, team loads (Task 2)", () => {
  it("shows a Co-driver field that posts the load's co-driver", () => {
    render(
      <RoomScope roomId={ROOM_ID}>
        <AssignDialog {...PROPS} current={{ driver: { value: "d1", label: "Angela Ruiz" }, coDriver: { value: "d2", label: "Curtis Pell" }, truck: T_OK, trailer: null }} />
      </RoomScope>,
    );
    expect(screen.getByRole("combobox", { name: "Co-driver" })).toBeInTheDocument();
    expect((document.querySelector('input[name="co_driver_id"]') as HTMLInputElement).value).toBe("d2");
  });
});

describe("AssignDialog, team trucks (Task 5)", () => {
  /** Curtis Pell drives t2 as a team with Angela Ruiz in the co seat. */
  const team: AssignDialogProps = { ...PROPS, drivers: PROPS.drivers.map((d) => (d.option.value === "d2" ? { ...d, co_driver_id: "d1" } : d)) };
  const posted = () => (document.querySelector('input[name="co_driver_id"]') as HTMLInputElement).value;

  it("picking a team truck's driver fills the empty co-driver from the truck", () => {
    render(
      <RoomScope roomId={ROOM_ID}>
        <AssignDialog {...team} />
      </RoomScope>,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Driver" }), { target: { value: "curtis" } });
    fireEvent.click(screen.getByRole("option", { name: /Curtis Pell/ }));
    expect(posted()).toBe("d1");
  });

  it("a preselected team driver starts with the truck's co-driver", () => {
    render(
      <RoomScope roomId={ROOM_ID}>
        <AssignDialog {...team} preselectedDriverId="d2" />
      </RoomScope>,
    );
    expect(posted()).toBe("d1");
  });

  // Final review, finding 1: the load's co-driver came with the old driver's truck, so a new
  // driver brings their own (as the load form's withDriver does); keeping it paid the old team mate.
  it("the load's co-driver follows a new driver: the team truck's co seat, or none for a solo driver", () => {
    const ivy = { value: "d3", label: "Ivy Long" };
    const props = { ...team, current: { ...PROPS.current, coDriver: ivy }, coDrivers: [...PROPS.coDrivers, ivy] };
    render(
      <RoomScope roomId={ROOM_ID}>
        <AssignDialog {...props} />
      </RoomScope>,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Driver" }), { target: { value: "curtis" } });
    fireEvent.click(screen.getByRole("option", { name: /Curtis Pell/ }));
    expect(posted()).toBe("d1");
    fireEvent.change(screen.getByRole("combobox", { name: "Driver" }), { target: { value: "angela" } });
    fireEvent.click(screen.getByRole("option", { name: /Angela Ruiz/ }));
    expect(posted()).toBe("");
  });

  it("a co-driver picked by hand is kept when the driver changes", () => {
    const ivy = { value: "d3", label: "Ivy Long" };
    render(
      <RoomScope roomId={ROOM_ID}>
        <AssignDialog {...team} coDrivers={[...PROPS.coDrivers, ivy]} />
      </RoomScope>,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Co-driver" }), { target: { value: "ivy" } });
    fireEvent.click(screen.getByRole("option", { name: /Ivy Long/ }));
    fireEvent.change(screen.getByRole("combobox", { name: "Driver" }), { target: { value: "curtis" } });
    fireEvent.click(screen.getByRole("option", { name: /Curtis Pell/ }));
    expect(posted()).toBe("d3");
  });
});
