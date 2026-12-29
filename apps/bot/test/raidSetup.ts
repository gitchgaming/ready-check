import { prisma } from "@ready-check/core/db.js";
import type { Actor } from "@ready-check/core/accessControl.js";
import { setSchedulePostChannel } from "@ready-check/core/discordPosts.js";
import { addWeeklyNight, addWeeklyRaid } from "@ready-check/core/raidNights.js";
import { memberDirectory } from "../src/lib/memberDirectory.js";
import { discordPostsIdle, queueSweep } from "../src/lib/discordPosts.js";

// Officers set up raid nights and the schedule post on the site since
// /raidlead went; the bot's tests do the same through core, as the site does.

type Client = Parameters<typeof memberDirectory>[0];
type Directory = ReturnType<typeof memberDirectory>;
/** A fake client's directory, or a test's own directory as it is. */
const dir = (from: unknown): Directory => (from && typeof from === "object" && "guilds" in from ? memberDirectory(from as Client) : (from as Directory));

async function officer(discordId: string): Promise<Actor> {
  const person = await prisma.person.findFirstOrThrow({ where: { discordId } });
  return { kind: "person", person };
}

/** A weekly night (weekday 1 is Monday) at hour:minute, with raids; returns its id. */
export async function weeklyNight(client: unknown, officerId: string, teamId: string, weekday: number, hour: number, minute = 0, raids: string[] = []) {
  const directory = dir(client);
  const actor = await officer(officerId);
  const night = await addWeeklyNight(directory, actor, { teamId, weekday, hour, minute });
  for (const instance of raids) await addWeeklyRaid(directory, actor, { teamNightId: night.id, instance });
  return night.id;
}

/** A weekly raid on a weekly night. */
export async function weeklyRaid(client: unknown, officerId: string, teamNightId: string, instance: string) {
  return addWeeklyRaid(dir(client), await officer(officerId), { teamNightId, instance });
}

/** Chooses the team's schedule post channel, as the site does, and lets the bot post it. */
export async function postSchedule(client: unknown, officerId: string, teamId: string, channelId: string, directory: unknown = client) {
  await setSchedulePostChannel(dir(directory), await officer(officerId), { teamId, channelId });
  await queueSweep(client as never);
  await discordPostsIdle();
}

/** Cancels a dated night, as the site's Cancel night does. */
export async function cancelNightAs(client: unknown, officerId: string, raidNightId: string) {
  const { cancelNight } = await import("@ready-check/core/raidNights.js");
  return cancelNight(dir(client), await officer(officerId), raidNightId);
}

/** Chooses the post's channel without sweeping (for refusals and races). */
export async function chooseScheduleChannel(client: unknown, discordId: string, teamId: string, channelId: string) {
  return setSchedulePostChannel(dir(client), await officer(discordId), { teamId, channelId });
}
