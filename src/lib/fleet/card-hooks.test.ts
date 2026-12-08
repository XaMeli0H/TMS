import { trailerCardHooks, truckCardHooks } from "./card-hooks";

const all = { trucksEdit: true, trailersView: true, driversEdit: true };

describe("truckCardHooks", () => {
  it("opens the hook dialog only with the hook right", () => {
    expect(truckCardHooks(all, false, { hook: "trailer" }).hookDialog).toBe(true);
    expect(truckCardHooks({ ...all, trucksEdit: false }, false, { hook: "trailer" }).hookDialog).toBe(false);
    expect(truckCardHooks({ ...all, trailersView: false }, false, { hook: "trailer" })).toMatchObject({ canHook: false, hookDialog: false });
    expect(truckCardHooks(all, true, { hook: "trailer" }).hookDialog).toBe(false);
    expect(truckCardHooks(all, false, { hook: "truck" }).hookDialog).toBe(false);
  });

  it("maps assign=driver and assign=co to seats, for drivers:edit on a live truck", () => {
    expect(truckCardHooks(all, false, { assign: "driver" }).seat).toBe("primary");
    expect(truckCardHooks(all, false, { assign: ["co", "driver"] }).seat).toBe("co");
    expect(truckCardHooks(all, false, { assign: "truck" }).seat).toBeNull();
    expect(truckCardHooks(all, false, {}).seat).toBeNull();
    expect(truckCardHooks({ ...all, driversEdit: false }, false, { assign: "co" })).toMatchObject({ seat: null, canAssignSeat: false });
    expect(truckCardHooks(all, true, { assign: "co" }).seat).toBeNull();
  });
});

describe("trailerCardHooks", () => {
  const a = { trucksEdit: true, driversView: true };

  it("hook to a truck needs trucks:edit and a live trailer", () => {
    expect(trailerCardHooks(a, false, { hook: "truck" })).toMatchObject({ canHook: true, hookDialog: true });
    expect(trailerCardHooks({ ...a, trucksEdit: false }, false, { hook: "truck" })).toMatchObject({ canHook: false, hookDialog: false });
    expect(trailerCardHooks(a, true, { hook: "truck" }).hookDialog).toBe(false);
    expect(trailerCardHooks(a, false, { hook: "trailer" }).hookDialog).toBe(false);
  });

  it("assign driver needs trucks:edit and drivers view", () => {
    expect(trailerCardHooks(a, false, { assign: "driver" })).toMatchObject({ canAssignDriver: true, assignDialog: true });
    expect(trailerCardHooks({ ...a, driversView: false }, false, { assign: "driver" })).toMatchObject({ canAssignDriver: false, assignDialog: false });
    expect(trailerCardHooks({ ...a, trucksEdit: false }, false, { assign: "driver" }).assignDialog).toBe(false);
    expect(trailerCardHooks(a, true, { assign: "driver" }).assignDialog).toBe(false);
    expect(trailerCardHooks(a, false, { assign: "co" }).assignDialog).toBe(false);
  });
});
