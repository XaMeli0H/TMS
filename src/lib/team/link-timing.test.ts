import { LINK_DELTA_S, LINK_MAX_AGE_S, finishVerdict, pageWaitSeconds, prepareVerdict, secondsUntilFinish, secondsUntilPrepare } from "./link-timing";

const T0 = new Date("2026-11-14T12:00:00Z");
const at = (s: number) => new Date(T0.getTime() + s * 1000);

describe("link timing", () => {
  it("δ is 20 s and a link lives 7 days", () => {
    expect(LINK_DELTA_S).toBe(20);
    expect(LINK_MAX_AGE_S).toBe(7 * 24 * 3600);
  });

  it("step 1 (prepare) refuses a link younger than δ or older than 7 days", () => {
    expect(prepareVerdict(T0, at(0))).toBe("too_young");
    expect(prepareVerdict(T0, at(LINK_DELTA_S - 1))).toBe("too_young");
    expect(prepareVerdict(T0, at(LINK_DELTA_S))).toBe("ok");
    expect(prepareVerdict(T0, at(LINK_MAX_AGE_S))).toBe("ok");
    expect(prepareVerdict(T0, at(LINK_MAX_AGE_S + 1))).toBe("expired");
  });

  it("step 2 (finish) needs step 1 and refuses until δ after it", () => {
    expect(finishVerdict(T0, null, at(100))).toBe("not_prepared");
    expect(finishVerdict(T0, at(30), at(30))).toBe("too_young");
    expect(finishVerdict(T0, at(30), at(30 + LINK_DELTA_S - 1))).toBe("too_young");
    expect(finishVerdict(T0, at(30), at(30 + LINK_DELTA_S))).toBe("ok");
    expect(finishVerdict(T0, at(30), at(LINK_MAX_AGE_S + 1))).toBe("expired");
  });

  it("the countdown shown between the steps", () => {
    expect(secondsUntilFinish(at(30), at(30))).toBe(LINK_DELTA_S);
    expect(secondsUntilFinish(at(30), at(45))).toBe(LINK_DELTA_S - 15);
    expect(secondsUntilFinish(at(30), at(90))).toBe(0);
  });

  it("ACC-8: a reload counts down the real time left, from the database's times, else the URL's wait", () => {
    const times = { issuedAt: T0.toISOString(), preparedAt: at(30).toISOString() };
    expect(pageWaitSeconds("finish", times, at(42), LINK_DELTA_S)).toBe(8);
    expect(pageWaitSeconds("finish", times, at(80), LINK_DELTA_S)).toBe(0);
    expect(pageWaitSeconds("prepare", times, at(5), LINK_DELTA_S)).toBe(15);
    expect(secondsUntilPrepare(T0, at(25))).toBe(0);
    expect(pageWaitSeconds("finish", { issuedAt: T0.toISOString(), preparedAt: null }, at(42), 7)).toBe(7);
    expect(pageWaitSeconds("finish", null, at(42), 7)).toBe(7);
    expect(pageWaitSeconds("prepare", { issuedAt: "nonsense", preparedAt: null }, at(42), 7)).toBe(7);
  });
});
