// The Roles step on a server with hundreds of roles (owner feedback,
// 2026-12-30): the picked ones, a few likely ones, and a search for the rest.
import { describe, expect, it } from "vitest";
import { ROLES_ALL, ROLES_FOUND, ROLES_LIKELY, shownRoles } from "../../client/src/setup/roleList.js";
import type { ServerRole } from "../../client/src/session.js";

const role = (i: number, extra: Partial<ServerRole> = {}): ServerRole => ({
  id: `r${i}`,
  name: `Role ${i}`,
  position: i,
  color: null,
  mappable: true,
  youHold: false,
  holders: 1,
  ...extra,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => role(i + 1));

describe("shownRoles", () => {
  it("shows every role, with no search, on a small server", () => {
    const roles = [...many(ROLES_ALL - 1), role(99, { name: "@everyone", mappable: false, reason: "everyone" }), role(98, { reason: "managed" })];
    const shown = shownRoles(roles, "OFFICER", "");
    expect(shown.searchable).toBe(false);
    expect(shown.roles).toHaveLength(ROLES_ALL);
    expect(shown.roles.some((r) => r.reason === "managed")).toBe(false);
  });

  it("on a big server: the picked ones first, then likely ones, and counts the rest", () => {
    const roles = [...many(200), role(500, { name: "Officer" }), role(501, { name: "Raid Leader", mappedAs: "OFFICER" }), role(502, { name: "Guild Master", mappedAs: "GUILD_LEADER" }), role(503, { name: "@everyone", mappable: false, reason: "everyone" })];
    const shown = shownRoles(roles, "OFFICER", "");
    expect(shown.searchable).toBe(true);
    expect(shown.total).toBe(204);
    expect(shown.roles[0]!.name).toBe("Raid Leader");
    expect(shown.roles[1]!.name).toBe("Officer");
    expect(shown.roles).toHaveLength(1 + ROLES_LIKELY);
    expect(shown.roles.some((r) => r.name === "@everyone")).toBe(false);
    expect(shown.hidden).toBe(204 - 1 - ROLES_LIKELY);
    expect(shown.roles.some((r) => r.mappedAs === "GUILD_LEADER")).toBe(false);
    expect(shownRoles(roles, "GUILD_LEADER", "").roles[0]!.name).toBe("Guild Master");
  });

  it("puts roles they hold ahead of others", () => {
    const roles = [...many(50), role(7, { id: "mine", name: "Mine", youHold: true, position: 0 })];
    expect(shownRoles(roles, "GUILD_LEADER", "").roles[0]!.id).toBe("mine");
  });

  it("searches by name, ignoring capitals, keeps the picked ones, and caps the results", () => {
    const roles = [...many(200), role(600, { name: "Officers", mappedAs: "OFFICER" })];
    const found = shownRoles(roles, "OFFICER", "  ROLE 1");
    expect(found.roles[0]!.name).toBe("Officers");
    expect(found.roles).toHaveLength(1 + ROLES_FOUND);
    expect(found.roles.slice(1).every((r) => r.name.startsWith("Role 1"))).toBe(true);
    expect(found.hidden).toBe(111 - ROLES_FOUND);
    const none = shownRoles(roles, "OFFICER", "zzz");
    expect(none.roles.map((r) => r.name)).toEqual(["Officers"]);
    expect(none.hidden).toBe(0);
  });
});

describe("shownRoles for someone who can't change roles", () => {
  it("shows only the picked ones, with no search", () => {
    const roles = [...many(40), role(700, { name: "Officers", mappedAs: "OFFICER" })];
    expect(shownRoles(roles, "OFFICER", "", false)).toMatchObject({ searchable: false, roles: [{ name: "Officers" }] });
  });
});
