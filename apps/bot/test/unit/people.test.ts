import { expect, it } from "vitest";
import { personForDiscordUser } from "@ready-check/core/sessions.js";
import * as people from "../../src/lib/people.js";

// D2 moves personForDiscordUser to core; the bot's module re-exports it so
// the bot and the site make people the same way.
it("re-exports core's personForDiscordUser", () => {
  expect((people as Record<string, unknown>).personForDiscordUser).toBe(personForDiscordUser);
});
