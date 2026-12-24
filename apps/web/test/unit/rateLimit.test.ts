import { describe, expect, it } from "vitest";
import { API_LIMIT, addressKey, createRateLimiter } from "../../src/rateLimit.js";

// D3: limits count per address, and per /64 for IPv6, since one home or
// server gets a whole /64. The limiter forgets ended windows once it holds
// many keys, which size() makes visible.

describe("addressKey", () => {
  it.each([
    ["an IPv4 address", "203.0.113.7", "203.0.113.7"],
    ["an IPv4-mapped IPv6 address", "::ffff:203.0.113.7", "203.0.113.7"],
    ["a full IPv6 address", "2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["a compressed IPv6 address", "2001:db8:1:2::1", "2001:db8:1:2::/64"],
    ["leading zeros", "2001:0db8:0001:0002:0000:0000:0000:0001", "2001:db8:1:2::/64"],
    ["capitals", "2001:DB8:1:2::ABCD", "2001:db8:1:2::/64"],
    ["zeros compressed into the prefix", "2001:db8::1", "2001:db8:0:0::/64"],
    ["the loopback", "::1", "0:0:0:0::/64"],
    ["garbage", "unknown", "unknown"],
    ["an empty string", "", ""],
  ])("keys %s", (_what, address, key) => {
    expect(addressKey(address)).toBe(key);
  });

  it("gives every address in one /64 the same key, and another /64 a different one", () => {
    const same = ["2001:db8:1:2::1", "2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:db8:1:2:0:0:0:0", "2001:db8:0001:0002::abc"];
    expect(new Set(same.map(addressKey)).size).toBe(1);
    expect(addressKey("2001:db8:1:3::1")).not.toBe(addressKey("2001:db8:1:2::1"));
  });

  it("keeps neighbouring IPv4 addresses apart", () => {
    expect(addressKey("203.0.113.7")).not.toBe(addressKey("203.0.113.8"));
  });
});

describe("createRateLimiter", () => {
  it("counts the keys it holds", () => {
    const limiter = createRateLimiter({ limit: 5, windowMs: 1000, now: () => 0 });
    expect(limiter.size()).toBe(0);
    limiter.hit("a");
    limiter.hit("a");
    limiter.hit("b");
    expect(limiter.size()).toBe(2);
  });

  it("drops ended windows as time passes, and keeps live ones' counts", () => {
    let t = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => t });
    for (let i = 0; i < 100; i++) limiter.hit(`old${i}`);
    t = 500;
    for (let i = 0; i < 5; i++) limiter.hit(`live${i}`);
    expect(limiter.size()).toBe(105);
    t = 1000;
    limiter.hit("new");
    expect(limiter.size()).toBe(6);
    expect(limiter.hit("live0")).toBe(false);
  });

  it("never holds more than 10,000 keys, forgetting the oldest", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => 0 });
    for (let i = 0; i < 10_005; i++) limiter.hit(`k${i}`);
    expect(limiter.size()).toBe(10_000);
    expect(limiter.hit("k10004")).toBe(false);
    expect(limiter.hit("k0")).toBe(true);
    expect(limiter.size()).toBe(10_000);
  });

  it("a key whose window restarts counts afresh and isn't forgotten first", () => {
    let t = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => t });
    limiter.hit("a");
    t = 600;
    limiter.hit("b");
    t = 1200;
    expect(limiter.hit("a")).toBe(true);
    t = 1700;
    // b's window ended at 1600 and drops; a's (from 1200) stays.
    limiter.hit("c");
    expect(limiter.size()).toBe(2);
    expect(limiter.hit("a")).toBe(false);
  });
});

it("limits the API to 300 requests per address per 5 minutes", () => {
  expect(API_LIMIT).toEqual({ limit: 300, windowMs: 5 * 60 * 1000 });
});
