// Every word the site shows people lives here, so wording stays consistent and
// can be reviewed in one place (phase 0c rule: user-facing text in one place).
/** "A", "A and B", "A, B and C": the same on both doors (the bot's rosterView). */
export function listNames(names: string[] | string): string {
  if (!Array.isArray(names)) return names;
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** "Main Raid", "Main Raid and Alt Raid", "A, B and C". */
const listAnd = (items: string[]): string => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

export const text = {
  appName: "Ready Check",
  tagline: "Raid nights, rosters and call-outs for your guild. Sign in with the Discord account you raid with.",
  onlyName: "Ready Check only learns your Discord name.",
  privacyLink: "Privacy",
  loading: "Loading…",
  close: "Close",
  beta: "Beta",
  signIn: "Sign in with Discord",
  // The front page for visitors who aren't signed in (owner's pick, option A, 2026-12-30).
  landing: {
    navLabel: "Front page",
    features: "Features",
    howItWorks: "How it works",
    comingSoon: "(coming soon)",
    signIn: "Sign in",
    headline: "Know who's coming before the pull.",
    lead: "Ready Check plans raid nights, rosters and attendance for WoW Forever guilds, on the web and in Discord.",
    featuresTitle: "What it does",
    cards: [
      { title: "Sign up in Discord", body: "Raiders say they're in or call out from the schedule post. Nothing new to install." },
      { title: "Raid nights, in every timezone", body: "Set your nights once. Each raider sees the time in their own zone." },
      { title: "Who's coming, by role", body: "Each night shows tanks, healers and damage, and who called out." },
      { title: "Your team's roster", body: "Every Raider and Trial, with their character, class and rank." },
      { title: "Set up in minutes", body: "Pick your officer roles and your team, and you're ready." },
    ],
    building: { title: "Lineup builder", body: "Fill each group and see which buffs you're missing.", tape: "Under construction", label: "Lineup builder, under construction." },
    notAffiliated: "Not affiliated with Blizzard Entertainment.",
  },
  signedInAs: (name: string) => `Signed in as ${name}`,
  signOut: "Sign out",
  account: "Account:",
  // After a session ends (expired, or access changed and it was ended).
  ended: "You've been signed out. Sign in again to continue.",
  switchAccount: "To use a different account, sign out of Discord in this browser first.",
  // The officer home page (D4).
  nextPages: "Raider and officer pages come next.",
  setupUnfinished: "Setup isn't finished. Carry on where you left off.",
  continueSetup: "Continue setup",
  // Every page's banner until a guild's required setup is saved (owner, 2026-12-30); phones get the short words.
  setupBanner: {
    wide: (step: string) => `Guild setup isn't finished. Next: ${String(step)}.`,
    short: "Setup isn't finished.",
    button: "Continue setup",
    buttonShort: "Continue",
    label: (step: string) => `Continue setup: ${String(step)}`,
  },
  ownerNext: "Next: set up your guild here.",
  // Home before setup is done (owner, 2026-12-30).
  setupStart: {
    startTitle: "Set up Ready Check",
    startBody: "A few minutes to get your guild going. You can change everything later in Settings.",
    steps: ["Name your guild", "Pick your Guild Leader and Officer roles", "Name your team", "Choose where join requests go"],
    startButton: "Start setup",
  },
  noGuild: "No guild set up yet.",
  serverLabel: (name: string) => `Server: ${name}`,
  unknownServer: "Server: unknown. Check the bot is still in that server.",
  leaderRoles: "Guild Leader roles",
  officerRoles: "Officer roles",
  noRoles: "None mapped yet",
  unknownRole: "Unknown role",
  unknownRoleNote: "Deleted, or the bot can't see it. Map a new role in guild setup.",
  editSetup: "Edit setup",
  viewRoster: "View roster",
  /** Freelancers with no team to sign up for: approved with Decide later, or every chosen team removed. */
  freelancersWithNoTeam: (n: number) => `${n === 1 ? "1 Freelancer has" : `${n} Freelancers have`} no team to sign up for yet.`,
  freelancersWithNoTeamDo: "Pick their teams on the Roster page.",
  freelancersAddTeamFirst: "The guild has no teams yet: add a team first, then pick their teams on the Roster page.",
  // The page for everyone the allowlist doesn't let in yet (D4).
  closedTitle: "Ready Check isn't open yet",
  /** When the server didn't say why. */
  closedBody: "Ready Check works through your guild's Discord server. Use /help there to see what you can do.",
  /** Slash commands in these lines show as code chips (CommandText in App.tsx). */
  /** The closed page, by why it's closed to them (the server says, about themselves only). */
  closed: {
    raiders_off: {
      title: "The website isn't open to raiders yet",
      body: "Your guild hasn't opened the website to raiders. Everything you need is in Discord: /attendance to call out, and /character for your character.",
    },
    waiting: {
      title: "Your request is waiting",
      body: "An officer will look at your request to join. You'll get a message in Discord when it's decided.",
    },
    not_member: {
      title: "Join your guild first",
      body: "You're not on your guild's roster yet. In your guild's Discord server, press Ask to join on the guild's join post, or use /join.",
    },
    no_server: {
      title: "Ready Check works through Discord",
      body: "Join your guild's Discord server, then press Ask to join on the guild's join post there.",
    },
  },
  officerHint: "Officer? Ask your guild leader to map the Officer role.",
  starting: "Ready Check is starting up. Try again in a minute.",
  busy: (seconds: number) => `Ready Check is busy. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`,
  stillBusy: "Ready Check is still busy. Try again in a moment.",
  unreachable: "Couldn't reach Ready Check. Check your connection and reload.",
  notFoundTitle: "There's no page here",
  // D6: live updates.
  live: {
    updatedNow: "Updated just now",
    updated: "A guild was updated by another officer.",
    paused: "Live updates paused. Reconnecting…",
    changedUnderYou: "Someone else changed this just now. Here's the latest.",
    accessChanged: "Your access changed while this page was open.",
  },
  // D5: the guild setup page.
  // E6.1: the menu on every signed-in page.
  menu: { label: "Pages", home: "Home", schedule: "Schedule", roster: "Roster", requests: "Requests", requestsWaiting: (n: number) => `Requests (${n})`, waitingSuffix: (n: number) => ` (${n})`, setup: "Settings", me: "My character", more: "More" },
  // E6.3: the requests page (join.decide: officers and guild leaders).
  // The public privacy page. Only what Ready Check does today.
  privacy: {
    title: "Privacy",
    intro: "Ready Check keeps a guild's raid roster and attendance for its officers. This is what it keeps about you, and who sees it.",
    sections: [
      {
        heading: "What Ready Check keeps",
        points: [
          "Your Discord account's ID and display name, so the bot and the website know it's you.",
          "Your characters: their names, classes and specs (MS and OS).",
          "Your place in the guild: whether you asked to join, were approved or declined, and which team you're on as a Raider or Trial.",
          "Your note to the officers when you ask to join, and an officer's reason if they decline.",
          "Which raid nights you called out of, which Optional nights you signed up for, and an officer's attendance marks after a night.",
          "Notes officers write about a character, which only that guild's officers see.",
          "A record of each change: who made it, when, and which records it touched.",
        ],
      },
      {
        heading: "Who sees it",
        points: [
          "Your guild's officers and guild leaders see everything above for their guild.",
          "Anyone who can read the schedule channel sees who called out of the next raid night, by character name and class.",
          "Raiders never see officers' notes, join requests, decline reasons or attendance marks.",
          "Officers see your Discord name on your join request. Everyone else sees your character's name.",
          "Each guild chooses whether its raiders can sign in to the website. Where they can, raiders see their team's roster, raid nights and who called out, by character name, class and spec, without changing anyone's but their own.",
        ],
      },
      {
        heading: "Signing in to the website",
        points: [
          "You never need to sign in: everything a raider does works in Discord.",
          "If you do, you sign in with Discord, and Ready Check asks only for your account's ID and name. It doesn't keep Discord's sign-in token.",
          "A sign-in lasts 30 days from when you last used it, and 90 days at most. Signing out ends it.",
          "Signing in keeps your Discord account's ID and display name, even if you aren't in any guild here. They stay until removing data is built.",
        ],
      },
      {
        heading: "Storage",
        points: [
          "Everything is kept in one database, with encrypted backups.",
          "Removing your data on request isn't built yet. Until it is, ask your guild's officers.",
        ],
      },
    ],
  },
  requests: {
    title: "Requests",
    officersOnly: "Only officers and guild leaders can decide join requests.",
    copyLink: "Copy link",
    copied: "Link copied",
    guildLabel: "Guild",
    count: (n: number) => (n === 0 ? "Nobody is waiting to join." : n === 1 ? "1 person is waiting." : `${n} people are waiting, oldest first.`),
    noOfficerChannel: "No officer channel is set, so requests aren't posted in Discord. A guild leader can set one in",
    finishSetup: "Finish setup to post requests in Discord.",
    setupLink: "Settings",
    /** "Lyra · @lyra"; a ghost is a test raider. */
    who: (displayName: string, username: string | null) => (username ? `${displayName} · @${username}` : displayName),
    testRaider: "Test raider",
    /** "asked 2 hours ago" (the full time is its hover title). */
    asked: (ago: string) => `asked ${ago}`,
    linkHint: "Each request has its own link. The Requests button on its Discord post opens it here.",
    wantsAs: "Wants to join as a ",
    wants: { EVERY_RAID: "Wants to join as a Raider", WHEN_FREE: "Wants to join as a Freelancer" } as const,
    mainMark: " (main)",
    noteLabel: "Note",
    openPost: "Open the post in Discord",
    approve: (first: string) => `Approve ${first}`,
    decline: (first: string) => `Decline ${first}`,
    declineShort: "Decline",
    cancel: "Cancel",
    close: "Close",
    placeLabel: "Place",
    place: { RAIDER: "Raider", TRIAL: "Trial", FREE_LANCER: "Freelancer" } as const,
    teamLabel: "Teams",
    /** Pick now or Decide later, the same two for every place. Change the words here only. */
    pickNow: "Pick now",
    decideLater: "Decide later",
    /** Over the team boxes under Pick now, so they read as part of it. */
    whichTeam: "Which team",
    whichTeams: "Which teams",
    tbdLine: "Welcome in the guild now. The officers pick a team soon.",
    freelancerLaterLine: "Welcome in the guild now. They can't sign up for a team until an officer picks their teams.",
    pickATeam: "Pick a team, or choose Decide later.",
    anyTeamLine: "Can sign up for any team, including teams added later.",
    someTeamsLine: (teams: string[] | string) => `Can sign up for ${listNames(teams)} only.`,
    joinsLine: (team: string, place: string) => `Joins ${team} as a ${place}.`,
    joinsTrialLine: (team: string, review: string) => `Joins ${team} as a Trial, up for review on ${review}.`,
    empty: "No one is waiting",
    emptyHint: "Post the Ask to join button in Discord so people can ask.",
    emptyLink: "Post the Ask to join button",
    listLabel: "Waiting requests",
    waitingHeader: (n: number) => `Waiting · ${n}`,
    backToList: "Requests",
    decidedMark: "Decided",
    listWants: { EVERY_RAID: "Raider", WHEN_FREE: "Freelancer" } as const,
    noTeamsLine: "This guild has no teams yet. They can sign up for any team you add.",
    lastTeam: "At least one team stays selected.",
    teamsChanged: "The guild's teams changed, so the picks were reset.",
    reasonLabel: "Reason",
    reasonHint: "They'll see it.",
    reasonCount: (n: number, max: number) => `${n} of ${max}`,
    askAgainLabel: "They can ask again",
    askAgain: { week: "In 7 days", now: "Straight away" } as const,
    deciding: "Saving…",
    ownRequest: "Another officer has to decide your request.",
    /**
     * "Maelis Hopeful approved as Trial on Main Raid, review Jan 25. We'll let them know.";
     * a Freelancer "for any team.", "for Main Raid only." or ". Teams to be decided."; no team, ". Team to be decided."
     * limit is a Freelancer's chosen teams (null for any, empty for Decide later); the bot's REQ_LIST_TEXT.approved says the same.
     */
    approved: (name: string, place: string, team: string | null, review: string | null, ghost: boolean, limit: string[] | null = null) =>
      `${name} approved as ${place}${
        place === "Freelancer" ? (limit && limit.length === 0 ? ". Teams to be decided." : ` for ${limit ? `${listNames(limit)} only` : "any team"}.`) : team ? ` on ${team}${review ? `, review ${review}` : ""}.` : ". Team to be decided."
      }${ghost ? "" : " We'll let them know."}`,
    declined: (name: string, now: boolean, ghost: boolean) =>
      `${name} declined.${now ? " They can ask again straight away." : ""}${ghost ? "" : " We'll let them know."}`,
    /** Every code in core's DECISION_REFUSALS; the bot's REQ_TEXT.refusal says the same. */
    refusal: (
      code: string,
      { by, status, main, team }: { by?: string | undefined; status?: string | undefined; main?: string | undefined; team?: string | undefined } = {},
    ): string => {
      switch (code) {
        case "already_decided":
          return `${by ?? "An officer"} already ${status === "DECLINED" ? "declined" : "approved"} them.`;
        case "auto_approved":
          return "They were approved automatically.";
        case "withdrew":
          return "They withdrew their request.";
        case "no_longer_waiting":
          return "They're no longer waiting to join.";
        case "replaced":
          return "That request was replaced by a newer one.";
        case "not_in_server":
          return "They're no longer in the server, so they can't be approved. You can still decline.";
        case "own_request":
          return "Another officer has to decide your request.";
        case "team_removed":
          return "That team was removed. Pick another.";
        case "already_on_team":
          return "They're already on that team. Pick another, or choose Decide later.";
        case "no_characters":
          return "They have no characters to place. Approve with Decide later.";
        case "freelancer_no_team":
          return "Freelancers aren't placed on a team. Pick their teams instead.";
        case "main_elsewhere":
          return `${main ?? "Their main"} is already the main on ${team ?? "another team"}. Approve with Decide later, then place them with another character.`;
        case "bad_reason":
          return "Reason: at most 200 characters, with no hidden characters.";
        case "feature_off":
          return "Freelancers aren't switched on. Approve as a Raider or Trial.";
        default:
          return "Something went wrong handling that.";
      }
    },
    notAllowed: "You can't decide this request.",
    starting: "Ready Check is starting up. Try again in a minute.",
    unreachable: "Couldn't reach Ready Check. Try again.",
  },
  /** The rank badges' words (UX's "Rank badges"). */
  rank: { GUILD_LEADER: "Guild Leader", OFFICER: "Officer", RAIDER: "Raider", TRIAL: "Trial" },
  // Feature 4, slice 1: Add, Take off, Make and Remove a Freelancer, and Undo, on the roster page.
  manage: {
    manage: "Manage",
    manageFor: (name: string) => `Manage ${name}`,
    add: "Add player",
    addHeading: (team: string) => `Add a player to ${team}`,
    personLabel: "Who",
    personPlaceholder: "Search by character name",
    noCandidates: "Everyone approved is on this team already.",
    onlyCharacterMain: (team: string) => `Their only character is the main on ${team}`,
    everyCharacterMain: "Every character of theirs is the main on another team",
    placeLabel: "Place",
    place: { RAIDER: "Raider", TRIAL: "Trial" } as const,
    mainLabel: "Main",
    mainIs: (character: string) => `Main: ${character}`,
    alsoCharacters: (names: string[] | string) => `Also ${Array.isArray(names) ? names.join(", ") : names}`,
    mainElsewhere: (character: string, team: string) => `${character} is the main on ${team}, so it isn't listed.`,
    keepFreelancing: "Keep freelancing for other teams",
    keepFreelancingLine: "On: they stay in every team's Freelancers too.",
    addButton: (name: string) => `Add ${name}`,
    takeOff: "Take off",
    takeOffButton: (name: string) => `Take ${name} off`,
    reasonLabel: "Reason (optional)",
    theyllSeeIt: "They'll see it.",
    removeFreelancer: "Remove as Freelancer",
    removeFreelancerLine: (guild: string) => `Ends their Freelancer place for every team in ${guild}.`,
    makeFreelancer: "Make a player a Freelancer",
    makeFreelancerButton: (name: string) => `Make ${name} a Freelancer`,
    noFreelancerCandidates: "Everyone approved is a Freelancer already.",
    saving: "Saving…",
    cancel: "Cancel",
    close: "Close",
    undo: "Undo",
    undoing: "Undoing…",
    undone: "Undone.",
    loading: "Loading…",
    unreachable: "Couldn't reach Ready Check. Try again.",
    ago: (minutes: number) => (minutes < 1 ? "just now" : minutes < 60 ? `${minutes} minute${minutes === 1 ? "" : "s"} ago` : `${Math.floor(minutes / 60)} hour${Math.floor(minutes / 60) === 1 ? "" : "s"} ago`),
    added: (name: string, team: string, place: string) => `${name} added to ${team} as a ${place}`,
    takenOff: (name: string) => `${name} taken off`,
    madeFreelancer: (name: string) => `${name} made a Freelancer`,
    removedFreelancer: (name: string) => `${name} removed as Freelancer`,
    // Slice 2: Change between Raider and Trial.
    makeType: (name: string, place: string) => `Make ${name} a ${place}`,
    typeLine: (place: string) => (place === "Trial" ? "A new Trial's review date is 4 weeks from today." : "They keep their characters and this place."),
    changedType: (name: string, place: string) => `${name} is now a ${place}`,
    // Slice 3: Remove from the guild.
    removeFromGuild: "Remove from guild",
    removeButton: (name: string) => `Remove ${name} from the guild`,
    removalEnds: (teams: string[], freelancer: boolean) => {
      const parts = [teams.length ? `their place${teams.length === 1 ? "" : "s"} on ${listAnd(teams)}` : null, freelancer ? "their Freelancer place" : null].filter(Boolean);
      return parts.length ? `Ends ${listAnd(parts as string[])}.` : "They have no places to end.";
    },
    removalPending: "Their join request ends too.",
    removalNoUndo: "This can't be undone. They can ask to join again.",
    removed: (name: string, guild: string) => `${name} removed from ${guild}`,
    /** Core's PLACE_REFUSALS, worded as the bot words them (lib/manageText.ts). */
    refusal: (code: string, team?: string, character?: string): string => {
      switch (code) {
        case "stale":
          return "Their place changed since. Here it is now.";
        case "too_late":
          return "It's too late to undo this. Make the change by hand.";
        case "placed_again":
          return `Can't undo: they've been placed on ${team ?? "that team"} again.`;
        case "team_removed":
          return team ? `Can't undo: ${team} was removed.` : "That team was removed.";
        case "not_member":
          return "Can't undo: they're no longer in the guild.";
        case "no_free_main":
          return `Can't undo: ${character ?? "their main"} is now the main on ${team ?? "another team"}, and they have no other character to use.`;
        case "no_character":
          return "Can't undo: they have no character left to use.";
        case "freelancer_again":
          return "Can't undo: they're a Freelancer again already.";
        case "not_undoable":
          return "That change can't be undone.";
        case "already_on_team":
          return "They're on this team already.";
        case "main_elsewhere":
          return team ? `That character is the main on ${team} now. Pick another.` : "That character is the main on another team now. Pick another.";
        case "place_ended":
          return "They're no longer on this team.";
        case "feature_off":
          return "Freelancers aren't switched on yet.";
        case "remove_self":
          return "You can't remove yourself.";
        case "remove_owner":
          return "The server owner can't be removed.";
        case "remove_holds_role":
          return "They hold an officer or guild leader role. Take the role away in Discord first.";
        case "remove_standing":
          return "Only someone above them can remove them.";
        case "removal_changed":
          return "What this would end changed since. Here it is now.";
        default:
          return "That didn't work. Refresh and try again.";
      }
    },
  },
  // E6.1: the roster page (officers until E10).
  roster: {
    /** A roster row's alts: the first, then "+6 more" (UX: never every alt cut short). */
    altsMore: (first: string, more: number) => (more > 0 ? `${first} · +${more} more` : first),
    title: "Roster",
    officersOnly: "Rosters are for officers for now.",
    guildLabel: "Guild",
    teamLabel: "Team",
    noTeams: "No teams here yet.",
    teamGone: "That team isn't here any more.",
    firstTeam: "Open the guild's first team",
    empty: (team: string) => `No one on ${team} yet.`,
    noCharacter: "No character yet",
    /** "34 Raiders · 5 Trials · 8 guild Freelancers", leaving out a group of 0 (feature 3: Freelancers are the guild's). */
    summary: (raiders: number, trials: number, freelancers: number) =>
      [
        raiders ? `${raiders} ${raiders === 1 ? "Raider" : "Raiders"}` : null,
        trials ? `${trials} ${trials === 1 ? "Trial" : "Trials"}` : null,
        freelancers ? `${freelancers} guild ${freelancers === 1 ? "Freelancer" : "Freelancers"}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    teamOption: (name: string, people: number) => `${name} (${people})`,
    group: { RAIDER: "Raiders", TRIAL: "Trials", FREE_LANCER: "Freelancers" } as const,
    trialWeek: (week: number) => `Trial, week ${week}`,
    freelancer: "Freelancer",
    /** Feature 3: the guild's Freelancers, last on every team, folded on the site. */
    freelancersHeading: (n: number) => `Freelancers (${n})`,
    freelancersLine: "Guild Freelancers who can sign up for this team.",
    /** Pick now or Decide later: Freelancers who can't sign up for any team yet, on every roster, for officers. */
    noTeamHeading: (n: number) => `Freelancers with no team yet (${n})`,
    noTeamLine: "They're in the guild, but can't sign up for a team until you pick their teams.",
    noTeamAddFirst: "Add a team first, then pick their teams here.",
    pickTheirTeams: (name: string) => `Pick their teams: ${name}`,
    pickTeamsButton: "Pick their teams",
    pickTeamsLegend: "Teams",
    save: "Save",
    saving: "Saving…",
    cancel: "Cancel",
    someone: "Someone",
    /** "Maelis Hopeful can now sign up for Main Raid only." */
    teamsPicked: (name: string, teams: string[] | null) => (teams ? `${name} can now sign up for ${listNames(teams)} only.` : `${name} can now sign up for any team.`),
    pickTeamsRefusal: (code: string): string => {
      switch (code) {
        case "stale":
          return "Someone changed their teams. Here they are now.";
        case "ended":
          return "They're no longer a Freelancer here.";
        case "has_teams":
          return "They can already sign up for a team. Here they are now.";
        case "team_removed":
          return "That team was removed. Pick again.";
        default:
          return "Something went wrong handling that.";
      }
    },
    /** "Also Raider on Alt Raid (Healbot Stormborn)" */
    alsoOn: (place: string, team: string, main: string | null) => `Also ${place} on ${team}${main ? ` (${main})` : ""}`,
    /** A limited Freelancer's teams: "Freelancer · Main Raid only", "… · Main Raid and Alt Raid only", "… · A, B and C only". */
    limitedTo: (teams: string[] | string) => `Freelancer · ${listNames(teams)} only`,
    reviewDue: "Review due",
    characterName: (first: string, last: string) => `${first} ${last}`,
    /** "Paladin · Holy · off Protection" */
    specs: (className: string, main: string | null, off: string | null) => [className, main, off ? `OS ${off}` : null].filter(Boolean).join(" · "),
    /** "Shieldy Shieldheart · Warrior, alt of Thalorindale" (the main's full name where two mains share a first name). */
    altOf: (alt: string, className: string | null, main: string) => `${[alt, className].filter(Boolean).join(" · ")}, alt of ${main}`,
    /** "6 Tanks · 12 Healers · 24 Damage", from each person's roster main, leaving out a role of 0. */
    roles: (tanks: number, healers: number, damage: number) =>
      [tanks ? `${tanks} ${tanks === 1 ? "Tank" : "Tanks"}` : null, healers ? `${healers} ${healers === 1 ? "Healer" : "Healers"}` : null, damage ? `${damage} Damage` : null]
        .filter(Boolean)
        .join(" · "),
    pickTeam: "Pick a team",
    /** Each tile's word, for its count: "1 Guild Leader", "2 Officers". */
    tiles: {
      label: "Show",
      everyone: (_n: number) => "Everyone",
      leaders: (n: number) => (n === 1 ? "Guild Leader" : "Guild Leaders"),
      officers: (n: number) => (n === 1 ? "Officer" : "Officers"),
      raiders: (n: number) => (n === 1 ? "Raider" : "Raiders"),
      trials: (n: number) => (n === 1 ? "Trial" : "Trials"),
      tanks: (n: number) => (n === 1 ? "Tank" : "Tanks"),
      healers: (n: number) => (n === 1 ? "Healer" : "Healers"),
      damage: (_n: number) => "Damage",
    },
    /** The roster panel's heading: "Everyone on Main Raid", "Healers on Main Raid". */
    panelTitle: (label: string, team: string) => `${label} on ${team}`,
    jumpLabel: "Jump to a role",
    trialReviews: "Trial reviews",
    trialReviewsNote: "Soonest first. Pick someone to keep, promote or let go.",
    waitingCard: (n: number) => `${n} waiting to join`,
    waitingVia: "Asked through /join",
    altsLabel: "Alt:",
    tile: (n: number, label: string) => `${n} ${label}`,
    search: "Search by name",
    // Class quick filters (owner, 2026-12-30): one class at a time, with the tiles and the search.
    classes: { label: "Class", short: "CLASS", all: "All classes" },
    withClass: (label: string, cls: string) => (label === "Everyone" ? `${cls}s` : `${label}, ${cls}s`),
    pickSomeone: "pick someone to change their place",
    noMatch: "No one matches.",
    reviewOn: (date: string) => `Review ${date}`,
    roleGroup: { TANK: "Tanks", HEALER: "Healers", DAMAGE: "Damage" } as const,
    role: { TANK: "Tank", HEALER: "Healer", DAMAGE: "Damage" } as const,
    open: (name: string) => `Open ${name}`,
    // E6.3: the line that leads to the requests page.
    waitingLine: (n: number) => `${n} waiting to join`,
    groupDot: " · ",
    reviewRequests: "Review requests",
    className: {
      DRUID: "Druid",
      HUNTER: "Hunter",
      MAGE: "Mage",
      PALADIN: "Paladin",
      PRIEST: "Priest",
      ROGUE: "Rogue",
      SHAMAN: "Shaman",
      WARLOCK: "Warlock",
      WARRIOR: "Warrior",
    } as const,
  },
  // The setup wizard: one step at a time, with optional raid steps at the end.
  wizard: {
    crumb: "Guild setup",
    serverLabel: "Server",
    serverOwned: "The Discord server this guild lives in. You own it.",
    serverOther: "The Discord server this guild lives in.",
    guildName: "Guild name",
    pickServerFirst: "Pick a server first",
    guildNameHint: "As your guild is known in game, 2 to 50 characters.",
    timezone: "Timezone",
    timezoneHint: (now: string) => `It's ${now} there now. Raid nights are set in this timezone, and everyone sees times in their own.`,
    guildReadOnly: "Only the server owner or a guild leader can change the name and timezone.",
    guildSaved: "Saved.",
    roles: {
      leaderTitle: "Guild Leader roles",
      leaderHint: "Guild leaders change these settings and map officer roles. You can have more than one.",
      officerTitle: "Officer roles",
      officerHint: "Officers manage the roster, join requests and raids.",
      people: (n: number) => (n === 1 ? "1 person" : `${n} people`),
      you: " · you",
      nowOfficer: " · an Officer role now",
      nowLeader: " · a Guild Leader role now",
      everyone: "everyone has it",
      big: (name: string, n: number, leaders: boolean) => `${name} has ${n} people. All of them will become ${leaders ? "guild leaders" : "officers"}. Is that what you meant?`,
      readsOnly: "Ready Check only reads these roles. It never gives or takes them in Discord.",
      onlyLeaderOfficers: "Only a guild leader can map officer roles. Map a Guild Leader role, and its holders can map them.",
      ownerCarryOn: "Server owners can always change Guild Leader roles, but only guild leaders finish setup. Pick a role you hold to carry on.",
      readOnly: "Only the server owner or a guild leader can change these.",
      mapped: (name: string, leaders: boolean) => `${name} is ${leaders ? "a Guild Leader" : "an Officer"} role now.`,
      unmapped: (name: string) => `${name} is no longer mapped.`,
      /** On a server with many roles: a search for each group. */
      findLeader: "Find a Guild Leader role",
      findOfficer: "Find an Officer role",
      findPlaceholder: "Type part of a role's name",
      manyRoles: (_total: number, hidden: number) => `Showing picked and likely roles.${Number(hidden) > 0 ? ` Search to find the other ${String(hidden)}.` : ""}`,
      pickedSoFar: "Showing the roles picked so far.",
      foundMore: (hidden: number) => (Number(hidden) > 0 ? `${String(hidden)} more match. Keep typing to narrow it down.` : "That's every match."),
      noneFound: "No role matches that.",
    },
    /** A step's channel cards on a server with many channels (setup/channelList.ts). */
    channels: {
      placeholder: "Pick a channel or type its name",
      /** The picked channel in the closed box: "#officer-alerts · STAFF". */
      value: (name: string, category: string | null) => `#${name}${category ? ` · ${String(category).toUpperCase()}` : ""}`,
      goneValue: "A channel that's gone",
      inCategory: (category: string) => `in ${String(category).toUpperCase()}`,
      noCategory: "No category",
      needs: (needs: string) => `Ready Check needs ${needs} here.`,
      noMatch: (query: string) => `No channel matches “${query}”.`,
      clear: "Clear the channel: don't post it",
      groups: {
        officers: "Only officers can see",
        hidden: "Private: officer roles can't see it",
        everyone: "Everyone can see",
        cantPost: "Ready Check can't post here",
      },
    },
    needsRole: "Only officers and guild leaders can set this up. Map a Guild Leader role you hold in step 2, or ask a guild leader to finish setup.",
    teamStep: {
      name: "Team name",
      suggested: "Main Raid",
      hint: "Left empty, it's Main Raid. You can rename it later.",
      about: "Officers approve people onto this team as Raiders or Trials.",
      saved: (name: string) => `Saved: ${name}.`,
    },
    joinStep: {
      officerChannel: "Officer channel",
      privateNote: "@everyone can't see it.",
      everyoneNote: "Everyone in the server can see it, and requests include notes meant for officers.",
      everyoneShort: "Everyone can see this channel.",
      cantPost: (needs: string) => `Ready Check can't post here yet. Give it ${needs} in this channel.`,
      noChannels: "Ready Check can't see any text channels in this server yet.",
      autoApprove: "Auto-approve",
      autoOn: (where: string) => `On: anyone who asks gets in as a Trial ${where}.`,
      autoOff: "Off: an officer approves or declines each request.",
      onlyLeader: "Only a guild leader can change these.",
    },
    postCards: {
      scheduleTitle: "Schedule post",
      scheduleTitleFor: (team: string) => `Schedule post: ${team}`,
      scheduleHint: "Raid nights, who's in, and the Call out button. The bot keeps it up to date.",
      joinTitle: "Join post",
      joinHint: "The Ask to join button, with your message.",
      everyoneSees: "Everyone in the server can see it.",
      raidersCantSee: "Raiders can't see this channel.",
      message: "Join message (optional)",
      messageHint: "Shown above the Ask to join button. Up to 1,000 characters.",
      previewIn: (channel: string | null) => (channel ? `Preview in #${channel}` : "Preview"),
      app: "APP",
      privacy: "Privacy ↗",
    },
    nightCards: {
      heading: (day: string, range: string, zone: string) => `${day}s, ${range} ${zone}`,
      /** Nights at the same time in one: "Wednesdays and Mondays, 8:00–11:00 PM CT". */
      together: (days: string[] | string, range: string, zone: string) => `${listNames([days].flat().map((d) => `${d}s`))}, ${range} ${zone}`,
      starts: (zone: string) => `Starts (${zone})`,
      length: "Length",
      note: "Length is how long the night lasts, shared by every raid on it, so raiders see when it ends too. Ready Check makes each night 4 weeks ahead and posts the schedule. Raiders see every time in their own timezone.",
      dayKept: "This night has raids, so its day can't change here. To move it, remove it and add it again.",
      saved: (night: string) => `Saved: ${night}.`,
    },
    raidCards: {
      players: (n: number) => ` · ${n} players`,
    },
    doneRows: {
      posts: "Discord posts",
      postsValue: (schedule: string | null, join: string | null) =>
        schedule || join ? [schedule ? `Schedule in #${schedule}` : null, join ? `join post in #${join}` : null].filter(Boolean).join(", ").replace(/^j/, "J") : "Not chosen",
      raidsValue: (n: number) => (n === 1 ? "1 raid a week" : `${n} raids a week`),
      nextJoin: "Raiders ask to join with the button in your join post. Settings shows its channel and can post it again.",
      nextWeekly: "Add or change raid nights, their times and lengths, and raids any time on the Schedule page's Weekly tab.",
    },
    /** Settings' Edit of a step that saves each pick at once: nothing to cancel. */
    editDone: "Done",
    cancel: "Cancel",
    save: "Save",
    stepsLabel: "Setup steps",
    /** Under the bars below 1024 px, where the stepper isn't: "Step 1 of 8 · Guild", "Step 5 of 8 · Discord posts · Optional". */
    barLabel: (n: number, of: number, label: string, optional: boolean) => `Step ${String(n)} of ${String(of)} · ${String(label)}${optional ? " · Optional" : ""}`,
    progress: (n: number, of: number, optional: boolean) => `Step ${n} of ${of}${optional ? " · Optional" : ""}`,
    progressBar: (n: number, of: number) => `Step ${n} of ${of}`,
    optional: "Optional",
    skipped: "Skipped",
    doneMark: "(done)",
    back: "Back",
    next: "Continue",
    skip: "Skip for now",
    finish: "Finish setup",
    toRoster: "Go to the roster",
    backToSettings: "Back to Settings",
    createGuild: "Create guild",
    saveContinue: "Save and continue",
    saveNights: "Save nights",
    saveExit: "Save and exit",
    needsName: "Give the guild a name of 2 or more characters first.",
    needsLeader: "Pick at least one Guild Leader role first.",
    needsTeamName: "Name the team first.",
    edit: "Edit",
    add: "Add",
    notChosen: "Not chosen",
    noneYet: "None yet",
    needsGuild: "Create the guild first.",
    needsServer: "Pick the server first.",
    needsTeam: "Add a team first.",
    steps: {
      guild: { label: "Guild", title: "Name your guild", intro: "This is how Ready Check shows your guild to raiders and officers." },
      roles: {
        label: "Roles",
        title: "Who runs the guild?",
        intro: "Pick the Discord roles your leaders and officers already have. Anyone with them can use the officer tools.",
      },
      team: { label: "Team", title: "Name your team", intro: "The group of raiders who raid together on the same nights." },
      joins: {
        label: "Join requests",
        title: "Where should join requests go?",
        intro: "When someone asks to join, Ready Check posts it in an officer channel with Approve and Decline.",
      },
      posts: {
        label: "Discord posts",
        title: "Where should Ready Check post?",
        intro: "The bot posts by itself and keeps its posts up to date. Pick where each one goes. You can skip this and choose later.",
      },
      nights: {
        label: "Raid nights",
        title: (team: string) => `When does ${team} raid?`,
        intro: (zone: string) => `Add your weekly raid nights, when each starts and how long it lasts. Times are ${zone}. You can skip this and add nights later.`,
      },
      raids: {
        label: "Raids",
        title: "What do you run each night?",
        intro: "Add the raids on each night. Two raids of the same kind in a week get numbered, or give them a title.",
      },
      done: { label: "Done", title: (guild: string) => `${guild} is ready`, intro: "Here is everything you set up. Change any of it now, or later from this page." },
    },
    sub: {
      guild: (name: string, zone: string) => `${name} · ${zone}`,
      roles: (leaders: number, officers: number) => `${leaders} leader, ${officers} officer role${officers === 1 ? "" : "s"}`,
      joins: (channel: string | null, auto: boolean) => `${channel ? `#${channel}` : "No channel"}${auto ? " · auto-approve" : ""}`,
      posts: (chosen: number, of: number) => `${chosen} of ${of} chosen`,
      nights: (n: number) => (n ? `${n} a week` : "None yet"),
      raids: (n: number) => (n === 1 ? "1 raid a week" : `${n} raids a week`),
      done: "Check and finish",
    },
    summary: {
      guild: "Guild",
      leaders: "Guild Leader roles",
      officers: "Officer roles",
      team: "Team",
      joins: "Join requests",
      joinsValue: (channel: string | null, auto: boolean) =>
        `${channel ? `#${channel}` : "Not chosen"}${auto ? ", auto-approve on" : ", officers decide"}`,
      nights: "Raid nights",
      raids: "Raids",
      schedulePost: (team: string) => `Schedule post, ${team}`,
      joinPost: "Ask to join post",
      channelValue: (name: string | null) => (name ? `#${name}` : "Not chosen"),
    },
    // The Discord posts step.
    posts: {
      scheduleTitle: (team: string) => `Schedule post: ${team}`,
      scheduleIntro: "Raid nights, who's in, and the Call out button. Ready Check keeps it up to date.",
      joinTitle: "Ask to join post",
      joinIntro: "The button people press to ask to join, with an optional message from the officers.",
      channel: "Channel",
      noChannel: "Not posted",
      pickChannel: "Pick a channel",
      cantPost: (name: string) => `#${name} (Ready Check can't post here)`,
      missing: (needs: string) => `Ready Check can't post here. Give it these permissions in this channel: ${needs}.`,
      gone: "This channel no longer exists, or Ready Check can't see it. Pick another.",
      visitorsCantSee: "Visitors can't see this channel, so they can't ask to join.",
      raidersMayNotSee: "Not everyone in the server can see this channel. Check that your raiders can.",
      posted: "Posted.",
      posting: "Ready Check posts it within a minute.",
      message: "Message (optional)",
      messageHint: "Up to 1,000 characters. Shown under the title, as written. Discord formatting works.",
      save: "Save message",
      saving: "Saving…",
      savedSchedule: (team: string, channel: string | null) => (channel ? `${team}'s schedule post goes to #${channel}.` : `${team}'s schedule post is no longer posted.`),
      savedBoth: (schedule: string, join: string) => `The schedule post goes to #${schedule}, and the Ask to join post to #${join}.`,
      savedJoin: (channel: string | null) => (channel ? `The Ask to join post goes to #${channel}.` : "The Ask to join post is no longer posted."),
      savedMessage: "Message saved.",
      badMessage: "A message is up to 1,000 characters, with no hidden characters.",
      onlyOfficers: "Officers choose where Ready Check posts.",
      preview: "Preview",
      previewTitle: (guild: string) => `Join ${guild}`,
      previewSmall: (guild: string) => `Ready Check keeps ${guild}'s roster. Asking sends your character and a note to the officers. You never need to sign in anywhere.`,
      previewButton: "Ask to join",
      previewPrivacy: "Privacy",
    },
    whatsNext: "What's next",
    nextJoinPost: "Post the Ask to join button from Settings, so people can ask to join.",
    nextRaids: "Change raid nights and raids any time on the Schedule page's Weekly tab.",
    // The raid steps.
    team: "Team",
    noNights: "No raid nights yet.",
    nightsSummary: "Ready Check makes each night 4 weeks ahead and keeps the schedule post up to date. Everyone sees times in their own timezone.",
    noNightsFine: "No nights is fine. Add them later on this page.",
    day: "Day",
    time: (zone: string) => `Time (${zone})`,
    addNight: "Add a night",
    remove: "Remove",
    adding: "Adding…",
    nightHeading: (day: string, time: string, zone: string) => `${day}s at ${time} ${zone}`,
    removeNight: (night: string) => `Remove ${night}`,
    nightAdded: (night: string) => `${night} added.`,
    nightRemoved: (night: string) => `${night} removed, with its raids.`,
    raidsGoOnNights: "Raids go on raid nights, and there are none yet. Go back a step to add one, or skip this.",
    raidCount: (n: number) => (n === 0 ? "No raids" : n === 1 ? "1 raid" : `${n} raids`),
    players: (n: number) => `${n} players`,
    sizeAndBosses: (size: number, bosses?: number) => (bosses ? `${String(size)} players · ${String(bosses)} ${bosses === 1 ? "boss" : "bosses"}` : `${String(size)} players`),
    nightFull: (n: number) => `This night has ${String(n)} raids, the most it can hold.`,
    addRaid: "Add a raid",
    addRaidLabel: (raid: string, size: number) => `Add ${raid}, ${size} players`,
    titleLabel: (raid: string) => `Title for ${raid}`,
    titleVisible: "Title",
    titleHint: "Up to 40 characters. Saved when you leave the box.",
    removeRaid: (raid: string) => `Remove ${raid}`,
    raidAdded: (raid: string, night: string) => `${raid} added to ${night}.`,
    raidRemoved: (raid: string) => `${raid} removed.`,
    titleSaved: (raid: string) => `Saved: ${raid}.`,
    onlyOfficersRaids: "Officers add raid nights and raids.",
    days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const,
    refusal: (code: string) => {
      switch (code) {
        case "night_taken":
          return "That team already raids then.";
        case "too_many_nights":
          return "A team has at most 7 weekly nights.";
        case "too_many_raids":
          return "A night holds at most 12 raids.";
        case "bad_input":
          return "That doesn't look right. A title is up to 40 characters, with no line breaks.";
        case "not_found":
          return "That was removed meanwhile.";
        case "team_removed":
          return "That team was removed.";
        case "overlap":
          return "That would overlap another night of this team.";
        case "started":
          return "That night has already started, so it can't change.";
        case "other_week":
          return "That's in another lockout week. A raid night can only move within its week.";
        default:
          return "That didn't work. Try again.";
      }
    },
  },
  setup: {
    title: "Guild setup",
    /** Beside a group's heading for a moment after a change saved (UX's Undo rule). */
    savedMark: "Saved ✓",
    stepServer: "1. Server",
    stepGuild: "2. Guild",
    stepLeader: "3. Guild Leader roles",
    stepOfficer: "4. Officer roles",
    stepTeams: "5. Teams",
    stepJoins: "6. Join requests",
    // The plan's piece 2: create and rename teams.
    teams: {
      none: "No teams yet. Add one so officers can approve people onto it.",
      headcount: (n: number) => (n === 1 ? "1 Raider or Trial" : `${n} Raiders and Trials`),
      add: "Add a team",
      newName: "Team name",
      nameHint: "2 to 50 characters, like Main Raid or Alt Raid.",
      create: "Add team",
      rename: "Rename",
      renameLabel: (name: string) => `Rename ${name}`,
      newNameFor: (name: string) => `New name for ${name}`,
      save: "Save",
      saving: "Saving…",
      cancel: "Cancel",
      created: (name: string) => `${name} added.`,
      renamed: (from: string, to: string) => `${from} renamed to ${to}.`,
      renamedBack: (name: string) => `Renamed back to ${name}.`,
      nameTaken: "Another team in this guild already has that name.",
      invalidName: "A team name needs 2 to 50 characters, with no line breaks or hidden characters.",
      gone: "That team was removed.",
      onlyOfficers: "Officers and guild leaders add and rename teams.",
    },
    officerChannel: "Officer channel",
    officerChannelHint: "Ready Check posts each request to join here, with Approve and Decline.",
    noChannel: "No officer channel",
    pickChannel: "Pick a channel",
    channelLabel: (name: string) => `#${name}`,
    channelCantPost: (name: string) => `#${name} (Ready Check can't post here)`,
    noOfficerChannel: "No officer channel yet: requests won't be posted anywhere.",
    channelGone: "The officer channel no longer exists, or Ready Check can't see it. Pick another.",
    cantPostIn: (needs: string) => `Ready Check can't post in the officer channel. Give it these permissions there: ${needs}.`,
    permission: { view: "View Channel", send: "Send Messages", history: "Read Message History" },
    hiddenFromRole: (role: string) =>
      `Warning: the ${role} role can't see this channel, so the people who hold it won't see join requests. Let it view the channel in Discord, or pick another.`,
    hiddenFromRoles: (roles: string) =>
      `Warning: these mapped roles can't see this channel, so the people who hold them won't see join requests: ${roles}. Let them view the channel in Discord, or pick another.`,
    everyoneSees: "Warning: everyone in the server can see this channel. Join requests include notes meant for officers.",
    channelSaved: (name: string) => `Join requests now go to #${name}.`,
    channelCleared: "Join requests won't be posted anywhere.",
    autoApprove: "Auto-approve",
    autoApproveOff: "Off: an officer decides each request.",
    /** Where auto-approve puts people, following the switches: a Freelancer only while they're on; the guild's one team while several teams is off. */
    autoApproveWhere: (f: { freelancers: boolean; multipleTeams: boolean }) =>
      `as a Trial${f.multipleTeams ? "" : " on the guild's team"}${f.freelancers ? " or Freelancer" : ""}${f.multipleTeams ? ", with no team" : ""}.`,
    autoApproveOn: (where: string) => `On: anyone in the server who asks gets in, ${where}`,
    turnOn: "Turn on auto-approve",
    turnOff: "Turn off auto-approve",
    confirmAutoApprove: (where: string) => [
      "Turn on auto-approve?",
      `Anyone in the server who asks will get in, ${where}`,
    ],
    turnOnAnyway: "Turn it on",
    autoApproveSaved: (on: boolean) => (on ? "Auto-approve is on." : "Auto-approve is off."),
    onlyLeaderSettings: "Only guild leaders can change these.",
    serverPicker: "Server",
    pickServer: "Pick a server",
    pickGuild: "Pick a guild",
    serverHint: "Don't see your server? Ready Check must be in it, and the server must be allowed.",
    noServers: "There's no server here you can set up.",
    guildPicker: "Guild",
    askOwner: "Ask the server owner to create the guild.",
    createTitle: "Create the guild",
    guildName: "Guild name",
    timezone: "Timezone",
    guildNameHint: "2 to 50 characters, as your guild is known in game.",
    home: "Home",
    becomeLeaders: (count: number, role?: string) => `${role} has ${count} people. All of them will become guild leaders. Is that what you meant?`,
    becomeOfficers: (count: number, role?: string) => `${role} has ${count} people. All of them will become officers. Is that what you meant?`,
    mapAnyway: "Map it",
    moveAnyway: "Move it",
    timezoneHint: "Raid times are shown in each person's own time; this is the guild's home timezone.",
    create: "Create guild",
    save: "Save",
    edit: "Edit name or timezone",
    cancel: "Cancel",
    remove: "Remove",
    close: "Close",
    undo: "Undo",
    saving: "Saving…",
    timezoneLabel: (name: string, city: string) => `${name} (${city})`,
    timezoneNow: (time: string) => `Now ${time}`,
    noMatches: "Nothing matches that.",
    pickLeaderRole: "Add a Guild Leader role",
    pickOfficerRole: "Add an Officer role",
    searchRoles: "Search roles",
    searchTimezones: "Search by city or name",
    reason: {
      everyone: "everyone has it",
      managed: "Managed by a bot or integration",
      missing: "This role no longer exists in the server",
    },
    alreadyHere: "Already mapped here",
    movesFromOfficer: "an Officer role now",
    movesFromLeader: "a Guild Leader role now",
    youHold: "You have this role",
    leadHint: "Leading the guild yourself? Map a role you hold, and step 4 opens.",
    onlyLeaderMapsOfficers: "Only a guild leader can map officer roles.",
    ownerNotLeader: "Map a Guild Leader role in step 3. Its holders can then map officer roles.",
    readOnly: "Only the server owner and guild leaders can change these.",
    noneMapped: "None mapped yet.",
    deletedRole: "Deleted role",
    holders: (count: number) => (count === 1 ? "1 person" : `${count} people`),
    // Starts with the button's visible words (the count), so voice control and screen readers agree.
    showHolders: (count: number) => (count === 1 ? "1 person: show who has it" : `${count} people: show who has it`),
    hideHolders: "Hide",
    moreHolders: (count: number) => `and ${count} more`,
    noHolders: "Nobody has this role yet.",
    loseAccess: (count: number, includesYou?: unknown) =>
      `${count === 1 ? "1 person" : `${count} people`} will lose access to Ready Check${
        includesYou ? ", including you. The server owner can map it again." : "."
      }`,
    lockOut: "You'll lose access right away and can't undo this. The server owner can map the role again.",
    lastLeaderRole: "This is the guild's last Guild Leader role. Until another is mapped, only the server owner can map roles.",
    mapped: (role: string) => `Mapped ${role}.`,
    moved: (role: string) => `Moved ${role}.`,
    unmapped: (role: string) => `Removed ${role}.`,
    undone: "Undone.",
    undoneUnmap: "Undone. Anyone signed out by this will need to sign in again.",
    saved: "Saved.",
    created: (name: string) => `Created ${name}.`,
    lockedOut: "You no longer have access, so this can't be undone here. The server owner can map the role again.",
    conflict: "Someone else changed this just now. Here's the latest.",
    nameTaken: "Another guild in this server already has that name.",
    invalidName: "A guild name needs 2 to 50 characters, with no line breaks or hidden characters.",
    invalidTimezone: "Pick a timezone from the list.",
    /** A new timezone keeps every coming night at its local time; these are why it can't. The date is yyyy-MM-dd. */
    nightsWontMove: (why: "clash" | "other_week" | "past", team: string, date: string) => {
      const day = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
      const what = `${team}'s night on ${day}`;
      if (why === "clash") return `That timezone would move ${what} onto another of its nights. Move or remove one of them first, then change the timezone.`;
      if (why === "other_week") return `That timezone would move ${what} into another lockout week. Move or remove it first, then change the timezone.`;
      return `That timezone would move ${what} to a time that has already passed. Cancel or remove it first, then change the timezone.`;
    },
    notAllowed: "You can't change that. The page now shows the latest.",
    failed: "That didn't save. Check your connection and try again.",
  },
  signInFailedTitle: "Sign-in didn't finish",
  tryAgain: "Try again",
  backHome: "Back to the front page",
  // The Schedule page: a team's coming lockout weeks, its weekly raid nights, and Add raid.
  schedule: {
    title: "Schedule",
    close: "Close",
    undo: "Undo",
    guildLabel: "Guild",
    teamLabel: "Team",
    noTeams: "This guild has no teams yet. Add one in Setup.",
    noAccess: "Only officers, and the team's own raiders, can see its schedule.",
    teamGone: "That team isn't there any more.",
    intro: (zoneLong: string, zone: string) => `Mandatory nights count for attendance. Optional ones never do. Times are ${zoneLong} (${zone}).`,
    addRaid: "Add raid",
    tabs: { label: "Schedule views", coming: "Coming weeks", weekly: "Weekly", past: "Past" },
    views: { label: "Show as", list: "List", calendar: "Calendar" },
    legend: { label: "Key", raidNight: "Mandatory: everyone is in unless they call out", offNight: "Optional: sign up, never counts" },
    calendar: {
      addOn: (day: string) => `Add raid on ${day}`,
      addOnThisDay: "+ Add raid on this day",
      today: "Today",
      nothing: "No raids this day.",
      // On a raid's box: "Cont'd", then as much of " from Wed · 11/13 bosses" as fits.
      contd: "Cont'd",
      moved: "Moved",
      from: (day: string) => ` from ${day}`,
      tile: (day: string, raids: string) => (raids ? `${day}: ${raids}` : `${day}: no raids`),
      week: (label: string) => `${label}, by day`,
    },
    // A lockout: its dates, its raids and what waits for a night.
    lockout: {
      title: (which: number, dates: string) => (which === 0 ? `This lockout · ${dates}` : which === 1 ? `Next lockout · ${dates}` : dates),
      resets: (reset: string) => `Resets ${reset}`,
      raids: "This lockout's raids",
      cleared: (n: number, of: number) => `${n}/${of} cleared`,
      size: (nights: number, raids: number) => `${nights} night${nights === 1 ? "" : "s"} · ${raids} raid${raids === 1 ? "" : "s"}`,
      show: "Show",
      hide: "Hide",
      showLabel: (title: string) => `Show ${title}`,
      hideLabel: (title: string) => `Hide ${title}`,
      usually: (day: string) => `Usually ${day}`,
      done: (day: string) => `Done ${day}`,
      movedTo: (day: string) => `Moved to ${day}`,
      lastNight: "Last before reset",
      noNight: "No night yet",
      noNightSub: "Closes at reset if left here",
      raidCount: (n: number) => `${n} raid${n === 1 ? "" : "s"}`,
    },
    past: {
      none: "No past lockouts yet.",
      summary: (nights: number, cleared: number, raids: number) => `${nights} night${nights === 1 ? "" : "s"} · ${cleared}/${raids} cleared`,
      show: "Show nights",
      hide: "Hide nights",
      showLabel: (dates: string) => `Show nights, ${dates}`,
      hideLabel: (dates: string) => `Hide nights, ${dates}`,
      older: (n: number) => `Show ${n} older lockout${n === 1 ? "" : "s"}`,
      noShows: (n: number) => `${n} no-show${n === 1 ? "" : "s"}`,
    },
    // A raid's bosses and how it went.
    result: {
      bosses: (down: number, of: number) => `${down}/${of} bosses`,
      ofBosses: (of: number) => `/ ${of} boss${of === 1 ? "" : "es"}`,
      size: (players: number, bosses: number | null) => (bosses === null ? `${players} players` : `${players} players · ${bosses} boss${bosses === 1 ? "" : "es"}`),
      heading: "Results",
      pick: (raid: string) => `Bosses down in ${raid}`,
      blank: "–",
      cleared: "Cleared",
      noKills: "No kills",
      notFilledIn: "Not filled in",
      notFinished: "Not finished",
      notFinishedTo: (day: string) => `Not finished · to ${day}`,
      notFinishedNoNight: "Not finished · no night yet",
      noKillsTo: (day: string) => `No kills · to ${day}`,
      noKillsNoNight: "No kills · no night yet",
      notStarted: "Not started",
      closed: "Closed",
      cancelled: "Cancelled",
      didntRun: "Didn't run",
    },
    move: {
      button: "Move ▾",
      label: (raid: string) => `Move ${raid} to another night`,
      to: (day: string) => `Move to ${day}`,
      newNight: "+ New night this lockout…",
      newNightSub: "Day, time, Mandatory or Optional",
      toNewNight: "Move to a new night…",
      here: "Here now",
      full: "Full",
    },
    people: (n: number, of: number) => `${n} of ${of} in`,
    calledOut: (n: number) => `${n} called out`,
    noNights: "No nights this lockout.",
    offNightTag: "Optional",
    cancelledTag: "Cancelled",
    movedFrom: (day: string) => `Moved from ${day}`,
    /** A raid with bosses down (owner, 2026-12-31): "Cont'd from Wed", read out as "Continued from Wednesday". */
    contdFrom: (day: string) => `Cont'd from ${day}`,
    continuedFrom: (day: string) => `Continued from ${day}`,
    started: "Started",
    ended: "Ended",
    results: "Results",
    resultsFor: (when: string) => `Results for ${when}`,
    signedUp: (n: number) => `${n} signed up`,
    restore: "Restore",
    noRaids: "No raids planned, so nobody is expected.",
    openNight: "Open night",
    nightMenu: (when: string) => `Night options for ${when}`,
    raidMenu: (name: string) => `Options for ${name}`,
    menu: {
      addToNight: "Add a raid to this night",
      cancelNight: "Cancel night",
      restoreNight: "Restore night",
      removeNight: "Remove night",
      editNight: "Edit night",
      close: "Close for this lockout",
      reopen: "Reopen",
      restoreRaid: "Restore",
      removeOneOff: "Remove",
    },
    mine: { in: "You're in", out: "You called out", signedUp: "You're signed up", notSignedUp: "Not signed up", callOut: "Call out", imIn: "I'm in", signUp: "Sign up", cancelSignUp: "Cancel sign-up" },
    done: {
      added: (name: string, day: string) => `${name} added on ${day}`,
      cancelled: "Cancelled",
      restored: "Restored",
      removed: "Removed",
      moved: (day: string) => `Moved to ${day}`,
      saved: "Saved",
      closed: "Closed",
      reopened: "Reopened",
      weeklyMoved: (day: string) => `On ${day}s from the next lockout`,
    },
    // Add raid's two steps.
    add: {
      title: "Add raid",
      stepOf: (n: number) => `Add raid · Step ${n} of 2`,
      details: "Raid details",
      numbered: (raid: string, n: number) => `${raid} ${n}`,
      titleExample: "Main group",
      joins: (day: string, optional: boolean) => `Joins the ${optional ? "Optional" : "Mandatory"} night on ${day}.`,
      newNight: (day: string, optional: boolean) => `Adds ${optional ? "an Optional" : "a Mandatory"} night on ${day}.`,
      kindQuestion: "What kind of raid?",
      mandatory: "Mandatory",
      mandatoryWhat: (team: string) => `Everyone on ${team} is in unless they call out.`,
      mandatoryCounts: "Counts for attendance",
      offNight: "Optional",
      offNightWhat: "Raiders sign up.",
      offNightCounts: "Never counts for attendance",
      continue: "Continue",
      back: "Back",
      cancel: "Cancel",
      raidLabel: "Raid",
      dateLabel: "Date",
      startsLabel: (zone: string) => `Starts (${zone})`,
      lengthLabel: "Length",
      endsAt: (clock: string, zone: string) => `Ends at ${clock} ${zone}`,
      titleLabel: "Title (optional)",
      titleHint: "Up to 40 characters, like Main group.",
      submit: "Add raid",
      pickRaid: "Pick a raid first.",
    },
    weekly: {
      addNight: "+ Add a raid night",
      none: "No weekly raid nights yet.",
      every: (day: string) => `Every ${day}`,
      nth: (n: number, of: number) => (n === of && of > 1 ? "Last before reset" : `${n}${["st", "nd", "rd"][n - 1] ?? "th"} night`),
      startsLabel: (zone: string) => `Starts at (${zone})`,
      startsAt: "Starts at",
      lengthLabel: "Lasts",
      noRaids: "No raids yet. Move one here or add one.",
      move: (day: string) => `Move to ${day}`,
      moveLabel: (raid: string, from: string) => `Move ${raid} from every ${from}`,
      moveToLabel: (raid: string, day: string) => `Move to ${day}: ${raid}`,
      raidMenu: (raid: string, day: string) => `Options for ${raid} on every ${day}`,
      editTitle: "Edit title",
      titleLabel: "Title (optional)",
      save: "Save",
      cancel: "Cancel",
      done: "Done",
      raidOption: (name: string, size: number) => `+ ${name} · ${size}`,
      raidOptionLabel: (name: string, size: number, day: string) => `Add ${name}, ${size} players, to every ${day}`,
      addRaid: "+ Add a raid",
      addRaidLabel: (day: string) => `Add a raid to every ${day}`,
      edit: "Edit night",
      remove: "Remove night",
      removeRaid: "Remove",
      reset: (when: string) => `Lockouts reset ${when}. Each night runs largest first.`,
    },
    length: (minutes: number) => {
      const h = Math.floor(minutes / 60);
      const m = minutes % 60;
      return m === 0 ? `${h} hour${h === 1 ? "" : "s"}` : `${h}½ hours`;
    },
    refusal: (code: string): string => {
      switch (code) {
        case "overlap":
          return "There's already a night then. Pick another day or time.";
        case "started":
          return "That night has already started, so it can't change.";
        case "other_week":
          return "That's in another lockout. Pick a day in this one.";
        case "night_taken":
          return "There's already a night at that time.";
        case "too_many_raids":
          return "A night can hold at most 12 raids.";
        case "night_cancelled":
          return "That night is cancelled. Restore it first.";
        case "same_night":
          return "That raid is already on that night.";
        case "weekly_only_cancel":
          return "That one comes from the weekly schedule, so cancel it for the week instead.";
        case "has_result":
          return "That raid already ran this lockout, so it stays. Close it instead.";
        case "not_started":
          return "That night hasn't started yet, so there's no result.";
        case "raid_cancelled":
          return "That raid is cancelled. Restore it first.";
        case "raid_closed":
          return "That raid is closed. Reopen it first.";
        case "raid_cleared":
          return "That raid is cleared, so there's nothing left to move.";
        case "no_bosses":
          return "That raid has no boss count, so it can't have a result.";
        case "fewer_than_before":
          return "That's fewer bosses than on an earlier night.";
        case "more_than_after":
          return "That's more bosses than on a later night. Correct that one first.";
        case "lockout_over":
          return "That lockout is over, so its raids are closed.";
        case "not_found":
          return "That isn't there any more.";
        case "team_removed":
          return "That team was removed.";
        case "off_night":
          return "That's an Optional night: sign up for it instead of calling out.";
        case "mandatory":
          return "That's a Mandatory night: everyone is in unless they call out.";
        case "not_on_team":
          return "They're not a Raider or Trial on this team.";
        case "cancelled":
          return "That night is cancelled.";
        case "no_raids":
          return "That night has no raids planned, so nobody is expected.";
        case "busy":
          return "That's a lot of changes at once. Wait a moment and try again.";
        case "unreachable":
          return "Couldn't reach Ready Check. Check your connection and try again.";
        case "bad_input":
          return "That didn't make sense. Check the date, time and raid.";
        default:
          return "That didn't work. Try again.";
      }
    },
  },
  // The Night page: one night's raids and who's coming.
  night: {
    eyebrow: (team: string) => `Night · ${team}`,
    back: "Back to schedule",
    backLink: "← Back to schedule",
    left: "Left since",
    gone: "That night isn't there any more.",
    noAccess: "Only officers, and the team's own raiders, can see this night.",
    editNight: "Edit night",
    cancelNight: "Cancel night",
    restoreNight: "Restore night",
    removeNight: "Remove night",
    raidsLabel: "Raids this night",
    raidsHeading: "Raids",
    noRaids: "No raids planned, so nobody is expected.",
    raidMenu: (name: string) => `Options for ${name}`,
    who: "Who's coming",
    whoOff: "Who signed up",
    bar: (inCount: number, out: number) => `${inCount} in · ${out} called out`,
    roles: (tanks: number, healers: number, damage: number) =>
      `${tanks} Tank${tanks === 1 ? "" : "s"} · ${healers} Healer${healers === 1 ? "" : "s"} · ${damage} Damage`,
    ofThoseIn: (roles: string) => `Of those in: ${roles}.`,
    /** Under the bar while fewer are in than the target (40 on a raid night): "2 short of 40." */
    short: (missing: number, size: number) => `${missing} short of ${size}.`,
    countIn: (n: number) => `${n} in`,
    /** A role's heading on a raid night: "7 in · 1 out", or "7 in" with nobody out. */
    countInOut: (n: number, out: number) => (out === 0 ? `${n} in` : `${n} in · ${out} out`),
    countOut: (n: number) => `${n} called out`,
    countUp: (n: number) => `${n} signed up`,
    /** Out of the night's spots, as on the Schedule page. */
    countOf: (n: number, of: number) => `${n}/${of}`,
    soon: (when: string) => `${String(when).charAt(0).toUpperCase()}${String(when).slice(1)}.`,
    raidPlayers: (size: number) => `${size} players`,
    rule: "Everyone is in unless they call out.",
    ruleOff: "Only those who sign up are in. It never counts for attendance.",
    filters: { label: "Show", everyone: "Everyone", in: "In", out: "Called out", signedUp: "Signed up", notSignedUp: "Not signed up" },
    // Night page option D (owner and UX, 2026-12-30).
    raidCount: (n: number) => `${n} raid${n === 1 ? "" : "s"}`,
    addRaid: "+ Add a raid",
    addRaidMenu: "Add a raid to this night",
    addRaidItem: (name: string, size: number) => `${name} (${size})`,
    raidAdded: "Raid added",
    showAllRaids: (n: number) => `Show all ${n} raids`,
    showFewerRaids: "Show fewer",
    search: "Find someone by name",
    searchKey: "/",
    clearSearch: "Clear search",
    matches: (n: number, of: number) => `${n} of ${of} match`,
    noMatch: "No match",
    calledOutTitle: "Called out",
    notSignedUpTitle: "Not signed up",
    outByYou: "Out · by you",
    outShort: "Out",
    railFooterOff: "Press Signed up to add someone. They move to their role.",
    nobodyOut: "Nobody has called out.",
    everyoneUp: "Everyone has signed up.",
    roleBar: "Jump to a role",
    roleSection: (role: string, n: number) => `${role}, ${n} in`,
    roleSectionOut: (role: string, n: number, out: number) => (out === 0 ? `${role}, ${n} in` : `${role}, ${n} in, ${out} out`),
    foldRole: (role: string) => `Show or hide ${role}`,
    filterCount: (label: string, n: number) => `${label} (${n})`,
    group: { TANK: "Tanks", HEALER: "Healers", DAMAGE: "Damage" },
    role: { TANK: "Tank", HEALER: "Healer", DAMAGE: "Damage" },
    roleLine: (role: string, off: string | null, offSpec: string | null) => (off ? `${role} · OS ${off}${offSpec ? ` (${offSpec})` : ""}` : role),
    noMain: "No main on this team",
    calledOut: (when: string) => `Called out ${when}`,
    signedUpAt: (when: string) => `Signed up ${when}`,
    place: { RAIDER: "Raider", TRIAL: "Trial" },
    detail: (cls: string, spec: string | null, place: string) => [cls, spec, place].filter(Boolean).join(" · "),
    nobody: "Nobody here.",
    stateLabel: (name: string) => `${name}'s attendance`,
    signUpLabel: (name: string) => `${name}'s sign-up`,
    you: "You",
    states: { in: "In", out: "Out", up: "Signed up", notUp: "Not signed up" },
    markedByYou: "Marked out by you",
    mine: { in: "You're in", out: "You called out", up: "You're signed up", notUp: "You're not signed up", callOut: "Call out", imIn: "I'm in", signUp: "Sign up", cancelSignUp: "Cancel sign-up", stateLabel: "Your attendance", signUpLabel: "Your sign-up" },
    /** The toast after a change, in the bot's words: "You're out for Wed, Dec 30." */
    toast: {
      out: (day: string) => `You're out for ${day}.`,
      in: (day: string) => `You're back in for ${day}.`,
      up: (day: string) => `You're signed up for ${day}.`,
      notUp: (day: string) => `Your sign-up for ${day} is cancelled.`,
    },
    dialog: {
      edit: "Edit night",
      new: "New night",
      dayLabel: "Day",
      startsLabel: (zone: string) => `Starts (${zone})`,
      lengthLabel: "Length",
      attendance: "Attendance",
      mandatory: "Mandatory",
      optional: "Optional",
      add: "Add night",
      told: "Everyone signed up is told in Discord.",
      cancel: "Cancel",
      save: "Save",
    },
    done: { saved: "Saved", cancelled: "Cancelled", restored: "Restored", removed: "Removed" },
    // Attendance (officers, once the night starts): marking the exceptions among those who were in.
    after: {
      button: "Take attendance",
      title: "Attendance",
      intro: "Officers only · tap the exceptions",
      states: { THERE: "Was there", NO_SHOW: "No-show", EXCUSED: "Excused" },
      markLabel: (name: string) => `Attendance for ${name}`,
      summary: (there: number, noShows: number, excused: number) => [
        `${there} there`,
        `${noShows} no-show${noShows === 1 ? "" : "s"}`,
        `${excused} excused`,
      ],
      saved: (name: string, mark: string) => `Saved: ${name} is ${mark}.`,
      /** After the first line, once someone is Excused. */
      excused: "They told an officer late, so it counts like a call-out.",
      undo: "Undo",
      undone: (name: string, mark: string) => `Undone: ${name} is ${mark} again.`,
      done: "Done",
      nobody: "Nobody was in, so there's nothing to mark.",
      refusal: (code: string): string => {
        switch (code) {
          case "not_started":
            return "That night hasn't started yet, so there's nothing to mark.";
          case "called_out":
            return "They called out of that night, so there's nothing to mark.";
          case "cancelled":
            return "That night is cancelled, so there's nothing to mark.";
          case "no_raids":
            return "That night had no raids, so nobody was expected.";
          case "not_on_team":
            return "They're not a Raider or Trial on that team any more.";
          case "not_found":
            return "That night isn't there any more.";
          default:
            return "That didn't save. Try again.";
        }
      },
    },
    classes: {
      DRUID: "Druid", HUNTER: "Hunter", MAGE: "Mage", PALADIN: "Paladin", PRIEST: "Priest", ROGUE: "Rogue", SHAMAN: "Shaman", WARLOCK: "Warlock", WARRIOR: "Warrior",
    } as Record<string, string>,
  },
  // The attendance card (officers only), on the player page and My character.
  attendance: {
    heading: "Attendance",
    headingFor: (team: string) => `Attendance on ${team}`,
    officersOnly: "Officers only. Raiders never see this, even about themselves.",
    window: "Last 4 lockout weeks",
    tag: "Officers only · last 4 lockout weeks",
    legend: "✓ was there · CO called out · NS no-show · Ex excused (told an officer late).",
    sinceLine: (line: string) => `Since joining: ${line}.`,
    wasThere: "Was there",
    of: (n: number, of: number) => `${n} of ${of}`,
    calledOut: "Called out",
    noShows: "No-shows",
    excused: "Excused",
    showedUp: "Showed up",
    percent: (p: number | null) => (p === null ? "None yet" : `${p}%`),
    stripLabel: "Raid nights, oldest first",
    states: { THERE: "Was there", CALLED_OUT: "Called out", NO_SHOW: "No-show", EXCUSED: "Excused" } as Record<string, string>,
    short: { THERE: "✓", CALLED_OUT: "CO", NO_SHOW: "NS", EXCUSED: "Ex" } as Record<string, string>,
    square: (date: string, state: string) => `${date}: ${state}`,
    noNights: "No raid nights held in the last 4 lockout weeks.",
    since: (p: number | null, nights: number, date: string) =>
      p === null ? `no raid nights yet since ${date}` : `${p}% of ${nights} raid night${nights === 1 ? "" : "s"} since ${date}`,
  },
  // The player page (officers): one place on a team.
  // Home: the greeting, the next night, what needs an officer, their own next nights.
  today: {
    greeting: (hour: number, name: string) => `${hour < 5 || hour >= 18 ? "Good evening" : hour < 12 ? "Good morning" : "Good afternoon"}, ${name}`,
    where: (guild: string, team: string | null) => (team && String(team).toLowerCase() !== String(guild).toLowerCase() ? `${guild} · ${team}` : guild),
    nextNight: "Next night",
    nextNightWhen: (ago: string) => `Next night · ${ago}`,
    players: (n: number) => `${n} players`,
    noNext: "No nights are coming up yet.",
    addNights: "Add raid nights",
    when: (day: string, time: string) => `${day} · ${time}`,
    statIn: "In",
    statOut: "Called out",
    statUp: "Signed up",
    openNight: "Open night",
    needsYou: "Needs you",
    nothing: "Nothing needs you",
    waiting: (n: number) => (n === 1 ? "1 join request waiting" : `${n} join requests waiting`),
    review: "Review",
    oldest: (ago: string) => `Oldest asked ${ago}`,
    trialsDue: (n: number) => (n === 1 ? "1 Trial due for review" : `${n} Trials due for review`),
    trialsNamed: (names: string, more: number) => `${names}${more > 0 ? ` and ${more} more` : ""}`,
    callMeOut: "Call me out",
    rosterLink: "Roster",
    freelancers: (n: number) => (n === 1 ? "1 Freelancer has no team" : `${n} Freelancers have no team`),
    pickTeams: "Pick teams",
    fix: "Fix",
    warning: {
      no_officer_channel: "No officer channel",
      officer_channel_perms: "Requests can't be posted",
      join_post_hidden: "Join post can't be seen",
      join_post_perms: "Join post can't be posted",
      schedule_post_perms: "Schedule post can't be posted",
    },
    warningSub: {
      no_officer_channel: "Join requests have nowhere to go",
      officer_channel_perms: "Ready Check can't post in the officer channel",
      join_post_hidden: "Visitors can't see the Ask to join post",
      join_post_perms: "Ready Check can't post the Ask to join post",
      schedule_post_perms: "Ready Check can't post a schedule post",
    },
    yourNights: "Your next nights",
    noYourNights: "You have no coming nights.",
    notOnTeam: "You're not on a team's roster yet.",
  },
  // Settings: the setup summary, then the Discord posts.
  viewAs: {
    menuItem: "View as a test person…",
    staging: "STAGING",
    title: "View as a test person",
    intro: (guild: string) => `See the site exactly as they do. Anything you do counts as them, under their rank's rules. Only test people from ${guild}, only on staging.`,
    find: "Find a test person",
    filters: "Show",
    all: "All",
    officers: "Officers",
    raiders: "Raiders",
    trials: "Trials",
    rank: { OFFICER: "Officer", RAIDER: "Raider", TRIAL: "Trial", FREELANCER: "Freelancer", PENDING: "Waiting to join", VISITOR: "Not in the guild" },
    noTeam: "No team",
    sub: (rank: string, team: string | null) => `${rank} · ${team ?? "No team"}`,
    viewAs: "View as",
    viewAsName: (name: string) => `View as ${name}`,
    officerChip: "Officer",
    officerName: (name: string) => `Officer: ${name}`,
    officerTip: "Give this test person the guild's Officer role",
    none: "No test people in this guild yet. Use /ghosts seed in Discord to add some.",
    noMatch: "Nobody matches that.",
    close: "Close",
    loading: "Loading test people…",
    failed: "Couldn't do that. Try again.",
    bar: "Viewing as",
    barLabel: "Viewing as a test person",
    note: "· Everything you do counts as them. Staging only.",
    someoneElse: "Someone else",
    backToMe: "Back to me",
  },
  settings: {
    title: "Settings",
    officersOnly: "Only officers can change settings.",
    pickGuild: "Pick the guild to see its settings on the setup page.",
    toSetup: "Open setup",
    posts: "Discord posts",
    postsIntro: "Ready Check keeps these posts in Discord up to date by itself.",
    intro: "Everything from setup. Edit opens that step.",
    schedule: (team: string) => `Schedule post, ${team}`,
    scheduleOne: "Schedule post",
    scheduleNote: "one per team, kept up to date",
    join: "Join post",
    joinNote: "Ask to join, for anyone in the server",
    requests: "Join request posts",
    requestsNote: "one per request, with Approve and Decline",
    notPosted: "No channel",
    changeChannel: "Change channel",
    choose: "Choose a channel",
    wizardButton: "Setup wizard",
    lastPosted: (ago: string) => `last posted ${ago}`,
    repost: "Repost",
    reposting: "Reposting…",
    reposted: "Ready Check posts it again within a minute.",
    repostFailed: "Couldn't repost it. Try again.",
    raiders: {
      title: "Raiders on the website",
      toggle: "Let raiders sign in",
      off: "Only leaders and officers can sign in. Raiders use Discord.",
      on: "Raiders can sign in to see the schedule, call out and update their character.",
      readOnly: "Only leaders and officers can change this.",
      savedOn: "Raiders can now sign in.",
      savedOff: "Raiders can no longer sign in. Anyone signed in as a raider is signed out.",
      failed: "Couldn't save that. Try again.",
    },
  },
  player: {
    back: "Roster",
    eyebrow: (team: string, place: string) => `${team} · ${place}`,
    gone: "That player isn't on this roster any more.",
    officersOnly: "Only officers and guild leaders can open a player's page.",
    placeOn: (team: string) => `Place on ${team}`,
    placeLegend: "Place",
    reviewBy: (date: string) => `Up for review on ${date}. Change it to Raider when they pass.`,
    noReview: "No review date.",
    since: (date: string) => `On the team since ${date}.`,
    changed: (name: string, place: string) => `${name} is now a ${place}.`,
    nights: "Coming nights",
    noNights: "No nights coming up.",
    pastLater: "Past attendance shows here once attendance marking arrives.",
    character: "Character",
    mainWord: "main",
    ms: "MS",
    os: "OS",
    discordLine: (username: string, joined: string | null) => `Discord: ${username}${joined ? ` · joined ${joined}` : ""}`,
    noCharacter: "No main on this team.",
    discord: "Discord",
    joined: "Joined",
    unknown: "Unknown",
    note: "Officer note",
    noteHint: "Only officers and guild leaders see this note. Up to 1000 characters.",
    noNote: "No note yet.",
    editNote: "Edit note",
    saveNote: "Save note",
    noteSaved: "Note saved",
    noteCleared: "Note cleared",
    noteBad: "That note is too long, or holds characters it can't.",
    leave: "Leave the roster",
    leaveLine: (team: string) => `Take them off ${team}, or remove them from the guild. Each asks you to confirm and takes an optional reason.`,
    takeOff: (team: string) => `Take off ${team}`,
    ended: "They're no longer on this team.",
    failed: "That didn't save. Check your connection and try again.",
  },
  // My character: the person's own characters and nights.
  me: {
    eyebrow: "You",
    title: "My character",
    placeOn: (place: string, team: string) => `${place} on ${team}`,
    onTeam: (team: string) => `On ${team}`,
    noTeam: "Not on a team yet",
    noCharacter: "You have no character yet. Ask to join a guild with /join in Discord to add one.",
    mainSpec: "MS",
    offSpec: "OS",
    none: "None",
    roleSpec: (role: string, spec: string) => `${role} · ${spec}`,
    changeSpecs: "Change specs",
    rename: "Rename",
    done: "Done",
    specHint: "Officers see a change on the roster straight away. Your class can't change while you're on a roster.",
    specChip: (spec: string, role: string) => `${spec} (${role})`,
    mainSaved: (spec: string) => `MS is now ${spec}`,
    offSaved: (spec: string | null) => (spec ? `OS is now ${spec}` : "OS cleared"),
    firstName: "First name",
    lastName: "Last name",
    nameHint: "2 to 12 letters each, as the game shows them. Accents are fine.",
    save: "Save",
    cancel: "Cancel",
    renamed: (name: string) => `Renamed to ${name}`,
    refusal: {
      bad_name: (field: string) => `${field === "first" ? "First" : "Last"} name: 2 to 12 letters, as the game shows them. Accents are fine.`,
      name_taken: "Someone in one of your guilds already has that name.",
      bad_specs: "That spec isn't one of your class's.",
      not_found: "That character isn't there any more.",
      failed: "That didn't save. Check your connection and try again.",
    },
    nights: "Your nights",
    nightsFor: (team: string) => `Your nights · ${team}`,
    noNights: "No nights coming up.",
    notPlaced: "You're not on a team yet, so there are no nights to show.",
    states: { in: "In", out: "Called out", up: "Signed up", notUp: "Not signed up" },
    noRaids: "No raids planned",
    offNightOptIn: "Optional",
  },
  signInFailed: {
    cancelled: "You chose Cancel on Discord's screen, so you're not signed in.",
    expired: "That sign-in took too long or was started in another browser. Please try again.",
    mismatch: "That sign-in link didn't match this browser, so it was stopped for your safety. Please try again.",
    discord_error: "Discord didn't answer as expected. Please try again in a moment.",
    refused:
      "This Discord account can't sign in to Ready Check. To use a different account, sign out of Discord in this browser, then sign in again. Ask an officer if that seems wrong.",
    rate_limited: "Too many sign-in attempts. Please wait a minute and try again.",
    server_error: "Something went wrong on our side. Please try again in a moment.",
    unavailable: "Sign-in isn't set up here yet.",
    unknown: "Something went wrong while signing in. Please try again.",
  },
} as const;

export type SignInFailureReason = Exclude<keyof typeof text.signInFailed, "unknown">;
