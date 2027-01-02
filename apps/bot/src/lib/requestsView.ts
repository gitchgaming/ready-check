// The line an officer sees after deciding a join request on Discord, in the
// site's words (text.requests.approved and declined), which a test checks
// for the same inputs. The requests list that also lived here (E6.4,
// /raidlead requests) went with /raidlead: officers use the Requests page.

export const REQ_LIST_TEXT = {
  place: { RAIDER: "Raider", TRIAL: "Trial", FREE_LANCER: "Freelancer" } as const,
  /** The site's text.requests.approved, with a Discord timestamp for the review date. */
  approved: (name: string, place: string, team: string | null, review: string | null, ghost: boolean) =>
    `${name} approved as ${place}${
      team ? ` on ${team}${review ? `, review ${review}` : ""}.` : "."
    }${ghost ? "" : " We'll let them know."}`,
  declined: (name: string, now: boolean, ghost: boolean) =>
    `${name} declined.${now ? " They can ask again straight away." : ""}${ghost ? "" : " We'll let them know."}`,
} as const;
