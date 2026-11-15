// @vitest-environment node
// The Apple Maps lines of .env.local: taken from the local Apple files when
// both exist, else kept from the current file. A key made here, never the real one.
import { generateKeyPairSync } from "node:crypto";
import { appleMapsConfig } from "@/lib/maps/apple-token";
import { appleEnvLines, parseEnv, pemAsEnvValue } from "./env-local-apple.mjs";

const PEM = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const APPLE = "APPLE_MAPS_TEAM_ID=TEAM000001\nAPPLE_MAPS_KEY_ID=\"KEY0000001\"\nAPPLE_MAPS_ID=maps.example\n";

describe("appleEnvLines", () => {
  it("writes the three variables from .env.apple and the .p8, the key on one line", () => {
    const lines = appleEnvLines({ existing: null, appleEnv: APPLE, p8: PEM });
    expect(lines.map((l) => l.split("=")[0])).toEqual(["APPLE_MAPS_TEAM_ID", "APPLE_MAPS_KEY_ID", "APPLE_MAPS_PRIVATE_KEY"]);
    expect(lines[0]).toBe("APPLE_MAPS_TEAM_ID=TEAM000001");
    expect(lines[1]).toBe("APPLE_MAPS_KEY_ID=KEY0000001");
    expect(lines[2]).not.toContain("\n");
    expect(lines.join("\n")).not.toContain("APPLE_MAPS_ID=");
  });

  it("round-trips: the written key, read back as dotenv would, configures Apple Maps", () => {
    const env = parseEnv(appleEnvLines({ appleEnv: APPLE, p8: PEM }).join("\n"));
    expect(appleMapsConfig({ ...env, NEXT_PUBLIC_SITE_URL: "http://localhost:3200" })).not.toBeNull();
    // dotenv expands \n inside double quotes into real newlines; that form works too.
    const expanded = env.APPLE_MAPS_PRIVATE_KEY.replace(/\\n/g, "\n");
    expect(appleMapsConfig({ ...env, APPLE_MAPS_PRIVATE_KEY: expanded, NEXT_PUBLIC_SITE_URL: "http://localhost:3200" })).not.toBeNull();
  });

  it("keeps existing APPLE_MAPS_* lines when the Apple files are absent, and drops nothing else's", () => {
    const existing = `NEXT_PUBLIC_SUPABASE_URL=x\nAPPLE_MAPS_TEAM_ID=OLDTEAM\nAPPLE_MAPS_KEY_ID=OLDKEY\nAPPLE_MAPS_PRIVATE_KEY="a\\nb"\nCRON_SECRET=s\n`;
    expect(appleEnvLines({ existing, appleEnv: null, p8: null })).toEqual(["APPLE_MAPS_TEAM_ID=OLDTEAM", "APPLE_MAPS_KEY_ID=OLDKEY", 'APPLE_MAPS_PRIVATE_KEY="a\\nb"']);
    expect(appleEnvLines({ existing, appleEnv: APPLE, p8: null })).toHaveLength(3);
    expect(appleEnvLines({ existing: "CRON_SECRET=s\n" })).toEqual([]);
  });

  it("prefers the Apple files over the existing lines", () => {
    const existing = "APPLE_MAPS_TEAM_ID=OLDTEAM\n";
    expect(appleEnvLines({ existing, appleEnv: APPLE, p8: PEM })[0]).toBe("APPLE_MAPS_TEAM_ID=TEAM000001");
  });

  it("quotes the PEM with \\n escapes", () => {
    expect(pemAsEnvValue("-----BEGIN PRIVATE KEY-----\r\nAB\r\n-----END PRIVATE KEY-----\n")).toBe('"-----BEGIN PRIVATE KEY-----\\nAB\\n-----END PRIVATE KEY-----"');
  });
});
