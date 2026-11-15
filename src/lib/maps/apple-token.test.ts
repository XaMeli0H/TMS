// @vitest-environment node
// The MapKit JS token: a key pair made here (never the real key), header,
// claims, signature in JOSE form, and every "not configured" case.
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { appleKeyConfig, appleMapsConfig, appleMapsConfigured, normalizePem, SERVER_TOKEN_TTL_S, signMapKitToken, signServerToken, siteOrigin, TOKEN_TTL_S } from "./apple-token";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const env = (over: Record<string, string | undefined> = {}) => ({
  APPLE_MAPS_TEAM_ID: "TEAM000001",
  APPLE_MAPS_KEY_ID: "KEY0000001",
  APPLE_MAPS_PRIVATE_KEY: PEM,
  NEXT_PUBLIC_SITE_URL: "https://tms.example.com/",
  ...over,
});
const part = (t: string, i: number) => JSON.parse(Buffer.from(t.split(".")[i], "base64url").toString("utf8"));

describe("signMapKitToken", () => {
  const c = appleMapsConfig(env())!;
  const token = signMapKitToken(c, 1_800_000_000);

  it("has the ES256 header with the key id", () => {
    expect(token.split(".")).toHaveLength(3);
    expect(part(token, 0)).toEqual({ alg: "ES256", kid: "KEY0000001", typ: "JWT" });
  });

  it("claims the team, a 30-minute life and the site's origin", () => {
    const p = part(token, 1);
    expect(p).toEqual({ iss: "TEAM000001", iat: 1_800_000_000, exp: 1_800_000_000 + 1800, origin: "https://tms.example.com", scope: "mapkit_js" });
    expect(p.exp - p.iat).toBe(TOKEN_TTL_S);
    expect(TOKEN_TTL_S).toBe(1800);
  });

  it("signs in JOSE form (64 raw bytes) that the public key verifies", () => {
    const [h, p, s] = token.split(".");
    const sig = Buffer.from(s, "base64url");
    expect(sig).toHaveLength(64);
    const pub = createPublicKey(publicKey.export({ type: "spki", format: "pem" }));
    expect(verify("sha256", Buffer.from(`${h}.${p}`), { key: pub, dsaEncoding: "ieee-p1363" }, sig)).toBe(true);
    expect(verify("sha256", Buffer.from(`${h}.${p}x`), { key: pub, dsaEncoding: "ieee-p1363" }, sig)).toBe(false);
  });

  it("never carries the key", () => {
    const body = PEM.split("\n").filter((l) => l && !l.startsWith("-----")).join("");
    expect(token).not.toContain(body.slice(0, 20));
    expect(JSON.stringify(part(token, 1))).not.toMatch(/PRIVATE|BEGIN/);
  });
});

describe("appleMapsConfig", () => {
  it("is configured with all three values and a site address", () => {
    expect(appleMapsConfigured(env())).toBe(true);
    expect(appleMapsConfig(env())?.origin).toBe("https://tms.example.com");
  });

  it("accepts a PEM written on one line with \\n escapes", () => {
    const escaped = PEM.trim().split("\n").join("\\n");
    expect(escaped).not.toContain("\n");
    expect(normalizePem(escaped)).toBe(PEM.trim());
    const c = appleMapsConfig(env({ APPLE_MAPS_PRIVATE_KEY: escaped }));
    expect(c).not.toBeNull();
    expect(signMapKitToken(c!).split(".")).toHaveLength(3);
  });

  it("is not configured when a value is missing or blank", () => {
    for (const k of ["APPLE_MAPS_TEAM_ID", "APPLE_MAPS_KEY_ID", "APPLE_MAPS_PRIVATE_KEY", "NEXT_PUBLIC_SITE_URL"]) {
      expect(appleMapsConfigured(env({ [k]: undefined })), k).toBe(false);
      expect(appleMapsConfigured(env({ [k]: "   " })), k).toBe(false);
    }
  });

  it("is not configured when the key does not parse or is not a P-256 key", () => {
    expect(appleMapsConfigured(env({ APPLE_MAPS_PRIVATE_KEY: "not a key" }))).toBe(false);
    expect(appleMapsConfigured(env({ APPLE_MAPS_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----" }))).toBe(false);
    const rsa = generateKeyPairSync("rsa", { modulusLength: 1024 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    expect(appleMapsConfigured(env({ APPLE_MAPS_PRIVATE_KEY: rsa }))).toBe(false);
    const p384 = generateKeyPairSync("ec", { namedCurve: "P-384" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    expect(appleMapsConfigured(env({ APPLE_MAPS_PRIVATE_KEY: p384 }))).toBe(false);
  });

  it("takes the origin from the site address only", () => {
    expect(siteOrigin("http://localhost:3200")).toBe("http://localhost:3200");
    expect(siteOrigin("https://tms.example.com/live?x=1")).toBe("https://tms.example.com");
    expect(siteOrigin("ftp://x.example.com")).toBeNull();
    expect(siteOrigin("not a url")).toBeNull();
    expect(siteOrigin(undefined)).toBeNull();
  });
});

describe("signServerToken (Maps Server API)", () => {
  it("needs no site address and claims scope server_api without an origin", () => {
    const c = appleKeyConfig(env({ NEXT_PUBLIC_SITE_URL: undefined }))!;
    expect(c).not.toBeNull();
    expect(appleMapsConfig(env({ NEXT_PUBLIC_SITE_URL: undefined }))).toBeNull();
    const t = signServerToken(c, 1_800_000_000);
    expect(part(t, 0)).toEqual({ alg: "ES256", kid: "KEY0000001", typ: "JWT" });
    expect(part(t, 1)).toEqual({ iss: "TEAM000001", iat: 1_800_000_000, exp: 1_800_000_000 + SERVER_TOKEN_TTL_S, scope: "server_api" });
    const [h, p, s] = t.split(".");
    const pub = createPublicKey(publicKey.export({ type: "spki", format: "pem" }));
    expect(verify("sha256", Buffer.from(`${h}.${p}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))).toBe(true);
  });

  it("is not configured when a key part is missing or the key is unusable", () => {
    for (const k of ["APPLE_MAPS_TEAM_ID", "APPLE_MAPS_KEY_ID", "APPLE_MAPS_PRIVATE_KEY"]) expect(appleKeyConfig(env({ [k]: " " })), k).toBeNull();
    expect(appleKeyConfig(env({ APPLE_MAPS_PRIVATE_KEY: "not a key" }))).toBeNull();
  });
});
