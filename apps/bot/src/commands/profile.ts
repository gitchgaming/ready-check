import { MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";
import { prisma } from "@ready-check/core/db.js";
import { AccessDenied, type Actor } from "@ready-check/core/accessControl.js";
import { CharacterNameTaken, CharacterRemoved, editCharacter, InvalidCharacterName, InvalidCharacterSpecs } from "@ready-check/core/characters.js";
import { SPECS } from "@ready-check/core/specs.js";
import { personFor } from "../lib/people.js";
import { CLASS_NAME } from "../lib/rosterView.js";
import { directoryOf } from "./join.js";

// Piece 6's small /profile: a person fixes their own character's name or
// specs (character.manageOwn), privately. With no change it lists their
// characters. Class can't change here (core refuses it while rostered, and
// a typo in class is rare); every picker is autocomplete, valued by id or
// by the class's own spec names.

export const PROFILE_TEXT = {
  heading: "### Your characters",
  none: "You have no characters yet. Ask to join a guild with /join to make your first.",
  line: (name: string, wowClass: string, main: string, off: string | null) => `- **${name}** · ${wowClass} · ${main}${off ? `, off-spec ${off}` : ""}`,
  how: "-# Fix a name or spec with /profile character: and the parts to change.",
  saved: (name: string) => `Saved. Your character is now **${name}**.`,
  nothing: "That's what it says already, so nothing changed.",
  badName: (field: "first" | "last") => `${field === "first" ? "First" : "Last"} name: 2 to 12 letters, as the game shows them. Accents are fine.`,
  taken: "That name is taken in one of your guilds. Check the spelling.",
  badSpec: "Pick a spec from the list for that character's class, and an off-spec that isn't the same.",
  gone: "That character was removed.",
  notYours: "That isn't one of your characters.",
  noOff: "No off-spec",
  wentWrong: "Something went wrong handling that.",
} as const;

export const data = new SlashCommandBuilder()
  .setName("profile")
  .setDescription("See your characters, or fix one's name or specs (privately)")
  .addStringOption((o) => o.setName("character").setDescription("The character to fix").setAutocomplete(true))
  .addStringOption((o) => o.setName("first").setDescription("Its first name, as in game").setMaxLength(12))
  .addStringOption((o) => o.setName("last").setDescription("Its last name, as in game").setMaxLength(12))
  .addStringOption((o) => o.setName("main").setDescription("Its main spec").setAutocomplete(true))
  .addStringOption((o) => o.setName("off").setDescription("Its off-spec (Dual Spec), or none").setAutocomplete(true));

const roleWord = { TANK: "Tank", HEALER: "Healer", DAMAGE: "Damage" } as const;
const specWord = (s: { spec: string; role: keyof typeof roleWord }) => `${s.spec} (${roleWord[s.role]})`;
const privately = { flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] as [] } } as const;
const live = (personId: string) =>
  prisma.character.findMany({ where: { personId, removedAt: null }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { specs: true } });

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const focused = interaction.options.getFocused(true);
  const typed = String(focused.value).toLowerCase();
  const person = await personFor(interaction.user);
  const mine = await live(person.id);
  if (focused.name === "character") {
    const choices = mine.map((c) => ({ name: `${c.firstName} ${c.lastName} · ${CLASS_NAME[c.class]}`, value: c.id }));
    return void (await interaction.respond(choices.filter((c) => c.name.toLowerCase().includes(typed)).slice(0, 25)));
  }
  const picked = interaction.options.get("character")?.value;
  const character = mine.find((c) => c.id === picked) ?? (mine.length === 1 ? mine[0] : undefined);
  if (!character) return void (await interaction.respond([]));
  const specs = SPECS[character.class].map((s) => ({ name: specWord(s), value: s.spec }));
  const choices = focused.name === "off" ? [{ name: PROFILE_TEXT.noOff, value: "none" }, ...specs] : specs;
  await interaction.respond(choices.filter((c) => c.name.toLowerCase().includes(typed)).slice(0, 25));
}

async function listText(personId: string): Promise<string> {
  const mine = await live(personId);
  if (mine.length === 0) return PROFILE_TEXT.none;
  const lines = mine.map((c) => {
    const main = c.specs.find((s) => s.slot === "MAIN");
    const off = c.specs.find((s) => s.slot === "OFF");
    return PROFILE_TEXT.line(`${c.firstName} ${c.lastName}`, CLASS_NAME[c.class], main ? specWord(main) : "", off ? specWord(off) : null);
  });
  return [PROFILE_TEXT.heading, ...lines, PROFILE_TEXT.how].join("\n");
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const person = await personFor(interaction.user);
  const actor: Actor = { kind: "person", person };
  const mine = await live(person.id);
  const picked = interaction.options.getString("character") ?? (mine.length === 1 ? mine[0]!.id : null);
  const first = interaction.options.getString("first");
  const last = interaction.options.getString("last");
  const main = interaction.options.getString("main");
  const off = interaction.options.getString("off");
  const edit = {
    ...(first !== null ? { firstName: first } : {}),
    ...(last !== null ? { lastName: last } : {}),
    ...(main !== null ? { main } : {}),
    ...(off !== null ? { off: off === "none" ? null : off } : {}),
  };
  if (!picked || Object.keys(edit).length === 0) return void (await interaction.reply({ content: await listText(person.id), ...privately }));
  const character = mine.find((c) => c.id === picked);
  if (!character) return void (await interaction.reply({ content: PROFILE_TEXT.notYours, ...privately }));
  try {
    const before = JSON.stringify([character.firstName, character.lastName, character.specs.map((s) => [s.slot, s.spec]).sort()]);
    const saved = await editCharacter(directoryOf(interaction), actor, character.id, edit);
    const after = JSON.stringify([saved.firstName, saved.lastName, saved.specs.map((s) => [s.slot, s.spec]).sort()]);
    const head = before === after ? PROFILE_TEXT.nothing : PROFILE_TEXT.saved(`${saved.firstName} ${saved.lastName}`);
    await interaction.reply({ content: `${head}\n\n${await listText(person.id)}`, ...privately });
  } catch (err) {
    const text =
      err instanceof InvalidCharacterName
        ? PROFILE_TEXT.badName(err.field)
        : err instanceof CharacterNameTaken
          ? PROFILE_TEXT.taken
          : err instanceof InvalidCharacterSpecs
            ? PROFILE_TEXT.badSpec
            : err instanceof CharacterRemoved
              ? PROFILE_TEXT.gone
              : err instanceof AccessDenied
                ? PROFILE_TEXT.notYours
                : undefined;
    if (!text) console.error("/profile:", err);
    await interaction.reply({ content: text ?? PROFILE_TEXT.wentWrong, ...privately });
  }
}
