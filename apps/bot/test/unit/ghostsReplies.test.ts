import { describe, expect, it } from "vitest";
import { noTeamReply, setupReply } from "../../src/commands/ghosts.js";

// What /ghosts setup and /ghosts add say, so the owner always learns which
// guild and team ghosts go to, and what to run when there's no team.

describe("/ghosts setup's reply", () => {
  it("names the guild and team it made or found", () => {
    expect(setupReply({ guildName: "Test Guild", teamName: "Test Team", madeGuild: true, madeTeam: true })).toBe(
      "Made the guild **Test Guild** with the team **Test Team**. `/ghosts add` puts ghosts there.",
    );
    expect(setupReply({ guildName: "Mine", teamName: "Test Team", madeGuild: false, madeTeam: true })).toBe(
      "Added the team **Test Team** to **Mine**. `/ghosts add` puts ghosts there.",
    );
    expect(setupReply({ guildName: "Mine", teamName: "Main Raid", madeGuild: false, madeTeam: false })).toBe(
      "**Mine** already has a team, **Main Raid**. `/ghosts add` can use it.",
    );
  });

  it("escapes markdown in names", () => {
    expect(setupReply({ guildName: "*Bold*", teamName: "Test Team", madeGuild: false, madeTeam: true })).toContain("**\\*Bold\\***");
  });
});

describe("/ghosts add with no team to use", () => {
  it("points to /ghosts setup when the guild has no team", () => {
    expect(noTeamReply({ name: "Mine", teams: [] }, null)).toBe("**Mine** has no team yet. Run `/ghosts setup` to add one.");
    expect(noTeamReply({ name: "Mine", teams: [] }, "Test Team")).toBe("**Mine** has no team yet. Run `/ghosts setup` to add one.");
  });

  it("names the guild when a typed team isn't in it", () => {
    expect(noTeamReply({ name: "Mine", teams: [{}] }, "Nope")).toBe("No team called **Nope** in **Mine**.");
  });

  it("asks for a pick when there are several", () => {
    expect(noTeamReply({ name: "Mine", teams: [{}, {}] }, null)).toBe("Pick a team with `team:`.");
  });
});
