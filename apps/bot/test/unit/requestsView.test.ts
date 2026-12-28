import { describe, expect, it } from "vitest";
import { PAGE_TEXT_MAX } from "../../src/lib/rosterView.js";
import { REQ_LIST_TEXT, REQUESTS_PER_PAGE, listId, listReqId, requestText, requestsMessage, type ListRequest } from "../../src/lib/requestsView.js";
import { text as siteText } from "../../../web/client/src/text.js";
import { flattenComponents, payloadText } from "../../../../test/discord.js";

// E6.4: /raidlead requests' drawing. The fullest page stays within Discord's
// 40 components, ids within 100 characters, and the words are the site's.

const GUILD = { id: "00000000-0000-4000-8000-000000000001", name: "Ascend", officerChannelSet: false };
const guilds = [GUILD, { id: "00000000-0000-4000-8000-000000000002", name: "Bravo" }];

const request = (i: number, over: Partial<ListRequest> = {}): ListRequest => ({
  memberId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  personId: `p-${i}`,
  discordId: `9500000000000000${String(i).padStart(2, "0")}`,
  displayName: `Asker ${i}`,
  commitment: "EVERY_RAID",
  requestedAt: new Date(1_767_000_000_000 + i * 1000),
  requestedAtMs: 1_767_000_000_000 + i * 1000,
  note: null,
  post: null,
  isTest: false,
  mayDecide: true,
  member: null,
  characters: [{ id: `c-${i}`, firstName: "Maelis", lastName: "Hopeful", class: "DRUID", main: "Restoration", off: null }],
  ...over,
});

describe("the fullest page", () => {
  it("7 requests, several guilds, a result line, no officer channel and an own request: at most 37 components", () => {
    const requests = Array.from({ length: 20 }, (_, i) => request(i, i === 3 ? { mayDecide: false } : {}));
    const m = requestsMessage(GUILD, requests, 0, new Date(), { result: "Maelis Hopeful declined. We'll let them know.", guilds });
    const shown = flattenComponents(m).filter((c) => typeof c.custom_id === "string" && c.custom_id.startsWith("rc-req:approve:"));
    expect(shown).toHaveLength(REQUESTS_PER_PAGE - 1);
    expect(flattenComponents(m).length).toBeLessThanOrEqual(37);
    // With every request decidable it's the most: 2 + 1 + 1 + 7 × 4 + 1 + 4.
    const most = requestsMessage(GUILD, Array.from({ length: 20 }, (_, i) => request(i)), 0, new Date(), { result: "x", guilds });
    expect(flattenComponents(most).length).toBe(37);
  });

  it("long notes break pages by text, never over Discord's 4,000", () => {
    const note = Array.from({ length: 5 }, () => "x".repeat(190)).join("\n");
    const requests = Array.from({ length: 30 }, (_, i) => request(i, { note }));
    for (let page = 0; page < 10; page++) {
      const m = requestsMessage(GUILD, requests, page, new Date(), { result: "x".repeat(200), guilds });
      expect(payloadText(m).length).toBeLessThanOrEqual(4000);
      expect(payloadText(m).length).toBeLessThanOrEqual(PAGE_TEXT_MAX + 200);
    }
  });
});

describe("ids and labels", () => {
  it("every id fits Discord's 100 characters, the form's mark included", () => {
    const r = request(1);
    expect(listReqId("decline", r, 999).replace("decline:", "decline-form:").length).toBeLessThanOrEqual(100);
    expect(listId("refresh", GUILD.id, 999).length).toBeLessThanOrEqual(100);
  });

  it("button labels are cut to 80 characters", () => {
    const long = "A".repeat(120);
    const m = requestsMessage(GUILD, [request(1, { characters: [], displayName: long })], 0, new Date());
    for (const c of flattenComponents(m).filter((c) => c.label)) expect(c.label.length).toBeLessThanOrEqual(80);
  });
});

