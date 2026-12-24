import { beforeEach, describe, expect, it } from "vitest";
import { autocomplete } from "../../src/commands/ghosts.js";
import { fakeAutocomplete, fakeGuild } from "../../../../test/discord.js";
import { DISCORD_SERVER_ID, makeForeverTeam, makeGuild, resetForever } from "../../../../test/forever.js";

beforeEach(resetForever);

describe("/ghosts team picker", () => {
  it("lists the server's teams, filtered by what's typed, with the team id as the value", async () => {
    const guild = await makeGuild();
    const raid = await makeForeverTeam(guild, { name: "Main Raid" });
    const alt = await makeForeverTeam(guild, { name: "Alt Runs" });
    const server = fakeGuild({ id: DISCORD_SERVER_ID });

    const all = fakeAutocomplete({ commandName: "ghosts", subcommand: "add", guild: server, focused: "team", options: { team: "" } });
    await autocomplete(all);
    expect(all.responses[0]).toEqual(
      expect.arrayContaining([
        { name: "Main Raid", value: raid.id },
        { name: "Alt Runs", value: alt.id },
      ]),
    );

    const typed = fakeAutocomplete({ commandName: "ghosts", subcommand: "add", guild: server, focused: "team", options: { team: "main" } });
    await autocomplete(typed);
    expect(typed.responses).toEqual([[{ name: "Main Raid", value: raid.id }]]);
  });

  it("lists nothing in a server without a guild", async () => {
    const other = fakeAutocomplete({ commandName: "ghosts", guild: fakeGuild({ id: "elsewhere" }), focused: "team", options: { team: "" } });
    await autocomplete(other);
    expect(other.responses).toEqual([[]]);
  });
});
