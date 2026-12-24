import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { authorizeUrl, createPkce, discordOAuth, randomState, safeReturnPath } from "../../src/auth/oauth.js";

// D2: the pieces of Discord sign-in that need no server: where a sign-in may
// send you back to, PKCE and state, the authorize address, and the calls to
// Discord's API (with a fake fetch).

const b64url = (buf: Buffer) => buf.toString("base64url");

describe("safeReturnPath", () => {
  it.each([
    ["/", "/"],
    ["/guilds/setup", "/guilds/setup"],
    ["/guilds/setup?tab=roles#officers", "/guilds/setup?tab=roles#officers"],
    ["/a/b/c", "/a/b/c"],
    ["/" + "a".repeat(511), "/" + "a".repeat(511)],
  ])("keeps %s", (raw, expected) => {
    expect(safeReturnPath(raw)).toBe(expected);
  });

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["empty", ""],
    ["another site, protocol-relative", "//evil.com"],
    ["three slashes", "///evil.com"],
    ["a backslash", "/\\evil.com"],
    ["a backslash first", "\\evil.com"],
    ["encoded slashes", "/%2F%2Fevil.com"],
    ["encoded slashes, lower case", "/%2f%2fevil.com"],
    ["an encoded second slash", "/%2Fevil.com"],
    ["an absolute address", "https://evil.com"],
    ["an absolute address on a path", "https://evil.com/guilds"],
    ["javascript:", "javascript:alert(1)"],
    ["a relative path", "guilds/setup"],
    ["a leading space", " /guilds"],
    ["a tab", "/\t/evil.com"],
    ["a newline", "/\n/evil.com"],
    ["a carriage return", "/guilds\r\nSet-Cookie: x=1"],
    ["a NUL", "/guilds\u0000"],
    ["the sign-in route", "/auth/signin"],
    ["the sign-in route, coming back", "/auth/signin?next=/auth/signin"],
    ["the callback", "/auth/callback?code=x"],
    ["the sign-out route", "/auth/signout"],
    ["513 characters", "/" + "a".repeat(512)],
    ["very long", "/" + "a".repeat(100_000)],
  ])("refuses %s", (_what, raw) => {
    expect(safeReturnPath(raw as string | undefined | null)).toBe("/");
  });
});

describe("createPkce", () => {
  it("makes a 64-character verifier and its S256 challenge", () => {
    const { verifier, challenge } = createPkce();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(challenge).toBe(b64url(createHash("sha256").update(verifier).digest()));
  });

  it("is new every time", () => {
    expect(createPkce().verifier).not.toBe(createPkce().verifier);
  });
});

describe("randomState", () => {
  it("is 32 random bytes in base64url, new every time", () => {
    const state = randomState();
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(state, "base64url")).toHaveLength(32);
    expect(randomState()).not.toBe(state);
  });
});

describe("authorizeUrl", () => {
  const url = authorizeUrl({
    clientId: "111111111111111111",
    redirectUri: "https://ready-check-staging.up.railway.app/auth/callback",
    state: "the-state",
    challenge: "the-challenge",
  });

  it("goes to Discord's authorize page", () => {
    expect(url.origin + url.pathname).toBe("https://discord.com/oauth2/authorize");
  });

  it("asks only for identify, with PKCE, the code flow and no extra prompt", () => {
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "111111111111111111",
      redirect_uri: "https://ready-check-staging.up.railway.app/auth/callback",
      response_type: "code",
      scope: "identify",
      prompt: "none",
      state: "the-state",
      code_challenge: "the-challenge",
      code_challenge_method: "S256",
    });
  });
});

describe("discordOAuth", () => {
  type Call = { url: string; method: string; headers: Headers; body: string };
  function fakeFetch(answer: (call: Call) => Response) {
    const calls: Call[] = [];
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const call = { url: request.url, method: request.method, headers: request.headers, body: await request.text() };
      calls.push(call);
      return answer(call);
    }) as typeof globalThis.fetch;
    return { calls, fetch };
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const clientAuth = (call: Call) => {
    const form = new URLSearchParams(call.body);
    const basic = call.headers.get("authorization");
    if (basic?.startsWith("Basic ")) return Buffer.from(basic.slice(6), "base64").toString();
    return `${form.get("client_id")}:${form.get("client_secret")}`;
  };

  it("exchanges a code with its verifier and the exact redirect", async () => {
    const { calls, fetch } = fakeFetch(() => json({ access_token: "at-1", token_type: "Bearer", scope: "identify" }));
    const discord = discordOAuth({ clientId: "cid", clientSecret: "secret", fetch });
    await expect(discord.exchangeCode({ code: "c-1", verifier: "v-1", redirectUri: "https://site/auth/callback" })).resolves.toEqual({
      accessToken: "at-1",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://discord.com/api/v10/oauth2/token");
    const form = new URLSearchParams(calls[0].body);
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("c-1");
    expect(form.get("code_verifier")).toBe("v-1");
    expect(form.get("redirect_uri")).toBe("https://site/auth/callback");
    expect(clientAuth(calls[0])).toBe("cid:secret");
  });

  it("reads the user with the access token", async () => {
    const { calls, fetch } = fakeFetch(() => json({ id: "123456789012345678", username: "ana", global_name: "Ana", email: "x@y" }));
    const discord = discordOAuth({ clientId: "cid", clientSecret: "secret", fetch });
    await expect(discord.fetchUser("at-1")).resolves.toEqual({ id: "123456789012345678", username: "ana", globalName: "Ana" });
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url).toBe("https://discord.com/api/v10/users/@me");
    expect(calls[0].headers.get("authorization")).toBe("Bearer at-1");
  });

  it("gives a missing global name as null", async () => {
    const { fetch } = fakeFetch(() => json({ id: "123456789012345678", username: "ana", global_name: null }));
    const user = await discordOAuth({ clientId: "cid", clientSecret: "secret", fetch }).fetchUser("at-1");
    expect(user.globalName).toBeNull();
  });

  it("revokes the access token", async () => {
    const { calls, fetch } = fakeFetch(() => new Response(null, { status: 200 }));
    await discordOAuth({ clientId: "cid", clientSecret: "secret", fetch }).revoke("at-1");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://discord.com/api/v10/oauth2/token/revoke");
    expect(new URLSearchParams(calls[0].body).get("token")).toBe("at-1");
    expect(clientAuth(calls[0])).toBe("cid:secret");
  });

  it.each([400, 401, 429, 500])("throws when Discord answers %i", async (status) => {
    const { fetch } = fakeFetch(() => json({ error: "invalid_grant" }, status));
    const discord = discordOAuth({ clientId: "cid", clientSecret: "secret", fetch });
    await expect(discord.exchangeCode({ code: "c", verifier: "v", redirectUri: "https://site/auth/callback" })).rejects.toThrow();
    await expect(discord.fetchUser("at")).rejects.toThrow();
    await expect(discord.revoke("at")).rejects.toThrow();
  });

  it("never puts the secret, code or token in an error message", async () => {
    const { fetch } = fakeFetch(() => json({ error: "invalid_grant" }, 400));
    const discord = discordOAuth({ clientId: "cid", clientSecret: "s3cret-value", fetch });
    const error = await discord.exchangeCode({ code: "code-value", verifier: "verifier-value", redirectUri: "https://site/auth/callback" }).catch((e: unknown) => e);
    const text = `${String(error)} ${(error as Error).stack ?? ""}`;
    for (const secret of ["s3cret-value", "code-value", "verifier-value"]) expect(text).not.toContain(secret);
  });
});
