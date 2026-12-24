import { describe, expect, it } from "vitest";
import { commandList } from "../../src/commands/index.js";

// Every option that names an existing record (a team, raid, character,
// member, guild or night) is an autocomplete picker, never a box to type
// into (CLAUDE.md → Decisions to keep). This walks every command, staging's
// included, so a new command can't forget it.

const RECORD_OPTIONS = /^(team|raid|character|char|member|player|guild|night|main|alt)s?$/;
const STRING = 3;
const SUBCOMMAND = 1;
const GROUP = 2;

interface Option {
  type: number;
  name: string;
  autocomplete?: boolean;
  options?: Option[];
}

function recordOptions(options: Option[] = [], path: string[] = []): { path: string; option: Option }[] {
  return options.flatMap((o) =>
    o.type === SUBCOMMAND || o.type === GROUP
      ? recordOptions(o.options, [...path, o.name])
      : RECORD_OPTIONS.test(o.name) && o.type === STRING
        ? [{ path: [...path, o.name].join(" "), option: o }]
        : [],
  );
}

describe("command options that name a record", () => {
  const commands = commandList({ GHOSTS_ENABLED: "1", RAILWAY_ENVIRONMENT_NAME: "staging" });
  const cases = commands.flatMap((c) => {
    const json = c.data.toJSON() as { name: string; options?: Option[] };
    return recordOptions(json.options).map(({ path, option }) => ({ where: `/${json.name} ${path}`, option, command: c }));
  });

  it("exist in at least one command (so this test checks something)", () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases.map((c) => [c.where, c] as const))("%s is an autocomplete picker", (_where, c) => {
    expect(c.option.autocomplete).toBe(true);
    expect(c.command.autocomplete, "the command needs an autocomplete handler").toBeTypeOf("function");
  });
});
