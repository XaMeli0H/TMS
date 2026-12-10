import { failureReason, isPublicHttps, isSamsaraHost, mediaType, redirectTarget, servedType, sniffImageType, STILL_FETCH_TIMEOUT_MS, typeReason } from "./still-image";

const bytes = (...b: number[]) => new Uint8Array(b);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0);
const WEBP = bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50);

describe("still image rules", () => {
  it("fetches only https links on samsara.com or its subdomains", () => {
    expect(isSamsaraHost("https://s3.samsara.com/a.jpg?sig=x")).toBe(true);
    expect(isSamsaraHost("https://samsara.com/a")).toBe(true);
    expect(isSamsaraHost("https://evilsamsara.com/a")).toBe(false);
    expect(isSamsaraHost("https://s3.samsara.com.evil.test/a")).toBe(false);
    expect(isSamsaraHost("https://evil.test/?h=s3.samsara.com")).toBe(false);
    expect(isSamsaraHost("http://s3.samsara.com/a")).toBe(false);
    expect(isSamsaraHost("sim:camera-still")).toBe(false);
    expect(isSamsaraHost("not a url")).toBe(false);
  });

  it("lets a redirect hop go only to a public https name on the default port", () => {
    for (const ok of ["https://bucket.s3.us-west-2.amazonaws.com/a.jpg?sig=x", "https://d1234.cloudfront.net/a", "https://s3.samsara.com/a"]) expect(isPublicHttps(ok)).toBe(true);
    for (const bad of ["http://d1234.cloudfront.net/a", "https://10.0.0.1/a", "https://169.254.169.254/a", "https://2130706433/a", "https://0x7f.1/a", "https://[::1]/a", "https://localhost/a", "https://intranet/a", "https://db.internal/a", "https://printer.local/a", "https://d1234.cloudfront.net:8443/a", "https://u:p@d1234.cloudfront.net/a", "sim:camera-still", "not a url"]) {
      expect(isPublicHttps(bad), bad).toBe(false);
    }
    expect(redirectTarget("https://s3.samsara.com/r/1?sig=x", "/moved/a.jpg")).toBe("https://s3.samsara.com/moved/a.jpg");
    expect(redirectTarget("https://s3.samsara.com/r/1", "https://d1234.cloudfront.net/a.jpg")).toBe("https://d1234.cloudfront.net/a.jpg");
    expect(redirectTarget("https://s3.samsara.com/r/1", "http://d1234.cloudfront.net/a.jpg")).toBeNull();
    expect(redirectTarget("https://s3.samsara.com/r/1", null)).toBeNull();
    expect(redirectTarget("https://s3.samsara.com/r/1", "")).toBeNull();
  });

  it("knows JPEG, PNG, GIF and WebP by their first bytes, and nothing else", () => {
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(bytes(0x47, 0x49, 0x46, 0x38, 0x39))).toBe("image/gif");
    expect(sniffImageType(WEBP)).toBe("image/webp");
    expect(sniffImageType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45))).toBeNull();
    expect(sniffImageType(bytes(0xff, 0xd8))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode("<svg xmlns="))).toBeNull();
    expect(sniffImageType(bytes())).toBeNull();
  });

  it("serves the raster type as sent, a generic type as the bytes show, and refuses the rest", () => {
    expect(mediaType("Image/JPEG; charset=x")).toBe("image/jpeg");
    expect(servedType("image/jpeg", bytes(1, 2, 3))).toBe("image/jpeg");
    for (const t of ["application/octet-stream", "binary/octet-stream", ""]) expect(servedType(t, PNG)).toBe("image/png");
    expect(servedType("application/octet-stream", bytes(1, 2, 3))).toBeNull();
    expect(servedType("text/html", PNG)).toBeNull();
    expect(servedType("image/svg+xml", PNG)).toBeNull();
  });

  it("builds log reasons without messages", () => {
    expect(typeReason("Text/HTML; x")).toBe("type_text/htmlx");
    expect(typeReason("a".repeat(80)).length).toBe("type_".length + 40);
    expect(failureReason(new DOMException("t", "TimeoutError"))).toBe("timeout");
    expect(failureReason(new TypeError("redirect mode is set to error"))).toBe("redirect");
    expect(failureReason(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET", message: "m" } }))).toBe("fetch_failed_TypeError_ECONNRESET");
    expect(failureReason(new TypeError("fetch failed"))).toBe("fetch_failed_TypeError");
  });

  it("the timeout is 10 seconds", () => expect(STILL_FETCH_TIMEOUT_MS).toBe(10_000));
});
