// Hosts from https://developers.samsara.com/reference/listvehicles ("Servers"), checked 2026-11-14.
import { readFileSync } from "node:fs";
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

// Migration 0009 refuses a stored baseUrl outside the list too
// (telematics_connections_config_shape). Its two patterns are read from the
// migration and must accept exactly what validSamsaraBaseUrl accepts.
describe("the database check of config.baseUrl (migration 0009)", () => {
  const sql = readFileSync("supabase/migrations/20261114150000_0009_telematics.sql", "utf8");
  const shape = /config ->> 'baseUrl' ~ '(\^https:\/\/\[A-Za-z0-9\.-\]\+\/\?\$)'/.exec(sql);
  const hosts = /lower\(config ->> 'baseUrl'\) ~ '(\^https:\/\/\(([^)]+)\)\/\?\$)'/.exec(sql);

  it("finds both patterns, and its host list is SAMSARA_HOSTS", () => {
    expect(shape, "shape pattern").not.toBeNull();
    expect(hosts, "host pattern").not.toBeNull();
    expect(hosts![2].split("|").map((h) => h.replace(/\\\./g, "."))).toEqual([...SAMSARA_HOSTS]);
  });

  it("accepts and refuses the same values as validSamsaraBaseUrl", () => {
    const dbAccepts = (v: string) => v === "" || (new RegExp(shape![1]).test(v) && new RegExp(hosts![1]).test(v.toLowerCase()));
    for (const v of [
      "", "https://api.samsara.com", "https://api.eu.samsara.com/", "https://api.ca.samsara.com", "https://API.Samsara.COM",
      "http://api.samsara.com", "HTTPS://api.samsara.com", "https://api.samsara.com.evil.test", "https://evil.test/api.samsara.com",
      "https://api.samsara.com:8443", "https://u:p@api.samsara.com", "https://api.samsara.com/fleet", "https://api.samsara.com.",
      "https://api%2Esamsara.com", "https://api.samsara.com\\@evil.test", "https://api.samsara.com\n", "https://api.us.samsara.com",
      " https://api.samsara.com", "https://samsara.com", "https://evil-api.samsara.com", "not a url",
    ]) {
      expect(dbAccepts(v), JSON.stringify(v)).toBe(validSamsaraBaseUrl(v));
    }
  });
});
