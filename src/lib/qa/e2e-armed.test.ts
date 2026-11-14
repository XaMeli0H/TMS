// The end-to-end suite runs only against a server that proved its outbound
// block for this run (e2e/support/armed.ts, used by e2e/support/global-setup.ts;
// the coordinator's ruling on review Critical 1 of Phase 3 Task 9).
import { armedServer, type ArmedMarker } from "../../../e2e/support/armed";

const NONCE = "5b0c8a52-31f7-4c2e-9d1e-0f6f3c1a9e77";
const server: ArmedMarker = { nonce: NONCE, pid: 4242, argv: ["/w/node_modules/next/dist/bin/next", "start", "-p", "3202"], at: "2026-11-14T20:00:00.000Z" };
const alive = (pid: number) => pid === 4242;

describe("armedServer", () => {
  it("accepts the running next start on the port, armed with this run's nonce", () => {
    expect(armedServer([server], NONCE, "3202", alive)).toBe(server);
  });

  it("refuses everything else: no marker, another run's nonce, another port, a dead process, a wrapper process, a build", () => {
    expect(armedServer([], NONCE, "3202", alive)).toBeNull();
    expect(armedServer([{ ...server, nonce: "11111111-2222-3333-4444-555555555555" }], NONCE, "3202", alive)).toBeNull();
    expect(armedServer([server], NONCE, "3200", alive)).toBeNull();
    expect(armedServer([{ ...server, pid: 7 }], NONCE, "3202", alive)).toBeNull();
    expect(armedServer([{ ...server, argv: ["/usr/lib/node_modules/npm/bin/npx-cli.js", "next", "start", "-p", "3202"] }], NONCE, "3202", alive)).toBeNull();
    expect(armedServer([{ ...server, argv: ["/w/node_modules/next/dist/bin/next", "build"] }], NONCE, "3202", alive)).toBeNull();
  });

  it("never accepts a run without a proper nonce, even if a marker carries the same empty value", () => {
    expect(armedServer([{ ...server, nonce: "" }], "", "3202", alive)).toBeNull();
    expect(armedServer([{ ...server, nonce: "x" }], "x", "3202", alive)).toBeNull();
  });
});
