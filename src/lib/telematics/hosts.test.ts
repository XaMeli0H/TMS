// Hosts from https://developers.samsara.com/reference/listvehicles ("Servers"), checked 2026-11-14.
import { TelematicsError } from "./errors";
import { SAMSARA_HOSTS, samsaraBaseUrl, validSamsaraBaseUrl } from "./hosts";

describe("validSamsaraBaseUrl", () => {
  it("lists the US, EU and Canada API hosts", () => {
    expect(SAMSARA_HOSTS).toEqual(["api.samsara.com", "api.eu.samsara.com", "api.ca.samsara.com"]);
  });

  it("accepts an empty value and the documented hosts", () => {
    for (const ok of [
      "",
      "https://api.samsara.com",
      "https://api.eu.samsara.com/",
      "https://api.ca.samsara.com",
      "https://API.Samsara.COM",
    ]) {
      expect(validSamsaraBaseUrl(ok), ok).toBe(true);
    }
  });

  it("refuses everything else", () => {
    for (const bad of [
      "http://api.samsara.com",
      "https://api.samsara.com.evil.io",
      "https://api.samsara.com.evil.test",
      "https://evil.io/api.samsara.com",
      "https://evil.test/api.samsara.com",
      "https://api.samsara.com:8443",
      "https://api.samsara.com:443",
      "https://u:p@api.samsara.com",
      "https://api.samsara.com@evil.test",
      "https://169.254.169.254",
      "https://[::1]",
      "https://api.samsara.com/v1?x=1",
      "https://api.samsara.com/fleet",
      "https://api.samsara.com/?x=1",
      "https://api.samsara.com/#x",
      "https://api.samsara.com.",
      "https://api%2Esamsara.com",
      "https://api.samsara.com\\@evil.test",
      "//api.samsara.com",
      "api.samsara.com",
      "https://samsara.com",
      "https://evil-api.samsara.com",
      "ftp://api.samsara.com",
      " https://api.samsara.com",
      "not a url",
    ]) {
      expect(validSamsaraBaseUrl(bad), bad).toBe(false);
    }
  });
});

describe("samsaraBaseUrl", () => {
  it("defaults to the US host and normalises case", () => {
    expect(samsaraBaseUrl({})).toBe("https://api.samsara.com");
    expect(samsaraBaseUrl({ baseUrl: "" })).toBe("https://api.samsara.com");
    expect(samsaraBaseUrl({ baseUrl: "https://API.eu.samsara.com/" })).toBe("https://api.eu.samsara.com");
  });

  it("throws bad_response for a host outside the list", () => {
    expect(() => samsaraBaseUrl({ baseUrl: "https://evil.test" })).toThrow(TelematicsError);
    expect(() => samsaraBaseUrl({ baseUrl: "https://evil.test" })).toThrow(
      expect.objectContaining({ kind: "bad_response" }),
    );
  });
});
