import { describe, expect, it } from "vitest";
import { isPushEndpoint, parseMutedKinds, parseSubscription } from "./subscription";

describe("parseSubscription", () => {
  const ok = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "BPk", auth: "xyz" } };
  it("takes a browser subscription", () => {
    expect(parseSubscription(ok)).toEqual({ endpoint: ok.endpoint, p256dh: "BPk", auth: "xyz" });
  });
  it("refuses http, missing keys and oversize values", () => {
    expect(parseSubscription({ ...ok, endpoint: "http://x.test/a" })).toBeNull();
    expect(parseSubscription({ endpoint: ok.endpoint })).toBeNull();
    expect(parseSubscription({ ...ok, endpoint: "https://x.test/" + "a".repeat(2100) })).toBeNull();
    expect(parseSubscription(null)).toBeNull();
  });
});

describe("isPushEndpoint", () => {
  it("takes the browsers' push services", () => {
    for (const u of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/QF1",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
    ]) expect(isPushEndpoint(u), u).toBe(true);
  });
  it("refuses any other host, a look-alike, userinfo, a port and plain http (the server posts to it)", () => {
    for (const u of [
      "https://x.test/a",
      "https://127.0.0.1/a",
      "https://169.254.169.254/latest/meta-data",
      "https://evilfcm.googleapis.com.attacker.test/a",
      "https://notfcm.googleapis.com/a",
      "https://user:pw@fcm.googleapis.com/a",
      "https://fcm.googleapis.com:8443/a",
      "http://fcm.googleapis.com/a",
      "not a url",
    ]) expect(isPushEndpoint(u), u).toBe(false);
  });
  it("parseSubscription refuses a non-push host", () => {
    expect(parseSubscription({ endpoint: "https://x.test/a", keys: { p256dh: "BPk", auth: "xyz" } })).toBeNull();
  });
});

describe("parseMutedKinds", () => {
  it("keeps known kinds once, refuses unknown ones", () => {
    expect(parseMutedKinds(["late_risk", "late_risk", "pod_missing"])).toEqual(["late_risk", "pod_missing"]);
    expect(parseMutedKinds(["nope"])).toBeNull();
    expect(parseMutedKinds("late_risk")).toBeNull();
  });
});
