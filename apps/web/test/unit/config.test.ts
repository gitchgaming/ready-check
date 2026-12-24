import { describe, expect, it } from "vitest";
import { sitePort, siteUrl } from "../../src/config.js";

describe("siteUrl", () => {
  it("is unset while the environment has no address", () => {
    expect(siteUrl({})).toBeUndefined();
    expect(siteUrl({ SITE_URL: "  " })).toBeUndefined();
  });

  it("reads an https origin", () => {
    expect(siteUrl({ SITE_URL: "https://ready-check-staging.up.railway.app" })?.origin).toBe(
      "https://ready-check-staging.up.railway.app",
    );
    expect(siteUrl({ SITE_URL: "https://raid.example.com/" })?.origin).toBe("https://raid.example.com");
  });

  it("allows http only on localhost, for tests", () => {
    expect(siteUrl({ SITE_URL: "http://localhost:4173" })?.origin).toBe("http://localhost:4173");
    expect(() => siteUrl({ SITE_URL: "http://raid.example.com" })).toThrow(/https/);
  });

  it("refuses anything but an origin", () => {
    expect(() => siteUrl({ SITE_URL: "raid.example.com" })).toThrow(/address/);
    expect(() => siteUrl({ SITE_URL: "https://raid.example.com/app" })).toThrow(/no path/);
    expect(() => siteUrl({ SITE_URL: "https://raid.example.com/?x=1" })).toThrow(/no path/);
    expect(() => siteUrl({ SITE_URL: "https://user:pw@raid.example.com" })).toThrow(/no path/);
    expect(() => siteUrl({ SITE_URL: "https://raid.example.com/#top" })).toThrow(/no path/);
    expect(() => siteUrl({ SITE_URL: "javascript:alert(1)" })).toThrow(/https/);
    expect(() => siteUrl({ SITE_URL: "ftp://raid.example.com" })).toThrow(/https/);
  });
});

describe("sitePort", () => {
  it("uses Railway's PORT, or 3000", () => {
    expect(sitePort({ PORT: "8080" })).toBe(8080);
    expect(sitePort({})).toBe(3000);
  });

  it("refuses a PORT that isn't a port", () => {
    expect(() => sitePort({ PORT: "http" })).toThrow(/port number/);
    expect(() => sitePort({ PORT: "70000" })).toThrow(/port number/);
    expect(() => sitePort({ PORT: "80.5" })).toThrow(/port number/);
    expect(() => sitePort({ PORT: "-1" })).toThrow(/port number/);
  });
});
