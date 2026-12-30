// The wizard's server card shows the server's Discord icon only from Discord's
// CDN over https, which the Content Security Policy allows; anything else
// falls back to the letter.
import { describe, expect, it } from "vitest";
import { discordImage } from "../../src/setup.js";
import { CONTENT_SECURITY_POLICY } from "../../src/headers.js";

describe("discordImage", () => {
  it("passes Discord's CDN icons", () => {
    const url = "https://cdn.discordapp.com/icons/111111111111111111/a1b2c3.png?size=128";
    expect(discordImage(url)).toBe(url);
  });

  it.each([undefined, "", "http://cdn.discordapp.com/icons/1/a.png", "https://evil.example/icons/1/a.png", "https://cdn.discordapp.com.evil.example/a.png", "javascript:alert(1)", "not a url"])(
    "refuses %s",
    (url) => expect(discordImage(url)).toBeNull(),
  );

  it("is what the Content Security Policy lets images load from", () => {
    expect(CONTENT_SECURITY_POLICY).toContain("img-src 'self' data: https://cdn.discordapp.com;");
  });
});
