// Names people type (guilds, teams, raid titles) never format or make a
// masked link in the bot's messages: every line that shows one escapes it
// (escapeName). A `[Verify](https://x)` under the bot's name is a phishing link.
import { describe, expect, it } from "vitest";
import { setFeatures } from "@ready-check/core/features.js";
import { POST_TEXT, drawSchedulePost } from "../../src/lib/schedulePosts.js";
import { MY_TEXT } from "../../src/commands/myAttendance.js";
import { CHAR_TEXT } from "../../src/commands/character.js";
import { CALLOUT_TEXT } from "../../src/commands/callout.js";
import { teamsPickedText } from "../../src/lib/joinPosts.js";
import { setupReply } from "../../src/commands/ghosts.js";
import type { SchedulePostState } from "@ready-check/core/raidNights.js";
import { payloadText } from "../../../../test/discord.js";

const GUILD = "[Verify](https://x)";
const TEAM = "[Team](https://y)";
const TITLE = "[Free gold](https://z)";

/** A `[…](` whose brackets aren't escaped: Discord would draw a link. */
const MASKED_LINK = /(?<!\\)\[[^\]]*(?<!\\)\]\(/;
const noLink = (text: string) => expect(text, text).not.toMatch(MASKED_LINK);

describe("names with brackets never make a link", () => {
  it("in the text tables' lines that name a guild or team", () => {
    for (const line of [
      POST_TEXT.nextUpLabel(TEAM),
      POST_TEXT.nothing(TEAM),
      POST_TEXT.footer(TEAM),
      MY_TEXT.header(TEAM),
      MY_TEXT.notOnTeam(TEAM),
      POST_TEXT.removed(TEAM),
      CHAR_TEXT.label(GUILD),
      CHAR_TEXT.specsLabel(GUILD),
      CHAR_TEXT.placeOn("Raider", TEAM),
      CHAR_TEXT.notJoined(GUILD, "the join post"),
      CHAR_TEXT.taken("Aldric Dawnward", GUILD),
      CALLOUT_TEXT.notOnTeam(TEAM),
      teamsPickedText(GUILD, [TEAM]),
      teamsPickedText(GUILD, null),
      setupReply({ guildName: GUILD, teamName: TEAM, madeGuild: true, madeTeam: true }),
    ]) {
      noLink(line);
    }
  });

  it("in a drawn schedule post, with a raid titled with a link", () => {
    const startsAt = new Date(Date.now() + 86_400_000);
    const night = {
      id: "00000000-0000-4000-8000-000000000001",
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3 * 3_600_000),
      weekly: true,
      kind: "MANDATORY" as const,
      movedFrom: null,
      cancelled: false,
      raids: [
        { instance: "ONY", size: 40, title: TITLE, cancelled: false },
        { instance: "ONY", size: 40, title: null, cancelled: true },
      ],
      raidersOut: 0,
      trialsOut: 0,
      signedUp: 0,
      outIds: [],
    };
    const state: SchedulePostState = {
      teamId: "00000000-0000-4000-8000-000000000002",
      teamName: TEAM,
      guildId: "00000000-0000-4000-8000-000000000003",
      guildName: GUILD,
      timezone: "America/Chicago",
      serverId: "111111111111111111",
      channelId: null,
      messageId: null,
      raiders: 0,
      trials: 0,
      next: night,
      coming: [{ ...night, id: "00000000-0000-4000-8000-000000000004", startsAt: new Date(startsAt.getTime() + 7 * 86_400_000), endsAt: new Date(startsAt.getTime() + 7 * 86_400_000 + 3 * 3_600_000) }],
      raidNights: [{ ...night, id: "00000000-0000-4000-8000-000000000004", startsAt: new Date(startsAt.getTime() + 7 * 86_400_000), endsAt: new Date(startsAt.getTime() + 7 * 86_400_000 + 3 * 3_600_000) }],
      offNights: [],
    };
    const text = payloadText(drawSchedulePost(state, []));
    expect(text).toContain("Free gold");
    noLink(text);
    noLink(payloadText(drawSchedulePost({ ...state, next: undefined, raidNights: [] }, [])));

    // The site and the night are linked only while raiders can sign in there (the coordinator, 2026-12-30).
    const links = () => JSON.stringify(drawSchedulePost(state, [], new Date(), "https://example.test/").components.map((c) => c.toJSON()));
    setFeatures({ raidersOnSite: false });
    expect(links()).not.toContain("https://example.test/");
    setFeatures({ raidersOnSite: true });
    expect(links()).toContain('"url":"https://example.test/"');
    expect(links()).toContain("https://example.test/night?id=");
    setFeatures();
  });
});
