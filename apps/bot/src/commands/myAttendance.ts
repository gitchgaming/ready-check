import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
} from "discord.js";
import type { MyNight, MyTeam } from "@ready-check/core/callOuts.js";
import { raidTime } from "@ready-check/core/time.js";
import { escapeName } from "../lib/escape.js";
import { POST_IDS, raidsShort } from "../lib/schedulePosts.js";
import { nightLabel } from "../lib/serverTeams.js";
import { frontPage } from "./site.js";

// My attendance (the MVP canvas's "My attendance in Discord" page, owner
// 2026-12-30): one private message with the person's own status on each
// coming night and one button each. A press updates the same message with a
// line on top saying what changed, and no Undo: the button beside the night
// now offers the way back. Ids, all parsed strictly in callout.ts:
//   rc-att:my:<teamId|all> (the post's My attendance; /attendance is "all")
//   rc-att:mset:<teamId|all>:<nightId>:<out|in|on|off> (a night's button)
//   rc-att:mpick:<teamId|all>:<fp> (later raid nights to call out of, in a dropdown)
//   rc-att:mjoin:<teamId|all>:<fp> (later nights to sign up for, in a dropdown)
// At most MY_SHOWN nights fit Discord's 40 components: raid nights first,
// then Optional nights, with every later night in the dropdowns.

export const MY_SHOWN = 8;
/** Off-night raids keep at least this many of the shown places when there are some. */
const OFF_KEPT = 3;

export const MY_TEXT = {
  header: (team: string | null) => `-# **${team ? `${escapeName(team).toUpperCase()} · ` : ""}YOUR ATTENDANCE**`,
  inOf: (inn: number, of: number) => `You're in for **${inn} of the next ${of}** raid night${of === 1 ? "" : "s"}.`,
  signedUpOf: (n: number, of: number) => `You're signed up for **${n} of the next ${of}** raid night${of === 1 ? "" : "s"}.`,
  noRaidNights: "No raid nights coming up yet.",
  // Every night starts with one mark, so they line up in a column (owner, 2027-01-01); the button says the rest.
  markIn: "✅",
  markOut: "❌",
  markBench: "🟦", // not coming yet: it turns into ✅ once an officer brings them in
  markNotSignedUp: "⬜",
  markCancelled: "🚫",
  // Only what a mark can't say gets words, after the raids.
  onBench: "On the bench",
  cancelled: "Cancelled",
  offNights: "-# **OPTIONAL**",
  optionalRaid: "Optional · ",
  further: "**Further ahead?** Pick any later raid nights to call out of.",
  furtherSignUp: "**Further ahead?** Pick any later nights to sign up for.",
  furtherBoth: "**Further ahead?** Pick any later nights to call out of or sign up for.",
  placeholder: "Call out of later nights…",
  signUpPlaceholder: "Sign up for later nights…",
  footer: "-# Changes show on the schedule post straight away. Times show in your own timezone.",
  callOut: "Call out",
  imIn: "I'm in",
  signUp: "Sign up",
  leave: "Leave",
  howItWorks: "How it works",
  openSite: "Open the site",
  // The line on top after a press.
  nowOut: (when: string) => `❌ You're out for ${when}.`,
  nowIn: (when: string) => `✅ You're back in for ${when}.`,
  nowSignedUp: (when: string) => `✅ You're signed up for ${when}.`,
  nowOnBench: (when: string) => `🟦 You're signed up for ${when}, on the bench.`,
  nowLeft: (when: string) => `You left ${when}.`,
  started: (when: string) => `${when} has started, so it can't change here. Tell an officer if your plans changed.`,
  nothingChanged: "Nothing changed.",
  notOnTeam: (team: string) => `You're not on ${escapeName(team)}, so there's nothing to call out of. Want to raid with us? Ask to join, and an officer will place you.`,
  notOnAnyTeam: "You're not on a team here, so there's nothing to call out of. Want to raid with us? Ask to join, and an officer will place you.",
} as const;

export const MY_IDS = {
  open: (scope: string) => `rc-att:my:${scope}`,
  set: (scope: string, nightId: string, to: "out" | "in" | "on" | "off") => `rc-att:mset:${scope}:${nightId}:${to}`,
  pick: (scope: string, fp: string) => `rc-att:mpick:${scope}:${fp}`,
  join: (scope: string, fp: string) => `rc-att:mjoin:${scope}:${fp}`,
} as const;

/** `ask`: they sign up for it (an Optional night, or any night for a Freelancer) instead of calling out. */
type Shown = { optional: boolean; team: MyTeam; night: MyNight; ask: boolean; signedUp: boolean; isIn: boolean; mark: string; note?: string };

const live = (n: MyNight) => !n.cancelled && n.raids.some((r) => !r.cancelled);

