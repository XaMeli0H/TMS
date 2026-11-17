import { INSTALL_STEPS, installPlatform, THEME_COLOR_SCRIPT } from "./pwa-runtime";

describe("Install app (docs/mobile.md)", () => {
  it("picks the instructions by platform: iPhone and iPad (also as a Mac with touch), Android, the rest", () => {
    expect(installPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1")).toBe("ios");
    expect(installPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", 5)).toBe("ios");
    expect(installPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", 0)).toBe("desktop");
    expect(installPlatform("Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36")).toBe("android");
    expect(INSTALL_STEPS.ios).toBe("In Safari, tap Share, then Add to Home Screen.");
    for (const text of Object.values(INSTALL_STEPS)) expect(text).not.toMatch(/!/);
  });

  it("sets theme-color from the page's own colour, so no colour is written in code", () => {
    expect(THEME_COLOR_SCRIPT).toContain("getComputedStyle(document.body).backgroundColor");
    expect(THEME_COLOR_SCRIPT).not.toMatch(/#[0-9a-f]{3}/i);
  });
});
