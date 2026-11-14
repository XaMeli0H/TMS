import { createDriver, type SimWorld } from "./driver";
import { TelematicsError } from "./errors";
import { PROVIDERS } from "./types";

const EMPTY_WORLD: SimWorld = { trucks: [], drivers: [], loads: [], lastDrops: {} };

describe("createDriver", () => {
  it("refuses Samsara without a token", () => {
    expect(() => createDriver({ provider: "samsara", config: {} }, { token: null })).toThrow(TelematicsError);
    expect(() => createDriver({ provider: "samsara", config: {} }, { token: "   " })).toThrow(
      expect.objectContaining({ kind: "auth" }),
    );
  });

  it("builds the simulator with HOS clocks", () => {
    expect(createDriver({ provider: "simulator", config: {} }, { token: null, world: EMPTY_WORLD }).getHosClocks).toBeTypeOf(
      "function",
    );
  });

  it("refuses an unknown provider", () => {
    expect(() => createDriver({ provider: "geotab" as never, config: {} }, { token: "t" })).toThrow(
      expect.objectContaining({ kind: "unavailable" }),
    );
  });
});

describe("PROVIDERS", () => {
  it("lists Samsara and the simulator", () => {
    expect(PROVIDERS).toEqual([
      { value: "samsara", label: "Samsara" },
      { value: "simulator", label: "Simulator" },
    ]);
  });
});