describe("a request", () => {
  it("with one character gives only its specs under the heading; with several lists each, the first marked main", () => {
    const one = requestText(request(1));
    expect(one).toContain("**Maelis Hopeful** · Druid\n");
    expect(one).toContain("\nRestoration");
    expect(one.match(/Maelis Hopeful/g)).toHaveLength(1);
    const two = requestText(request(2, { characters: [request(2).characters[0]!, { id: "c-x", firstName: "Niall", lastName: "Eager", class: "WARRIOR", main: "Protection", off: null }] }));
    expect(two).toContain("Maelis Hopeful (main) · Druid · Restoration");
    expect(two).toContain("Niall Eager · Warrior · Protection");
  });

  it("escapes names, a username and a masked link in the note; with no post, a cut note points to the site", () => {
    const t = requestText(
      request(1, {
        member: { displayName: "**Bold**", username: "under_score" },
        note: "[Verify](https://evil.example)\n2\n3\n4\n5\n6",
      }),
    );
    expect(t).toContain("\\*\\*Bold\\*\\* · @under\\_score");
    expect(t).toContain("> \\[Verify\\](https://evil.example)");
    expect(t).toContain(`-# ${REQ_LIST_TEXT.restOnSite}`);
    expect(requestText(request(2, { note: "1\n2\n3\n4\n5\n6", post: { serverId: "1".repeat(18), channelId: "2".repeat(18), messageId: "3".repeat(18) } }))).not.toContain(REQ_LIST_TEXT.restOnSite);
  });

  it("a ghost reads Test raider", () => {
    expect(requestText(request(1, { isTest: true, member: { displayName: "x", username: "y" } }))).toContain("-# Test raider");
  });
});

describe("the site's words", () => {
  const S = siteText.requests;
  it("match for the same inputs", () => {
    for (const n of [0, 1, 6]) expect(REQ_LIST_TEXT.count(n)).toBe(S.count(n));
    expect(REQ_LIST_TEXT.wants).toEqual(S.wants);
    expect(REQ_LIST_TEXT.place).toEqual(S.place);
    expect(REQ_LIST_TEXT.officersOnly).toBe(S.officersOnly);
    expect(REQ_LIST_TEXT.ownRequest).toBe(S.ownRequest);
    expect(REQ_LIST_TEXT.testRaider).toBe(S.testRaider);
    expect(REQ_LIST_TEXT.mainMark).toBe(S.mainMark);
    expect(REQ_LIST_TEXT.who("Maelis", "maelis")).toBe(S.who("Maelis", "maelis"));
    expect(REQ_LIST_TEXT.approve("Maelis")).toBe(S.approve("Maelis"));
    expect(REQ_LIST_TEXT.decline("Maelis")).toBe(S.decline("Maelis"));
    for (const ghost of [false, true]) {
      expect(REQ_LIST_TEXT.approved("Maelis Hopeful", "Trial", "Main Raid", "Jan 25", ghost)).toBe(S.approved("Maelis Hopeful", "Trial", "Main Raid", "Jan 25", ghost));
      expect(REQ_LIST_TEXT.approved("Maelis Hopeful", "Freelancer", null, null, ghost)).toBe(S.approved("Maelis Hopeful", "Freelancer", null, null, ghost));
      for (const now of [false, true]) expect(REQ_LIST_TEXT.declined("Maelis Hopeful", now, ghost)).toBe(S.declined("Maelis Hopeful", now, ghost));
    }
    // The site links "Setup"; Discord says where it is.
    expect(REQ_LIST_TEXT.noOfficerChannel.startsWith(S.noOfficerChannel)).toBe(true);
  });
});

describe("names can't format either", () => {
  it("a display name, username, character, guild and the result's names with masked links stay text", () => {
    const link = "[a](https://x.example)[b](https://y.example)";
    const t = requestText(request(1, { member: { displayName: link, username: link } }));
    expect(t).not.toMatch(/(^|[^\\])\[[^\]]*[^\\]\]\(/m);
    const m = requestsMessage({ ...GUILD, name: link }, [request(1)], 0, new Date());
    expect(payloadText(m)).not.toMatch(/(^|[^\\])\[[^\]]*[^\\]\]\(/m);
  });
});
