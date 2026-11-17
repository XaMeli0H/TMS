import { readFileSync } from "node:fs";
import { tokenCss, tokenValue } from "@/lib/pwa/tokens";
import manifest from "./manifest";

/** Width and height from a PNG's IHDR chunk. */
function pngSize(path: string): { w: number; h: number } {
  const b = readFileSync(path);
  expect(b.subarray(1, 4).toString("latin1")).toBe("PNG");
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

describe("the web app manifest (docs/mobile.md)", () => {
  const m = manifest();

  it("names the app TMS and opens it at / as a standalone app (the app picks each person's home page)", () => {
    expect(m).toMatchObject({ id: "/", name: "TMS", short_name: "TMS", start_url: "/", scope: "/", display: "standalone" });
  });

  it("takes its colours from the tokens (the light page colour), never a value of its own", () => {
    const bg = tokenValue(tokenCss(), "light", "bg");
    expect(bg).toMatch(/^#[0-9a-f]{3,8}$/i);
    expect(m.background_color).toBe(bg);
    expect(m.theme_color).toBe(bg);
  });

  it("lists 192 and 512 icons for any shape and maskable, each a real PNG of that size", () => {
    const icons = m.icons ?? [];
    for (const purpose of ["any", "maskable"] as const) {
      for (const size of [192, 512]) {
        const icon = icons.find((i) => i.purpose === purpose && i.sizes === `${size}x${size}`);
        expect(icon, `${purpose} ${size}`).toBeDefined();
        expect(icon!.type).toBe("image/png");
        const file = `public${icon!.src.split("?")[0]}`;
        expect(pngSize(file)).toEqual({ w: size, h: size });
      }
    }
  });

  it("has the apple-touch-icon (180) and the favicon (32) the root layout links", () => {
    expect(pngSize("public/icons/apple-touch-icon.png")).toEqual({ w: 180, h: 180 });
    expect(pngSize("public/icons/favicon-32.png")).toEqual({ w: 32, h: 32 });
    const layout = readFileSync("src/app/layout.tsx", "utf8");
    for (const f of ["/icons/apple-touch-icon.png", "/icons/favicon-32.png", "/icons/icon.svg"]) expect(layout).toContain(f);
  });

  it("the icons are served without a session (the proxy lets /icons/ through)", () => {
    expect(readFileSync("src/proxy.ts", "utf8")).toContain("(?!_next/|icons/|");
  });
});

describe("tokenValue", () => {
  it("reads a token of the light and of the dark block, which differ", () => {
    const css = tokenCss();
    const light = tokenValue(css, "light", "bg");
    const dark = tokenValue(css, "dark", "bg");
    expect(light).not.toBe(dark);
    expect(tokenValue(css, "light", "btn-bg")).toMatch(/^#/);
  });
  it("throws for a token that is not there, rather than guessing", () => {
    expect(() => tokenValue(tokenCss(), "light", "no-such-token")).toThrow(/no --no-such-token/);
  });
});