/** What the message shows, and the later nights for the dropdowns: those they call out of, and those they sign up for. */
export function myNights(teams: MyTeam[]): { raid: Shown[]; off: Shown[]; later: Shown[]; laterSignUps: Shown[] } {
  const by = (a: Shown, b: Shown) => a.night.startsAt.getTime() - b.night.startsAt.getTime() || a.night.id.localeCompare(b.night.id);
  // A night with no raids expects nobody; one they're out of stays, so they can come back.
  const raid = teams.flatMap((team) => team.nights.filter((n) => live(n) || n.out || n.signedUp || n.cancelled).map((night) => {
    const ask = team.type === "FREE_LANCER";
    const isIn = ask ? night.broughtIn : !night.out;
    const onBench = ask && night.signedUp && !night.broughtIn;
    const mark = isIn ? MY_TEXT.markIn : onBench ? MY_TEXT.markBench : ask ? MY_TEXT.markNotSignedUp : MY_TEXT.markOut;
    return { optional: false, team, night, ask, signedUp: night.signedUp, isIn, mark, ...(onBench ? { note: MY_TEXT.onBench } : {}) };
  })).sort(by);
  const off = teams.flatMap((team) => (team.offNights ?? []).filter((n) => live(n) || n.signedUp).map((night) => ({ optional: true, team, night, ask: true, signedUp: night.signedUp, isIn: night.signedUp, mark: night.signedUp ? MY_TEXT.markIn : MY_TEXT.markNotSignedUp }))).sort(by);
  const raidShown = Math.min(raid.length, MY_SHOWN - Math.min(off.length, OFF_KEPT));
  const offShown = Math.min(off.length, MY_SHOWN - raidShown);
  const later = raid.slice(raidShown).filter((s) => !s.ask && (live(s.night) || s.night.out)).slice(0, 25);
  const laterSignUps = [...raid.slice(raidShown).filter((s) => s.ask), ...off.slice(offShown)].filter((s) => live(s.night) || s.signedUp).sort(by).slice(0, 25);
  return { raid: raid.slice(0, raidShown), off: off.slice(0, offShown), later, laterSignUps };
}

const text = (content: string) => new TextDisplayBuilder().setContent(content);
const line = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const btn = (id: string, label: string, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

/** The private message. `said` is the line on top after a press; `fp` names the dropdown's list. */
export function drawMyAttendance(teams: MyTeam[], scope: string, said: string | undefined, fp: (ids: string[]) => string, raiders = false) {
  const { raid, off, later, laterSignUps } = myNights(teams);
  const several = teams.length > 1;
  const box = new ContainerBuilder().setAccentColor(0x5865f2);
  const counted = raid.filter((s) => live(s.night));
  // Someone who only signs up (a Freelancer everywhere here) is told how many they're signed up for.
  const asks = counted.length > 0 && counted.every((s) => s.ask);
  const inn = counted.filter((s) => (asks ? s.signedUp : s.isIn)).length;
  const head = [...(said ? [said, ""] : []), MY_TEXT.header(several ? null : (teams[0]?.teamName ?? null)), counted.length ? (asks ? MY_TEXT.signedUpOf : MY_TEXT.inOf)(inn, counted.length) : MY_TEXT.noRaidNights];
  box.addTextDisplayComponents(text(head.join("\n")));
  const row = (s: Shown) => {
    const when = `**${several ? `${escapeName(s.team.teamName)} · ` : ""}${raidTime(s.night.startsAt)}**`;
    const mark = s.night.cancelled ? MY_TEXT.markCancelled : s.mark;
    const note = s.night.cancelled ? MY_TEXT.cancelled : s.note;
    const words = `${mark} ${when}\n${[escapeName(raidsShort(s.night.raids)), note].filter(Boolean).join(" · ")}`;
    if (s.night.cancelled || (!live(s.night) && !s.night.out && !s.signedUp)) return box.addTextDisplayComponents(text(words));
    const press = s.ask
      ? s.signedUp
        ? btn(MY_IDS.set(scope, s.night.id, "off"), MY_TEXT.leave)
        : btn(MY_IDS.set(scope, s.night.id, "on"), MY_TEXT.signUp, ButtonStyle.Primary)
      : s.night.out
        ? btn(MY_IDS.set(scope, s.night.id, "in"), MY_TEXT.imIn, ButtonStyle.Success)
        : btn(MY_IDS.set(scope, s.night.id, "out"), MY_TEXT.callOut);
    return box.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(words)).setButtonAccessory(press));
  };
  if (raid.length) box.addSeparatorComponents(line());
  for (const s of raid) row(s);
  if (off.length) box.addSeparatorComponents(line()).addTextDisplayComponents(text(MY_TEXT.offNights));
  for (const s of off) row(s);
  const menuOf = (nights: Shown[], id: (scope: string, fp: string) => string, placeholder: string) =>
    new StringSelectMenuBuilder()
      .setCustomId(id(scope, fp(nights.map((s) => s.night.id))))
      .setPlaceholder(placeholder)
      .setMinValues(0)
      .setMaxValues(nights.length)
      .addOptions(
        nights.map(({ team, night, ask, signedUp, optional }) => ({
          label: `${several ? `${team.teamName} · ` : ""}${nightLabel(night.startsAt, team.timezone)}`.slice(0, 100),
          description: `${optional ? MY_TEXT.optionalRaid : ""}${raidsShort(night.raids)}`.slice(0, 100),
          value: night.id,
          default: ask ? signedUp : night.out,
        })),
      );
  if (later.length || laterSignUps.length) {
    box
      .addSeparatorComponents(line())
      .addTextDisplayComponents(text(!laterSignUps.length ? MY_TEXT.further : later.length ? MY_TEXT.furtherBoth : MY_TEXT.furtherSignUp));
    const menus = [...(later.length ? [menuOf(later, MY_IDS.pick, MY_TEXT.placeholder)] : []), ...(laterSignUps.length ? [menuOf(laterSignUps, MY_IDS.join, MY_TEXT.signUpPlaceholder)] : [])];
    for (const menu of menus) box.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
  }
  box.addSeparatorComponents(line()).addTextDisplayComponents(text(MY_TEXT.footer));
  const foot = new ActionRowBuilder<ButtonBuilder>().addComponents(btn(POST_IDS.help, MY_TEXT.howItWorks));
  const site = frontPage();
  if (site && raiders) foot.addComponents(new ButtonBuilder().setURL(site).setLabel(MY_TEXT.openSite).setStyle(ButtonStyle.Link));
  box.addActionRowComponents(foot);
  return { components: [box], flags: MessageFlags.IsComponentsV2 as const };
}
