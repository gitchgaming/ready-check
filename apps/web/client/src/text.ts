// Every word the site shows people lives here, so wording stays consistent and
// can be reviewed in one place (phase 0c rule: user-facing text in one place).
import { GUIDE_SECTIONS } from "./guide/content.js";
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
  onlyName: "Ready Check only learns your Discord ID and name.",
  privacyLink: "Privacy",
  termsLink: "Terms",
  /** The footer's line (the first year is the repository's first). */
  copyright: `© 2026–${new Date().getFullYear()} Ready Check. All rights reserved.`,
  guideLink: "User guide",
  loading: "Loading…",
  close: "Close",
  beta: "Beta",
  signIn: "Sign in with Discord",
  // The front page for visitors who aren't signed in (owner's pick, option A, 2026-12-30).
  landing: {
    navLabel: "Front page",
    features: "Features",
    howItWorks: "How it works",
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
      { title: "Lineup builder", body: "Fill each group, see which buffs you're missing, and publish it for your raiders." },
    ],
    notAffiliated: "Not affiliated with Blizzard Entertainment or Discord.",
    footerLinks: "About Ready Check",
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
    updated: "Last updated 2 January 2027",
    intro: "Ready Check keeps a guild's raid roster, sign-ups and attendance for its officers. This is what it keeps about you, who sees it and for how long.",
    glanceHeading: "At a glance",
    glance: [
      "It knows you by your Discord account. It never sees your email, password, friends or messages.",
      "Today there are no ads, no analytics and no tracking cookies, and nothing is sold.",
      "Your guild's officers see what's kept about you in their guild. Attendance is the guild's to see, but raiders never see officers' notes.",
      "What's kept stays until it's removed, and encrypted backups keep a copy for up to 12 months.",
    ],
    sections: [
      {
        heading: "From Discord",
        points: [
          "Your Discord account's ID and display name, so the bot and the website know it's you.",
          "Signing in to the website asks Discord only for those. Discord's sign-in token is used once to learn who you are, then thrown away.",
          "While the bot runs, it holds each server's member list and roles in memory to know who's an officer. That list is never saved.",
        ],
      },
      {
        heading: "What you add",
        points: [
          "Your characters: their names, classes and specs (MS and OS).",
          "Your note to the officers when you ask to join.",
          "Which raid nights you sign up for or call out of.",
        ],
      },
      {
        heading: "What your guild's officers add",
        points: [
          "Whether you were approved or declined, and their reason if they decline.",
          "Your place: which team you're on as a Raider or Trial, or that you're a Freelancer, and a Trial's review date.",
          "Marks after a raid night, such as a no-show or excused.",
          "Whether they brought you in from the bench, and the lineups they build.",
          "Who was in each raid on a night, by character, so the lineup can show who's already saved to it until the weekly reset.",
          "Notes about a character, which only that guild's officers see.",
          "If they remove you from the guild, their reason and your place in the Archive: the teams you were on and your characters' names as they were then (so nobody else in the guild can take them). An officer can bring you back, and you can ask to join again.",
        ],
      },
      {
        heading: "A record of changes",
        points: ["Each change records who made it, when and which records it touched, with any reason they typed."],
      },
      {
        heading: "Who sees it",
        points: [
          "Your guild's officers and guild leaders see everything above for their guild, and nothing about you in other guilds.",
          "Raiders never see officers' notes, join requests, decline reasons or a Trial's review date, nor who set an attendance mark.",
          "Anyone who can read the schedule channel sees who signed up for or called out of a raid night, and the posted lineup, by character name and class.",
          "Each guild chooses whether its raiders can sign in to the website. Where they can, everyone in the guild sees its rosters, raid nights, sign-ups and attendance (each raid night's marks, such as a no-show or excused, who was in each raid, and each person's attendance record) by character name, class and spec, and changes only their own.",
          "Officers see your Discord name on your join request, on your player page, in the Archive and when they search the roster. Everyone else sees your character's name.",
          "Nobody else. Ready Check doesn't share or sell what it keeps.",
        ],
      },
      {
        heading: "The website",
        points: [
          "You never need to sign in: everything a raider does works in Discord.",
          "Signing in sets one cookie that keeps you signed in. It lasts 30 days from when you last used the site, and 90 days at most. Signing out deletes it. A second cookie lasts only the few minutes it takes to sign in.",
          "Your browser also remembers a few choices on this device, which are never sent to Ready Check: whether lineups show class colors, how you group people on a night's page and the Roster, which parts of a page you folded or shortened, such as the Lineup's player card, and which guide you last read (raider, Freelancer, officer or guild leader, for Discord or the website). A lineup you haven't saved is kept until you close the tab.",
          "Your IP address is used for a moment, in memory, to limit how fast requests come in. It isn't saved, and nothing records the pages you visit.",
          "Everything the website uses, fonts included, comes from Ready Check itself, so no other company learns you visited.",
        ],
      },
      {
        heading: "Where it's kept",
        points: [
          "In one database run by Railway, a hosting company, in the United States. Backups are encrypted and kept there too.",
          "Only Ready Check's owner can open the database or its backups.",
        ],
      },
      {
        heading: "How long it's kept",
        points: [
          "Your characters, places and history stay while your guild uses Ready Check, and after you leave it, so officers keep their records.",
          "Signing in keeps your Discord account's ID and display name, even if you aren't in any guild here.",
          "Encrypted backups are kept for up to 12 months, so something removed can stay in a backup until that backup is deleted.",
        ],
      },
      {
        heading: "Your choices",
        points: [
          "You can rename your own characters and change their specs at any time.",
          "You can withdraw a request to join before it's decided.",
          "Removing your data on request isn't built yet. Until it is, ask your guild's officers. They can take you off their teams or remove you from the guild, but that doesn't erase what's kept about you.",
        ],
      },
      {
        heading: "Younger players",
        points: ["Ready Check is for people old enough to use Discord where they live, and at least 13."],
      },
      {
        heading: "Changes to this page",
        points: ["When what Ready Check keeps or shares changes, this page changes with it and the date at the top moves. A bigger change, such as keeping something new, adding ads or sharing with another company, is announced in Discord before it applies."],
      },
    ],
  },
  terms: {
    title: "Terms",
    updated: "Last updated 1 January 2027",
    intro: "By using Ready Check, the Discord bot or this website, you agree to these terms.",
    sections: [
      {
        heading: "What it is",
        points: ["Ready Check helps a World of Warcraft guild's officers run rosters, raid sign-ups and attendance. It's free today, and run by its owner."],
      },
      {
        heading: "Using it fairly",
        points: [
          "Use it for your guild's raiding, the way the bot and the website let you.",
          "Don't try to break it, overload it, get into what isn't yours, or use it to harass anyone.",
          "Officers: you answer for what you write about players, such as notes, reasons and marks. Keep it fair and about raiding.",
          "Follow Discord's and Blizzard's rules while you use it.",
        ],
      },
      {
        heading: "No guarantees",
        points: [
          "Ready Check is offered as it is. It may have mistakes, go down, change or stop. Keep your own copy of anything that matters to you.",
          "As far as the law allows, its owner isn't responsible for any loss from using it or from not being able to.",
        ],
      },
      {
        heading: "Access",
        points: [
          "Its owner may pause or end a person's or a guild's access to keep Ready Check working and fair.",
          "A guild can stop using it at any time by removing the bot.",
        ],
      },
      {
        heading: "Who owns what",
        points: [
          "Ready Check, its name, code and design belong to its owner. The code being public on GitHub doesn't give anyone the right to copy or run it. All rights reserved.",
          "What you write stays yours. You let Ready Check keep and show it as the Privacy page describes.",
        ],
      },
      {
        heading: "Not affiliated",
        points: ["Ready Check isn't affiliated with or endorsed by Blizzard Entertainment or Discord. World of Warcraft and Warcraft are trademarks of Blizzard Entertainment, Inc."],
      },
      {
        heading: "Changes",
        points: ["These terms may change. The date at the top says when they last did, and a bigger change is announced in Discord before it applies."],
      },
      {
        heading: "Questions",
        points: ["Ask your guild's officers, who can pass them on to Ready Check's owner."],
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
    teamLabel: "Team",
    pickATeam: "Pick a team.",
    freelancerLine: "In the guild, on no team. They can sign up for any raid.",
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
    noTeamsLine: "This guild has no team yet. Add one in Settings, or approve them as a Freelancer.",
    teamsChanged: "The guild's teams changed, so the pick was reset.",
    reasonLabel: "Reason",
    reasonHint: "They'll see it.",
    reasonCount: (n: number, max: number) => `${n} of ${max}`,
    askAgainLabel: "They can ask again",
    askAgain: { week: "In 7 days", now: "Straight away" } as const,
    deciding: "Saving…",
    ownRequest: "Another officer has to decide your request.",
    /** "Maelis Hopeful approved as Trial on Main Raid, review Jan 25. We'll let them know."; the bot's REQ_LIST_TEXT.approved says the same. */
    approved: (name: string, place: string, team: string | null, review: string | null, ghost: boolean) =>
      `${name} approved as ${place}${team ? ` on ${team}${review ? `, review ${review}` : ""}.` : "."}${ghost ? "" : " We'll let them know."}`,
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
          return "They're already on that team. Pick another, or approve them as a Freelancer.";
        case "no_characters":
          return "They have no characters to place. Approve them as a Freelancer.";
        case "freelancer_no_team":
          return "A Freelancer has no team. Pick Raider or Trial to put them on one.";
        case "team_needed":
          return "A Raider or Trial needs a team. Pick one, or approve them as a Freelancer.";
        case "main_elsewhere":
          return `${main ?? "Their main"} is already the main on ${team ?? "another team"}. Approve them as a Freelancer, then add them to the team with another character.`;
        case "bad_reason":
          return "Reason: at most 200 characters, with no hidden characters.";
        default:
          return "Something went wrong handling that.";
      }
    },
    notAllowed: "You can't decide this request.",
    starting: "Ready Check is starting up. Try again in a minute.",
    unreachable: "Couldn't reach Ready Check. Try again.",
  },
  /** The rank badges' words (UX's "Rank badges"). */
  rank: { GUILD_LEADER: "Guild Leader", OFFICER: "Officer", RAIDER: "Raider", TRIAL: "Trial", FREELANCER: "Freelancer" },
  // Feature 4: Add, Take off, Change type and Remove from the guild.
  manage: {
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
    addButton: (name: string) => `Add ${name}`,
    takeOff: "Take off",
    takeOffButton: (name: string) => `Take ${name} off`,
    reasonLabel: "Reason (optional)",
    theyllSeeIt: "They'll see it.",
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
    // Slice 2: Change between Raider and Trial.
    makeType: (name: string, place: string) => `Make ${name} a ${place}`,
    typeLine: (place: string) => (place === "Trial" ? "A new Trial's review date is 4 weeks from today." : "They keep their characters and this place."),
    changedType: (name: string, place: string) => `${name} is now a ${place}`,
    // Slice 3: Remove from the guild.
    removeFromGuild: "Remove from guild",
    removeButton: (name: string) => `Remove ${name} from the guild`,
    removalEnds: (teams: string[]) => `Ends ${teams.length ? `their place${teams.length === 1 ? "" : "s"} on ${listAnd(teams)} and ` : ""}any sign-ups for coming nights.`,
    removalPending: "Their join request ends too.",
    removalNoUndo: "This can't be undone. They can ask to join again.",
    /** An approved member goes to the Archive instead. */
    removalArchive: "They go to the Archive on the Roster page, where an officer can reinstate them.",
    removed: (name: string, guild: string) => `${name} removed from ${guild}`,
    removedArchived: (name: string, guild: string) => `${name} removed from ${guild} and archived`,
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
        case "not_undoable":
          return "That change can't be undone.";
        case "already_on_team":
          return "They're on this team already.";
        case "main_elsewhere":
          return team ? `That character is the main on ${team} now. Pick another.` : "That character is the main on another team now. Pick another.";
        case "place_ended":
          return "They're no longer on this team.";
        case "feature_off":
          return "Alts aren't switched on yet.";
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
    /** "34 Raiders · 5 Trials · 8 Freelancers", leaving out a group of 0. */
    summary: (raiders: number, trials: number, freelancers: number) =>
      [
        raiders ? `${raiders} ${raiders === 1 ? "Raider" : "Raiders"}` : null,
        trials ? `${trials} ${trials === 1 ? "Trial" : "Trials"}` : null,
        freelancers ? `${freelancers} ${freelancers === 1 ? "Freelancer" : "Freelancers"}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    teamOption: (name: string, people: number) => `${name} (${people})`,
    group: { RAIDER: "Raiders", TRIAL: "Trials", FREE_LANCER: "Freelancers" } as const,
    trialWeek: (week: number) => `Trial, week ${week}`,
    someone: "Someone",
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
      freelancers: (n: number) => (n === 1 ? "Freelancer" : "Freelancers"),
      tanks: (n: number) => (n === 1 ? "Tank" : "Tanks"),
      healers: (n: number) => (n === 1 ? "Healer" : "Healers"),
      damage: (_n: number) => "Damage",
    },
    /** A class panel's title and the filter line's words: "Druids". */
    classPlural: (cls: string) => `${cls}s`,
    /** The page's region, for screen readers: "Main Raid roster". */
    regionLabel: (team: string) => `${team} roster`,
    /** A panel's name for screen readers: "Healers, 11". */
    sectionLabel: (title: string, n: number) => `${title}, ${n}`,
    /** Phones, under the title: "Main Raid · by role". */
    teamBy: (team: string, grouping: string) => `${team} · by ${String(grouping).toLowerCase()}`,
    /** With a filter on: "4 of 55". */
    ofTotal: (n: number, of: number) => `${n} of ${of}`,
    /** Read out as the filters or the search change. */
    matchCount: (n: number, of: number) => `${n} of ${of} shown`,
    clear: "Clear",
    filter: "Filter",
    filterCount: (n: number) => `Filter ${n}`,
    /** Phones: "View and filter", sliding up from Filter (owner, 2027-01-01). */
    drawer: {
      title: "View and filter",
      close: "Close",
      rank: "Rank",
      role: "Role",
      classes: "Class",
      show: (n: number) => `Show ${n}`,
      showAll: (n: number) => `Show all ${n}`,
    },
    waitingCard: (n: number) => `${n} waiting to join`,
    altsLabel: "Alt:",
    tile: (n: number, label: string) => `${n} ${label}`,
    search: "Find someone by name",
    // Class quick filters (owner, 2026-12-30): one class at a time, with the tiles and the search.
    classes: { label: "Class", short: "CLASS", all: "All classes" },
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
      teams: "Teams",
      joins: "Join requests",
      joinsValue: (channel: string | null, auto: boolean) =>
        `${channel ? `#${channel}` : "Not chosen"}${auto ? ", auto-approve on" : ", officers decide"}`,
      nights: "Raid nights",
      /** Settings with several teams: a row per team. */
      nightsOf: (team: string) => `Raid nights, ${team}`,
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
      noEmbeds: "Ready Check can post the schedule here, but not the lineups. Give it Embed Links in this channel.",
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
    /** Where auto-approve puts someone asking to be a Raider: the guild's one team. With several, or none, they wait for an officer. Freelancers always wait for an officer. */
    autoApproveWhere: (f: { multipleTeams: boolean }) => `as a Trial on the guild's team. ${f.multipleTeams ? "With several teams, they wait for an officer. " : ""}Freelancers still wait for an officer.`,
    autoApproveOn: (where: string) => `On: anyone in the server who asks to be a Raider gets in, ${where}`,
    turnOn: "Turn on auto-approve",
    turnOff: "Turn off auto-approve",
    confirmAutoApprove: (where: string) => [
      "Turn on auto-approve?",
      `Anyone in the server who asks to be a Raider will get in, ${where}`,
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
    intro: (zoneLong: string, zone: string) => `Times are ${zoneLong} (${zone}).`,
    addRaid: "Add raid",
    tabs: { label: "Schedule views", coming: "Coming weeks", weekly: "Weekly", past: "Past" },
    views: { label: "Show as", list: "List", calendar: "Calendar" },
    legend: { label: "Key", raidNight: "Mandatory: everyone is in unless they call out", offNight: "Optional: sign up; only a no-show from the lineup counts" },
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
      // On phones, after the count: "11/13 bosses · to Sat".
      toDay: (day: string) => `to ${day}`,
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
      // Null is a night never filled in.
      count: (down: number | null, of: number) => `${down ?? "–"}/${of}`,
      bosses: (down: number | null, of: number) => `${down ?? "–"}/${of} boss${of === 1 ? "" : "es"}`,
      bossesRead: (down: number, of: number) => `${down} of ${of} boss${of === 1 ? "" : "es"}`,
      bossesBlank: (of: number) => `bosses not filled in, ${of} in all`,
      ofBosses: (of: number) => `/ ${of} boss${of === 1 ? "" : "es"}`,
      size: (players: number, bosses: number | null) => (bosses === null ? `${players} players` : `${players} players · ${bosses} boss${bosses === 1 ? "" : "es"}`),
      heading: "Results",
      pick: (raid: string) => `Bosses down in ${raid}`,
      blank: "–",
      cleared: "Cleared",
      open: "Open",
      // After "13/13 bosses" where no Cleared tag is, for screen readers.
      clearedToo: ", cleared",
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
    who: {
      button: "Who was in",
      buttonLabel: (raid: string) => `Who was in ${raid}`,
      title: "Who was in",
      eyebrow: (raid: string) => raid,
      count: (ticked: number, size: number) => `${ticked} ticked · raid of ${size}`,
      lead: "Everyone ticked is saved to this raid until the reset. Keep anyone who was there for even one kill.",
      noKill: "No boss died in it that night, so nobody is saved by it.",
      lineup: "Lineup",
      subs: "Subs",
      added: "Added",
      add: "+ Add someone from the team",
      addHeading: "Rest of the team",
      savedTo: (raid: string) => `Saved to ${raid}`,
      away: { CALLED_OUT: "Called out", NO_SHOW: "No-show", EXCUSED: "Excused", NOT_IN: "Not in that night" } as const,
      noName: "No name",
      save: "Save",
      cancel: "Cancel",
      reset: "Back to the lineup",
      saved: "Who was in is saved.",
      loading: "Loading…",
      failed: "Who was in couldn't be loaded. Close this and try again.",
      refused: {
        saved_elsewhere: "Someone you ticked is saved to another copy of this raid, so they can't have been in it. They're marked below.",
        no_result: "Fill in the raid's bosses for that night first.",
        raid_cancelled: "That raid was cancelled, so nobody was in it.",
        night_cancelled: "That night was cancelled, so nobody was in its raids.",
        not_member: "Someone on the list isn't in the guild any more. Close this and open it again.",
        other: "That couldn't be saved. Try again.",
      },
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
    mandatoryTag: "Mandatory",
    cancelledTag: "Cancelled",
    movedFrom: (day: string) => `Moved from ${day}`,
    /** A raid with bosses down (owner, 2026-12-31): "Cont'd from Wed", read out as "Continued from Wednesday". */
    contdFrom: (day: string) => `Cont'd from ${day}`,
    continuedFrom: (day: string) => `Continued from ${day}`,
    started: "Started",
    ended: "Ended",
    results: "Results",
    resultsFor: (when: string) => `Results for ${when}`,
    changeResult: (raid: string, result: string, when: string) => `${raid}, ${result}, change the result for ${when}`,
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
      closed: (raid: string) => `Closed ${raid}`,
      reopened: (raid: string) => `Reopened ${raid}`,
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
      offNightCounts: "Only a no-show from the lineup counts",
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
        case "joined_since":
          return "They joined the team after that night started.";
        case "cancelled":
          return "That night is cancelled.";
        case "no_raids":
          return "That night has no raids planned, so nobody is expected.";
        case "marked_no_show":
          return "They're marked No-show. Change that to Was there in Take attendance first.";
        case "busy":
          return "That's a lot of changes at once. Wait a moment and try again.";
        case "unreachable":
          return "Couldn't reach Ready Check. Check your connection and try again.";
        case "bad_input":
          return "That didn't make sense. Check the date, time and raid.";
        case "stale":
          return "Someone changed that since. The page now shows who's in.";
        case "saved_elsewhere":
          return "They're saved to another copy of this raid this lockout, so they can't have been in this one.";
        case "other_copy":
          return "They're in another copy of this raid that night. Move them from there.";
        case "too_many":
          return "That's more people than one raid can have had.";
        case "not_member":
          return "They aren't in the guild any more.";
        default:
          return "That didn't work. Try again.";
      }
    },
  },
  // The Night page: one night's raids and who's coming.
  night: {
    eyebrow: (team: string) => `Night · ${team}`,
    back: "Back to schedule",
    backLink: "← Schedule",
    /** The top line's kind and when: "Mandatory · in 5 days". */
    kindWhen: (kind: string, when: string | null) => (when ? `${kind} · ${when}` : kind),
    /** A class's panel heading when grouped by class. */
    classGroup: { DRUID: "Druids", HUNTER: "Hunters", MAGE: "Mages", PALADIN: "Paladins", PRIEST: "Priests", ROGUE: "Rogues", SHAMAN: "Shamans", WARLOCK: "Warlocks", WARRIOR: "Warriors" } as Record<string, string>,
    noClass: "No class",
    /** Called out's one line: as many first names as fit, then this, which opens them all. */
    moreOut: (n: number) => `+${n} more`,
    /** Where no name fits beside Called out: the button opens them all. */
    showOut: (n: number) => `Show ${n}`,
    allOut: "Everyone who called out",
    showRow: (name: string) => `${name}: show their row`,
    /** The phone's folded raids: "3 raids", then their names. */
    raidsFolded: (n: number) => `${n} raid${n === 1 ? "" : "s"}`,
    left: "Left since",
    gone: "That night isn't there any more.",
    noAccess: "Only people in the guild can see this night.",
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
    roles: (tanks: number, healers: number, damage: number) =>
      `${tanks} Tank${tanks === 1 ? "" : "s"} · ${healers} Healer${healers === 1 ? "" : "s"} · ${damage} Damage`,
    /** Under the bar while fewer are in than the target (40 on a raid night): "2 short of 40." */
    short: (missing: number, size: number) => `${missing} short of ${size}.`,
    /** An Optional night: "2 short", as "8/10" beside it already says of what (UX). */
    shortOff: (missing: number) => `${missing} short`,
    countIn: (n: number) => `${n} in`,
    /** A role's heading on a raid night: "7 in · 1 out", or "7 in" with nobody out. */
    countInOut: (n: number, out: number) => (out === 0 ? `${n} in` : `${n} in · ${out} out`),
    /** Freelancers signed up and waiting: they could still be brought in. */
    onBench: (n: number) => `+${n} on the bench`,
    /** Out of the night's spots: "39/40". */
    countOf: (n: number, of: number) => `${n}/${of}`,
    /** With no raids to measure against. */
    countUp: (n: number) => `${n} signed up`,
    soon: (when: string) => `${String(when).charAt(0).toUpperCase()}${String(when).slice(1)}.`,
    raidPlayers: (size: number) => `${size} players`,
    rule: "Everyone is in unless they call out.",
    ruleOff: "Only those who sign up are in. A no-show counts for attendance if they were put in the lineup.",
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
    searchShort: "Find someone",
    searchKey: "/",
    clearSearch: "Clear search",
    matches: (n: number, of: number) => `${n} of ${of} match`,
    noMatch: "No match",
    calledOutTitle: "Called out",
    notSignedUpTitle: "Not signed up",
    signedUpTitle: "Signed up",
    nobodyUpYet: "Nobody has signed up yet.",
    /** Phones, on an Optional night: the tabs, "Signed up 8/10" and "Not signed up 52". */
    upTabs: "Who's signed up",
    /** Phones: the button that holds Group by. */
    view: "View",
    outShort: "Out",
    byYou: "by you",
    bench: {
      title: "Bench",
      section: (role: string, n: number) => `Bench: ${role}, ${n}`,
      label: (n: number) => `Bench, ${n}`,
      bringIn: "Bring in",
      bringInName: (name: string) => `Bring in ${name}`,
      broughtInName: (name: string) => `Brought in ${name}`,
      benchedName: (name: string) => `${name} is on the bench`,
      benchName: (name: string) => `Put ${name} back on the bench`,
    },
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
    /** An Optional night's one button: Remove in the roles, Sign up in Not signed up. */
    addSignUp: "Sign up",
    addSignUpName: (name: string) => `Sign up ${name}`,
    signUpAdded: (name: string) => `Signed up ${name}`,
    signUpRemoved: (name: string) => `Removed ${name}'s sign-up`,
    removeSignUp: "Remove",
    removeSignUpName: (name: string) => `Remove ${name}'s sign-up`,
    you: "You",
    states: { in: "In", out: "Out" },
    markedByYou: "Marked out by you",
    mine: { in: "You're in", out: "You called out", up: "You're signed up", notUp: "You're not signed up", bench: "You're signed up, on the bench", callOut: "Call out", imIn: "I'm in", signUp: "Sign up", cancelSignUp: "Cancel sign-up", stateLabel: "Your attendance" },
    /** The toast after a change, in the bot's words: "You're out for Wed, Dec 30." */
    toast: {
      out: (day: string) => `You're out for ${day}.`,
      in: (day: string) => `You're back in for ${day}.`,
      up: (day: string) => `You're signed up for ${day}.`,
      bench: (day: string) => `You're signed up for ${day}, on the bench.`,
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
    // A night that has started (UX's started-night build spec; the owner 2027-01-01 and 2027-01-02): who was in each raid.
    started: {
      heading: "Who was there",
      headingGuild: "Who was in each raid",
      there: (n: number) => `${n} there`,
      noShows: (n: number) => `${n} no-show${n === 1 ? "" : "s"}`,
      excused: (n: number) => `${n} excused`,
      calledOut: (n: number) => `${n} called out`,
      grouping: { raid: "Raid", role: "Role", class: "Class" },
      inRaid: (n: number, saved: boolean) => `${n} in · ${saved ? "saved" : "not saved"}`,
      notFilled: "Not filled in yet.",
      noLineup: "This raid had no lineup.",
      fillMandatory: "Add everyone who was in",
      fillOptional: "Add everyone who signed up",
      filledAll: (raid: string) => `Added everyone there who wasn't in a raid to ${raid}.`,
      sub: "Sub · didn't play",
      notInRaid: "Not in a raid",
      calledOutBox: "Called out",
      noSpot: "Signed up, no spot",
      noSpotHint: "Doesn't count for attendance",
      nobodyHere: "Nobody here.",
      markLabel: (name: string, raid: string | null, mark: string) => `${name}${raid ? `, ${raid}` : ""}: ${String(mark).toLowerCase()}`,
      thatNight: "That night",
      thisRaid: "This raid",
      hints: { countsAgainst: "counts against them", likeCallOut: "like a call-out", doesntCount: "doesn't count" },
      moveTo: (raid: string) => `Move to ${raid}`,
      takeOut: "Take out of this raid",
      filled: "Filled",
      filledInto: (raid: string) => `Filled into ${raid}`,
      filledLabel: (name: string) => `Filled: ${name}`,
      inRaids: (raids: string) => `In ${raids}`,
      add: "+ Add someone",
      addTitle: (raid: string) => `Add someone to ${raid}`,
      addSearch: "Find someone by name",
      addButton: (name: string) => `Add ${name}`,
      whereCalledOut: "Called out. Adding them marks them there.",
      whereOther: (raid: string) => `In ${raid}. Move them from there.`,
      whereSaved: (raid: string) => `Saved to ${raid}`,
      whereSub: (raid: string) => `Sub in ${raid}`,
      whereNone: "Not in a raid",
      whereNoSignUp: "Didn't sign up",
      nobodyToAdd: "Nobody else to add.",
      moved: (name: string, raid: string) => `Moved ${name} to ${raid}.`,
      tookOut: (name: string, raid: string) => `Took ${name} out of ${raid}.`,
      added: (name: string, raid: string) => `${name} filled in ${raid}.`,
      marked: (name: string, mark: "THERE" | "NO_SHOW" | "EXCUSED") => (mark === "THERE" ? `${name} was there.` : mark === "NO_SHOW" ? `${name} is a no-show for the night.` : `${name} is excused for the night.`),
      stale: "Someone changed that since. The page now shows who's in.",
      noRaidTab: "No raid",
      and: (first: string, last: string) => `${first} and ${last}`,
      view: "View",
      mine: {
        inRaids: (raids: string, saved: string | null) => `You were in ${raids}.${saved ? ` You're saved to ${saved}.` : ""}`,
        savedBoth: "both",
        savedAll: "all of them",
        noRaid: "You weren't in a raid this night.",
        calledOut: "You called out.",
        noShow: "You're marked as a no-show for this night. If that's wrong, tell an officer.",
        excused: (optional: boolean) => `You're excused for this night.${optional ? " It doesn't count for your attendance." : ""}`,
      },
    },
    after: {
      button: "Take attendance",
      title: "Attendance",
      intro: "Officers only · tap the exceptions",
      introUp: "Officers only · a no-show counts if they were in the lineup",
      states: { THERE: "Was there", NO_SHOW: "No-show", EXCUSED: "Excused" },
      markLabel: (name: string) => `Attendance for ${name}`,
      summary: (there: number, noShows: number, excused: number | null) => [
        `${there} there`,
        `${noShows} no-show${noShows === 1 ? "" : "s"}`,
        ...(excused === null ? [] : [`${excused} excused`]),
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
          case "not_signed_up":
            return "They're not signed up for that night any more.";
          case "not_in_lineup":
            return "Only someone in the published lineup can be excused from a raid they signed up for.";
          case "called_out":
            return "They called out of that night, so there's nothing to mark.";
          case "cancelled":
            return "That night is cancelled, so there's nothing to mark.";
          case "no_raids":
            return "That night had no raids, so nobody was expected.";
          case "not_on_team":
            return "They're not a Raider or Trial on that team any more.";
          case "joined_since":
            return "They joined the team after that night started.";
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
  // Roster panels (components/RosterPanels.tsx): the Night page's Group by, and the Roster page's to come.
  rosterPanels: {
    groupBy: "Group by",
    grouping: { role: "Role", class: "Class", rank: "Rank" },
  },
  // The attendance card, on the player page (officers) and My character (their own).
  attendance: {
    heading: "Attendance",
    headingFor: (team: string) => `Attendance on ${team}`,
    window: "Last 4 lockout weeks",
    // The guild's to see (the owner, 2027-01-02), so no "Officers only" on it.
    tag: "Last 4 lockout weeks",
    legend: "✓ was there · CO called out · NS no-show (dashed: Optional night) · Ex excused",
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
    optionalNoShow: "No-show on an Optional night, in the lineup",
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
    freelancerPlace: "Place",
    freelancerLine: "In the guild, on no team. They can sign up for any raid.",
    addTo: (team: string) => `Add to ${team}`,
    signUps: "Sign-ups",
    signUpsTag: "Last 4 lockout weeks",
    signedUp: "Signed up",
    noShows: "No-shows",
    noSignUps: "Nothing signed up for in the last 4 lockout weeks.",
    signUpStates: { THERE: "Was there", NO_SHOW: "No-show", EXCUSED: "Excused, doesn't count", BENCH: "On the bench" } as Record<string, string>,
    signUpShort: { THERE: "✓", NO_SHOW: "NS", EXCUSED: "Ex", BENCH: "B" } as Record<string, string>,
    signUpLegend: "✓ was there · NS no-show · – no-show, not in the lineup, doesn't count · Ex excused, doesn't count · B bench",
    noShowUncounted: "No-show, not in the lineup, so it doesn't count",
    noShowUncountedShort: "–",
    reviewBy: (date: string) => `Up for review on ${date}. Change it to Raider when they pass.`,
    noReview: "No review date.",
    since: (date: string) => `On the team since ${date}.`,
    changed: (name: string, place: string) => `${name} is now a ${place}.`,
    nights: "Coming nights",
    /** A Freelancer's button on a night, for screen readers. */
    signUpNight: (name: string, day: string) => `Sign up ${name} for ${day}`,
    removeNight: (name: string, day: string) => `Remove ${name}'s sign-up for ${day}`,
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
    leaveLine: (team: string) => `Taken off ${team}, they stay in the guild as a Freelancer. Or remove them from the guild. Each asks you to confirm and takes an optional reason.`,
    takeOff: (team: string) => `Take off ${team}`,
    leaveGuild: "Leave the guild",
    leaveGuildLine: "Asks you to confirm, and takes an optional reason.",
    ended: "They're no longer on this team.",
    /** After Take off, on the page they have now, and after its Undo. */
    nowFreelancer: (name: string) => `${name} is now a Freelancer`,
    backOn: (name: string, team: string) => `${name} is back on ${team}`,
    openFreelancer: "Open their player page",
    failed: "That didn't save. Check your connection and try again.",
  },
  // The Roster's quick look (UX's drawer spec, the owner 2027-01-02): a strip at the foot of the page, three levels.
  quickLook: {
    title: "Quick look",
    region: "Quick look",
    pick: "Pick someone",
    where: (at: number, of: number, section: string) => `${at} of ${of} · ${section}`,
    prev: "Previous person",
    next: "Next person",
    openPage: "Open page →",
    myCharacter: "My character →",
    show: "Show ▴",
    more: "More ⤒",
    less: "Less ▾",
    hide: "Hide ▾",
    showLabel: "Show the quick look",
    moreLabel: "Show everything",
    lessLabel: "Show less",
    hideLabel: "Hide the quick look",
    close: "Close the quick look",
    everything: "Show everything ⤒",
    loading: "Loading…",
    failed: "That didn't load. Check your connection and try again.",
    gone: "They aren't on this roster any more.",
    since: (place: string, team: string | null, date: string) => (team ? `${place} on ${team} since ${date}` : `${place} since ${date}`),
    nextNight: "Next",
    hidePlain: "Hide",
    moreNames: (n: number) => `+${n} more`,
    fewerNames: "Show fewer",
    week: (date: string) => `${date} wk`,
    freelancerSignUps: "Sign-ups, last 4 lockout weeks",
    noNext: "No nights coming up",
    nightState: { in: "In", out: "Called out", signedUp: "Signed up", notSignedUp: "Not signed up", bench: "On the bench" } as Record<string, string>,
    attendance: "Attendance",
    attendanceTag: "The guild sees this · last 4 lockout weeks",
    showedUp: (there: number, held: number) => `showed up · ${there} of ${held} raid nights`,
    counts: (noShows: number, excused: number, out: number) => `${noShows} no-show · ${excused} excused · ${out} called out`,
    noAttendance: "No raid nights held yet.",
    freelancerAttendance: "A Freelancer has no raid nights of their own.",
    noSignUps: "Nothing signed up for in the last 4 lockout weeks.",
    saved: "Saved this lockout",
    notSaved: "Not saved to anything this lockout.",
    bosses: (down: number | null, total: number | null) => (down === null || total === null ? "" : `${down}/${total}`),
    withOthers: (n: number) => (n === 0 ? "Nobody else" : n === 1 ? "With 1 other" : `With ${n} others`),
    savedWith: "Saved with",
    note: "Officer note",
    noteTag: "Only officers see this",
    unsaved: "Unsaved changes. Open everything to finish them.",
    nights: "Coming nights",
    characters: "Characters",
    main: "Main",
    alt: "Alt",
    history: "Place history",
    historyTag: "Officers only",
    historyLine: (place: string, team: string) => `${place} on ${team}`,
    historyDates: (from: string, to: string | null) => (to ? `${from} to ${to}` : `${from} to now`),
    openPerson: (name: string) => `Quick look at ${name}`,
  },
  // The Archive: who an officer removed from the guild, and Reinstate on their player page.
  archive: {
    title: "Archive",
    line: "Removed from the guild by an officer. Open someone to reinstate them.",
    archivedOn: (date: string) => `Archived ${date}`,
    eyebrow: (guild: string) => `${guild} · Archived`,
    archivedBy: (by: string | null, date: string) => (by ? `Archived by ${by} on ${date}.` : `Archived on ${date}.`),
    reason: (reason: string) => `Reason: ${reason}`,
    reinstate: "Reinstate",
    reinstateLine: "Choose where they go back. Nothing changes until you press Reinstate.",
    placesLegend: "Their places",
    teamGone: (team: string) => `${team} was removed, so this place can't come back.`,
    keepPlace: (team: string) => `Back on ${team}`,
    noPlaces: "They were a Freelancer, on no team.",
    noneChosen: "With no team ticked, they come back as a Freelancer.",
    characters: (names: string) => `Characters: ${names}`,
    newTrial: "A new Trial's review date is 4 weeks from today.",
    button: (name: string) => `Reinstate ${name}`,
    signUps: "Sign-ups they had are gone: they sign up again for coming nights.",
    refusal: (code: string, detail?: string): string => {
      switch (code) {
        case "stale":
          return "Something changed since. Here it is now.";
        case "not_archived":
          return "They aren't in the Archive any more.";
        case "self":
          return "You can't reinstate yourself.";
        case "not_in_server":
          return "They're not in the Discord server any more, so they'll need to join it and ask to join again.";
        case "no_free_main":
          return `They have no character free to be their main on ${detail ?? "that team"}. Untick it, or give them another character first.`;
        case "name_taken":
          return `${detail ?? "One of their characters"} is now another player's name in this guild, so Reinstate can't bring them back until one of the two characters is renamed.`;
        case "no_character":
          return "They have no character left, so they'll need to ask to join again.";
        case "team_removed":
          return `${detail ?? "That team"} was removed. Untick it and try again.`;
        default:
          return "That didn't work. Refresh and try again.";
      }
    },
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
    states: { in: "In", out: "Called out", up: "Signed up", bench: "On the bench", notUp: "Not signed up" },
    noRaids: "No raids planned",
    offNightOptIn: "Optional",
  },
  // The lineup builder (the design canvas's night sheet and read-only boards).
  lineup: {
    eyebrow: (team: string) => `Lineup · ${team}`,
    title: (day: string, range: string) => `${day} night · ${range}`,
    summary: (inCount: number, out: number) => `${inCount} in · ${out} called out`,
    summaryOff: (up: number) => `${up} signed up`,
    back: "← Back to the night",
    // The one-line title bar (layout B, the owner, 2027-01-01).
    backShort: "← Night",
    backLabel: "Back to the night",
    headIn: (n: number) => `${n} in`,
    headTank: (n: number) => `${n} can tank`,
    headHeal: (n: number) => `${n} can heal`,
    headOut: (n: number) => `${n} called out`,
    statusSite: { off: "Raiders can't see it yet", on: "Raiders see locked raids", now: "Raiders can see it" },
    statusDiscord: { at: (when: string) => `Discord post: ${when}`, soon: "Discord post: a minute after a lock", posted: "Discord post: up" },
    takeOutShort: "Take out",
    loading: "Loading the lineup…",
    gone: "That night isn't there any more.",
    noAccess: "Only officers build lineups.",
    noRaids: "This night has no raids yet, so there's nothing to fill. Add a raid on the Night page.",
    cancelled: "This night is cancelled, so its lineup can't change.",
    // The save chip and buttons.
    state: { unsaved: "Unsaved changes", saved: "Draft saved", published: "Published", newer: "Published · newer draft", saving: "Saving…", nothing: "Nothing saved yet" },
    undo: "Undo",
    undoTitle: (what: string) => `Undo: ${what}`,
    undoNone: "Nothing to undo",
    lastChange: (what: string) => `Last change: ${what}`,
    saveDraft: "Save draft",
    publish: "Publish night",
    publishChanges: "Publish changes",
    publishPhone: "Publish",
    publishHintOn: "Locking a raid in shows it to raiders on the site right away. Drafts stay with officers.",
    siteNow: "Raiders can see it on the site now.",
    // When the Discord post goes up: 24 hours before the night (the owner, 2027-01-01). Keep these easy to change.
    discordWhen: (when: string) => `In Discord it posts below the schedule post 24 hours before the night, ${when}. Drafts never post.`,
    discordSoon: "In Discord it posts below the schedule post a minute after you lock it in. Drafts never post.",
    discordAt: (when: string) => `In Discord it posts below the schedule post ${when}, 24 hours before the night.`,
    discordPosted: "In Discord it's posted below the schedule post.",
    publishHintOff: "Raiders can't see lineups yet: raider sign-in is off for this guild.",
    publishHintSettings: "Settings",
    postingNow: (raid: string) => `Published ${raid}. It's going up in Discord now.`,
    postNowRefusal: {
      not_published: "It isn't published yet, so it can't go to Discord.",
      nothing_final: "None of this night's published raids are locked in yet.",
      no_schedule_post: "Published, but it can't go to Discord: this team has no schedule post. Choose a channel in Settings.",
      nobody_placed: "Published, but there's nobody in it to post.",
      cancelled: "This night is cancelled.",
      over: "This night is over.",
      other: "Published, but it couldn't be sent to Discord. Try again.",
    } as Record<string, string>,
    publishedBy: (who: string | null, when: string) => (who ? `Published by ${who}, ${when}.` : `Published ${when}.`),
    savedBy: (who: string | null, when: string) => (who ? `Saved by ${who}, ${when}.` : `Saved ${when}.`),
    leaveWarning: "You have unsaved changes to this lineup.",
    leaveTitle: "Leave with unsaved changes?",
    leaveBody: "Your changes to this lineup aren't saved yet.",
    leaveSave: "Save draft and leave",
    leaveDiscard: "Leave without saving",
    leaveStay: "Stay",
    // A save refused, or someone else's save.
    refusal: {
      stale: (who: string | null, when: string | null) => `${who ?? "Someone"} saved this lineup after you opened it${when ? ` (${when})` : ""}. Your changes are still here.`,
      raids_changed: "Tonight's raids changed since you opened the sheet. The sheet now has them as they are, with your other changes kept. Check it and save again.",
      not_in: (names: string) => `${names} isn't in tonight any more. Take them out, then save again.`,
      twice: (names: string) => `${names} has two spots on one card. Take one out, then save again.`,
      no_os: (names: string) => `${names} has no OS now. Switch them to MS, then save again.`,
      bad_spot: "One of those spots isn't in a raid on this night any more. Reload to see the night's raids.",
      slot_taken: "Two people are in one spot. Reload and try again.",
      undo_gone: "That lock can't be undone any more: it's been a while, or the raid changed since. Unlock it to edit.",
      undo_clash: (names: string, raids: string) => `Undo would put ${names} in ${raids} and this raid for raiders. Unlock it to edit instead.`,
      cancelled: "That night is cancelled, so its lineup can't change.",
      not_found: "That raid night doesn't exist any more.",
      too_many: "That's more spots than this night's raids hold.",
      other: "That didn't save. Try again in a moment.",
      final: (raids: string) => `${raids} is locked in, so your changes to it were set back. Your other changes are still here. Save again.`,
      none_final: (phone: boolean) => `No raids are locked in yet. ${phone ? "Tap" : "Click"} a raid's lock, or publish it by itself from its ··· menu.`,
      published_clash: (names: string, raids: string) => `${names} is still in ${raids} for raiders. Lock in both?`,
      saved_elsewhere: (names: string, several: boolean, where: string | null) =>
        `${names} ${several ? "are" : "is"} saved to ${where ?? "another copy of that raid"} this lockout, so the game won't let them in. Take them out, then try again.`,
    },
    // Who's already saved (owner, 2027-01-01).
    savedBlocked: (name: string, raid: string) => `${name} is saved to ${raid} this lockout, so they can't join this one. If that's wrong, fix Who was in on that raid's result.`,
    savedFold: (raid: string, n: number) => `Saved to ${raid} · ${n}`,
    savedFoldMany: (n: number) => `Saved to another copy · ${n}`,
    cantJoin: "Can't join",
    savedTo: (raid: string) => `Saved to ${raid}`,
    /** A placed person's red mark, short enough for a plate: "Saved: Hyjal 2". */
    savedShort: (raid: string) => `Saved: ${raid}`,
    /** Tapping someone saved elsewhere, in the Bench's fold. */
    savedWhere: (name: string, raid: string) => `${name} is saved to ${raid} this lockout.`,
    fixWho: "Who was in",
    fixWhoLabel: (raid: string) => `Open Who was in for ${raid}`,
    takeOutSaved: (n: number) => `Take out ${n}`,
    takeOutSavedLabel: (n: number, raid: string) => `Take out the ${n === 1 ? "person" : `${n} people`} saved to another copy of ${raid}`,
    takeOutSavedTitle: "Saved to another copy of this raid, so the game won't let them in and they don't count. Take them out.",
    savedDetail: (saved: number, out: number) => (out > 0 ? `${saved} · ${out} out tonight` : `${saved}`),
    savedDetailLabel: "Saved to it",
    savedElsewhereLabel: "Saved elsewhere",
    savedChip: (saved: number, out: number) => (out > 0 ? `${saved} saved · ${out} out` : `${saved} saved`),
    savedChipTitle: "Characters saved to this raid this lockout, and how many of them aren't in tonight.",
    publishBoth: "Lock in both",
    cancel: "Cancel",
    // One raid's status and Locked in (the owner's words: lock in, unlock), per raid (UX).
    raidStatus: { NONE: "Not published", PUBLISHED: "Published", CHANGED: "Changes not published" },
    raidStatusTitle: { NONE: "Raiders can't see this raid's lineup yet.", PUBLISHED: "Raiders see this raid as it stands.", CHANGED: "Changed since it was published. Raiders still see the last publish." },
    lockedIn: "Locked in",
    lockedInBy: (who: string | null, when: string | null) => `Locked in${who ? ` by ${who}` : ""}${when ? `, ${when}` : ""}. It's published, and it posts to Discord 24 hours before the night.`,
    raidMenu: (raid: string) => `${raid} options`,
    lockAndPost: "Lock in and post now",
    lockAndPostSub: "Locks it in, which publishes it, and posts it to Discord now.",
    postToDiscord: "Post to Discord now",
    postToDiscordSub: "Posts it to Discord now, without waiting for its time.",
    postToDiscordUp: "It's already up in Discord.",
    // The lock publishes (the owner, 2027-01-01; words from UX).
    lockTab: (raid: string) => `Lock in and publish ${raid}`,
    unlockTab: (raid: string) => `Unlock ${raid} to edit`,
    lockTabTitle: (locked: boolean, who: string | null, raid: string) => (locked ? `Locked in${who ? ` by ${who}` : ""}. Press to unlock and edit.` : `Lock in and publish ${raid}`),
    publishLine: (published: number, of: number) => (published === 0 ? "Lock a raid to publish it" : published === of ? `All ${of} published` : `${published} of ${of} published`),
    lockedPublished: (raid: string, raidersSee: boolean, open: number, discord: string | null) =>
      `${raid} is locked in and published.${raidersSee ? " Raiders can see it now." : ""}${open ? ` ${open} ${open === 1 ? "spot" : "spots"} open.` : ""}${discord ? ` ${discord}` : ""}`,
    lockedDiscordAt: (when: string) => `It posts to Discord ${when}.`,
    lockedDiscordSoon: "It posts to Discord in a minute.",
    undoLock: "Undo",
    undoLockLabel: (raid: string) => `Undo locking in ${raid}`,
    undoneLock: (raid: string) => `${raid} is unlocked, and raiders see what they saw before.`,
    lockIn: "Lock in",
    lockInSub: "Publishes it and stops changes to it until someone unlocks it.",
    unlock: "Unlock",
    unlockSub: "Lets officers change it again. Raiders keep what's published.",
    lockedNote: (raid: string) => `${raid} is locked in.`,
    lockedGap: (names: string, raid: string) => `${names} called out. Unlock ${raid} to fill the spot.`,
    lockedGapGone: (names: string, raid: string) => `${names} isn't in tonight. Unlock ${raid} to fill the spot.`,
    postRaidNow: "Post now",
    postRaidNowSub: "Posts what's published to Discord now, without waiting for its time.",
    lockedToast: (raid: string) => `${raid} locked in.`,
    unlockedToast: (raid: string) => `${raid} unlocked.`,
    publishedRaid: (raid: string) => `${raid} published.`,
    publishedNight: (done: string, left: string) => `Published ${done}.${left ? ` Not locked in, so left out: ${left}.` : ""}`,
    nothingNew: "Every locked-in raid is already published as it stands. Nothing new to publish.",
    cardPublished: (n: number, of: number) => `${n}/${of} published`,
    seeTheirs: "Use theirs",
    saveMineOver: "Save mine over it",
    copied: (raids: string, n: number) => `${raids} ${n === 1 ? "continues" : "continue"} from an earlier night, so ${n === 1 ? "its lineup was" : "their lineups were"} copied from there. Save or publish to keep ${n === 1 ? "it" : "them"}.`,
    renumbered: "The others were renumbered.",
    raidsGone: (names: string) => `${names} left this night, so its spots are off this sheet.`,
    raidsCame: (names: string) => `${names} joined this night.`,
    theirsNewer: (who: string | null) => `${who ?? "Someone"} saved a newer version of this lineup.`,
    savedToast: "Draft saved.",
    publishedToast: "Published. Raiders can see it now.",
    publishedToastOff: "Published. Raiders will see it once raider sign-in is on.",
    // Cards.
    orderHeading: "Tonight's raids, in the order you run them",
    changeOrder: "Change order",
    orderLabel: "Change the order of tonight's raids",
    orderNote: "Raiders see the night in this order. Saved with the draft.",
    moveUp: (name: string) => `Move ${name} up`,
    moveDown: (name: string) => `Move ${name} down`,
    done: "Done",
    cardsLabel: "Tonight's raids, in the order they run",
    cardRaids: (n: number) => (n > 1 ? ` · ${n} raids` : ""),
    placed: (n: number, of: number) => `${n}/${of} placed`,
    onBench: (n: number) => `${n} on bench`,
    offSpec: (n: number) => `${n} not on MS`,
    offSpecShort: (n: number) => `${n} on OS`,
    // The Bench.
    bench: "Bench",
    benchLabel: (card: string) => `Bench for ${card}`,
    benchFilters: "Show on the bench",
    classFilters: "Show one class on the bench",
    pickHint: "Pick someone to place them.",
    filter: { ALL: "All", TANK: "Tanks", HEALER: "Healers", DAMAGE: "Damage" },
    howTo: "Drag someone to a spot, or click them and then a spot. Enter puts them in the first open spot.",
    moreMenu: "···",
    restored: "Your unsaved changes from before are back. Save or publish to keep them.",
    restoredChanged: (raids: string) => `${raids} changed since, so it shows what's saved now.`,
    restoreDropped: "Someone saved this lineup since your last unsaved changes, so those weren't put back.",
    moreLabel: "More: change order, colors and buffs",
    cardFull: "Every spot on this card is taken. Take someone out first.",
    goldRing: "Gold ring",
    goldRingNote: "on a badge: playing their OS.",
    benchScroll: "Bench, scrolls on its own",
    benchMs: (role: string, n: number) => `${role} · ${n}`,
    benchOs: (role: string, n: number) => `Can play ${role} (OS) · ${n}`,
    benchEmpty: (card: string) => `Everyone who's in has a spot in ${card}.`,
    benchNobody: "Nobody has signed up yet.",
    calledOut: (n: number) => `Called out · ${n}`,
    calledOutNote: "Called out for the night, so out of everything tonight.",
    calledOutNone: "Nobody has called out.",
    calledOutList: "Called out, tanks first, then healers and damage",
    waiting: (n: number) => `${n} Freelancer${n === 1 ? "" : "s"} waiting to be brought in.`,
    waitingLink: "Open the night",
    // The selection box.
    where: (raid: string, group: number) => (group === 0 ? `${raid}, sub` : `${raid}, group ${group}`),
    whereBench: (card: string) => `On the bench for ${card}`,
    benchWord: "Bench",
    placeDot: "· ",
    elsewhere: (where: string) => `Elsewhere tonight: ${where}.`,
    alsoIn: (where: string) => `also ${where}`,
    attHeading: (held: number) => `Last 4 lockout weeks · ${held} raid night${held === 1 ? "" : "s"}`,
    attNoNights: "No raid nights held in the last 4 lockout weeks yet.",
    attShort: {
      prefix: "Last 4 weeks:",
      dot: " · ",
      noShows: (n: number) => `${n} no-show${n === 1 ? "" : "s"}`,
      calledOut: (n: number) => `${n} called out`,
      satOut: (n: number) => `${n} sat out`,
    },
    attLabel: "Attendance, last 4 lockout weeks",
    satOut: "Sat out",
    noShows: "No-shows",
    calledOutAtt: "Called out",
    attNone: "None",
    attNotYet: "Not yet: no lineup published",
    attLast: (n: number, when: string) => `${n} · last ${when}`,
    attNoShow: (n: number, when: string) => `${n} · last ${when}, no call-out`,
    attToldUs: (n: number) => `${n} (told us ahead)`,
    switchNote: "Click MS or OS on their row to switch the spec they play here.",
    noOs: "No OS set. Players add one on My character.",
    takeOut: (card: string) => `Take out of ${card}`,
    pickSpot: (raid: string) => `Now pick an open spot in ${raid}, or drag them there.`,
    // The card's bar.
    supply: (s: { tanks: number; healers: number; damage: number; canTank: number; canHeal: number }) =>
      `In on MS: ${s.tanks} tank${s.tanks === 1 ? "" : "s"} · ${s.healers} healer${s.healers === 1 ? "" : "s"} · ${s.damage} damage. Can tank: ${s.canTank} · Can heal: ${s.canHeal} (MS or OS).`,
    classColors: "Class colors",
    roleColors: "Role colors",
    colorsTitle: "Switch the name plate colors between role and class",
    showBuffs: "Show buffs",
    hideBuffs: "Hide buffs",
    fillFrom: (card: string) => `Fill from ${card}`,
    toConfirm: "To confirm",
    fillTitle: "Copies the card above's groups into this card's raids, group after group, for everyone still in.",
    // A raid.
    full: "Full",
    of: (n: number, size: number) => `${n}/${size}`,
    roleCount: { TANK: (n: number) => `Tanks ${n}`, HEALER: (n: number) => `Healers ${n}`, DAMAGE: (n: number) => `Damage ${n}` },
    // A raid card's role pill is its colour and number (the owner, 2027-01-01); the words are its tooltip and label.
    roleCountLabel: { TANK: (n: number) => `${n} ${n === 1 ? "tank" : "tanks"}. Click to highlight them.`, HEALER: (n: number) => `${n} ${n === 1 ? "healer" : "healers"}. Click to highlight them.`, DAMAGE: (n: number) => `${n} ${n === 1 ? "damage dealer" : "damage dealers"}. Click to highlight them.` },
    // A raid's tier tokens (the tier token research, 2027-01-01; words from UX).
    tokenSlot: { HEAD: "Helm", SHOULDERS: "Shoulders", CHEST: "Chest", HANDS: "Gloves", LEGS: "Legs", FEET: "Boots" },
    tokenGroup: { HARBINGER: "Harbinger", SENTINEL: "Sentinel", WARDEN: "Warden" },
    tokenPill: (group: string, n: number) => `${group} ${n}`,
    tokenWho: (group: string, classes: string) => `${group}: ${classes}`,
    tokenLabel: (pill: string, who: string) => `${pill}. ${who}. Light everyone who can use it`,
    tokenLine: (slots: string) => `Tier tokens: ${slots}`,
    group: (n: number) => `Group ${n}`,
    open: "Open",
    placeHere: (name: string) => `Place ${name}`,
    openSpot: (raid: string, group: number, slot: number) => `Open spot ${slot}, ${raid}, group ${group}`,
    // Subs (owner, 2027-01-01): a raid's mini bench, who may swap in on bosses. They never count.
    subs: "Subs",
    subsNote: "not in counts, tokens or buffs",
    addSub: "+ Add sub",
    addSubHere: (name: string) => `Add ${name} as a sub`,
    addSubLabel: (raid: string) => `Add a sub to ${raid}`,
    subsTab: "S",
    subsTabLabel: (n: number) => `Subs, ${n}`,
    subsStrip: (raid: string, n: number) => `${raid} · Subs · ${n}`,
    subWord: "Sub",
    addAsSub: (name: string) => `Add as a sub: ${name}`,
    swapIn: "Swap in for someone",
    pickWhoSitsOut: "Pick who sits out",
    putInGroup: "Put in a group",
    whenSpotOpen: "When a spot is open",
    takeOutOfSubs: "Take out of subs",
    moveToSubs: "Move to subs",
    subsFullShort: "Full",
    swapInTitle: (name: string) => `Swap in ${name}`,
    swapInFor: (name: string) => `${name} in for`,
    groupBuffs: (n: number) => `Group buffs: ${n}`,
    noGroupBuffs: "No group buffs",
    raidBuffs: "Raid buffs",
    bossDebuffs: "Boss debuffs",
    utility: "Utility",
    utilityCount: (n: number) => (n ? `${n} in the raid` : "None yet"),
    missing: (n: number) => `${n} missing`,
    allCovered: "All covered",
    // One line per raid under its groups, and All buffs at its right (the fluid layout, the owner, 2027-01-02).
    // The player card at the top of the Bench (the owner, 2027-01-02): officers only, as the page is.
    playerCard: {
      heading: "Player card",
      loading: "Loading their attendance…",
      failed: "Their card didn't load, so their attendance and the officer note aren't shown.",
      retry: "Try again",
      showedUp: (p: number | null) => (p === null ? "No raid nights yet" : `${p}%`),
      showedUpLabel: (p: number | null, held: number) => (p === null ? "No raid nights held in the last 4 lockout weeks" : `Showed up ${p}% of ${held} raid nights, last 4 lockout weeks`),
      counts: (noShows: number, excused: number, calledOut: number) => `${noShows} no-show · ${excused} excused · ${calledOut} called out · last 4 lockouts`,
      satOut: (n: number) => ` · sat out ${n}`,
      optionalNight: " (Optional night, in the lineup)",
      // A Freelancer has no place, so no attendance: what they signed up for instead, over the same 4 lockouts.
      freelancer: (signedUp: number, noShows: number) => `Freelancer · signed up for ${signedUp} night${signedUp === 1 ? "" : "s"} · ${noShows} no-show${noShows === 1 ? "" : "s"} · last 4 lockouts`,
      saved: "Saved",
      notSaved: "Not saved to anything this lockout",
      note: "Officer note",
      noNote: "No note yet.",
      more: "More ▾",
      less: "Less ▴",
      open: "Open player page ›",
    },
    buffsLine: {
      nobody: "Nobody placed yet",
      none: "No buffs missing",
      missing: "Missing",
      list: (names: string, more: number) => (more > 0 ? `${names} and ${more} more` : names),
      open: "All buffs",
      openLabel: (raid: string) => `All buffs, ${raid}`,
    },
    // The buffs strip along the foot of the page, which slides up into the list (the owner, 2027-01-02).
    buffsDock: {
      title: "Buffs",
      region: "Buffs",
      which: "Which raid",
      allRaids: "All raids",
      listComma: ", ",
      missingWord: " missing",
      previous: "Previous buff",
      next: "Next buff",
      show: "Show ▴",
      hide: "Hide ▾",
      off: "Turn off the light",
      hint: "Light up who brings each one",
      pickBuff: "Pick a buff",
      missingCount: (n: number) => (n === 0 ? "No buffs missing" : `${n} missing`),
      missingAt: (at: number, of: number) => `Missing · ${at} of ${of}`,
      // A Blessing the Paladins here give, but not to every class: who goes without (the lit Paladins do bring it).
      shortAt: (classes: string, at: number, of: number) => `Not enough Paladins: ${classes} go without · ${at} of ${of}`,
      // A phone's stepper is narrow: who goes without, and nothing else (QA, 320 to 412 px).
      shortPhone: (classes: string) => `Too few Paladins: ${classes} go without`,
      coveredAt: (at: number, of: number) => `Covered · ${at} of ${of}`,
      at: (at: number, of: number) => `${at} of ${of}`,
      covered: "covered",
      resistances: "Resistances",
      groups: "Group buffs",
      // On the phone the Bench isn't in sight, so each missing buff names who there could bring it.
      bench: (names: string, more: number) => `Bench: ${names}${more > 0 ? ` +${more}` : ""}`,
      benchNobody: "Nobody on the Bench",
      blessingsLabel: "Greater Blessings: one row per class, one column per Paladin",
      lit: (buff: string) => `Lit: ${buff}`,
      // After the buff's own name, for screen readers, so the name starts with what shows (WCAG 2.5.3).
      givers: (n: number) => `: light everyone who can bring it (${n === 0 ? "nobody tonight" : `${n} tonight`})`,
    },
    nobodyPlaced: "Nobody placed",
    more: (n: number) => `+${n} more`,
    present: "Present",
    missingHeading: "Missing",
    bossHeading: "Boss debuffs",
    gives: (names: string) => `From ${names}`,
    // The chip's hover: who can bring it, and what replaces it.
    givenBy: (who: string) => `Brought by: ${who}.`,
    showGivers: (buff: string, n: number) => `${buff}: light everyone who can bring it (${n === 0 ? "nobody tonight" : `${n} tonight`})`,
    canBring: (n: number, buff: string) => (n === 0 ? `· nobody tonight can bring ${buff}` : `· ${n} can bring ${buff}`),
    canBringIt: (n: number) => (n === 0 ? "· nobody tonight can bring it" : `· ${n} can bring it`),
    giverSpec: (cls: string, specs: string) => `${cls} (${specs})`,
    giverPet: (cls: string, pet: string) => `${cls} (${pet} pet)`,
    classPlural: (cls: string) => `${cls}s`,
    blessingShort: (classes: string) => `Missing for ${classes}: needs another Paladin, as each player carries one Blessing per Paladin.`,
    blessingsHeading: "Blessings",
    blessingsLabel: "Greater Blessings: one row per Paladin, one column per class",
    blessingWord: { kings: "Kings", might: "Might", wisdom: "Wisdom" },
    camp: (name: string, profession: string, value: string) => `Missing. A camp's ${name} (${profession}) covers it at ${value}.`,
    sameAs: (names: string) => `Same as ${names}: one covers the other, so bring either.`,
    either: (first: string, rest: string) => `${first} or ${rest}`,
    // A plate.
    plate: (name: string, spec: string, role: string) => `${name}, ${spec} (${role})`,
    plateOs: "playing OS",
    plateClash: (raid: string | null, group: number) => (raid ? (group === 0 ? `Also a sub in ${raid}` : `Also in ${raid}, group ${group}`) : group ? `Also in group ${group}` : "Twice on this card"),
    classes: { DRUID: "Druid", HUNTER: "Hunter", MAGE: "Mage", PALADIN: "Paladin", PRIEST: "Priest", ROGUE: "Rogue", SHAMAN: "Shaman", WARLOCK: "Warlock", WARRIOR: "Warrior" } as Record<string, string>,
    plateState: { OUT: "Called out", GONE: "Not in tonight", FORGOTTEN: "Someone who left" },
    msBadge: (spec: string, role: string, on: boolean) => (on ? `MS · ${spec} (${role}) · playing` : `Play ${spec} (${role}) instead`),
    osBadge: (spec: string, role: string, on: boolean) => (on ? `OS · ${spec} (${role}) · playing` : `Play ${spec} (${role}) instead`),
    roleWord: { TANK: "Tank", HEALER: "Healer", DAMAGE: "Damage" },
    noName: "Someone who left",
    noSpec: "No spec set",
    // A spec's short name, for a plate too narrow for the whole one (the owner: "Resto short for Restoration"). Feral is always Bear or Cat.
    specShort: { "Feral (bear)": "Bear", "Feral (cat)": "Cat", Restoration: "Resto", "Beast Mastery": "BM", Marksmanship: "MM", Survival: "Surv", Protection: "Prot", Retribution: "Ret", Discipline: "Disc", Assassination: "Assa", Elemental: "Ele", Enhancement: "Enh", Affliction: "Affli", Demonology: "Demo", Destruction: "Destro" } as Record<string, string>,
    // What changed (Undo's line and the announcements).
    step: {
      place: (name: string, raid: string, group: number) => (group === 0 ? `${name} is a sub for ${raid}` : `${name} into ${raid}, group ${group}`),
      subIn: (a: string, b: string) => `${a} in for ${b}. ${b} is a sub.`,
      swap: (a: string, b: string) => `${a} in for ${b}. ${b} is on the bench.`,
      /** The one replaced had called out: they go to Called out, not the Bench (UX). */
      inFor: (a: string, b: string) => `${a} in for ${b}.`,
      swapPlaces: (a: string, b: string) => `${a} and ${b} swapped`,
      move: (name: string, raid: string, group: number) => (group === 0 ? `${name} moved to ${raid}'s subs` : `${name} moved to ${raid}, group ${group}`),
      takeOut: (name: string, card: string) => `${name} out of ${card}`,
      takeOutSaved: (n: number, raid: string) => `${n === 1 ? "1 person" : `${n} people`} saved elsewhere out of ${raid}`,
      spec: (name: string, spec: string) => `${name} plays ${spec}`,
      fill: (to: string, from: string) => `${to} filled from ${from}`,
      fillSkipped: (n: number) => `${n === 1 ? "1 person" : `${n} people`} saved to another copy left out`,
      order: "Order changed",
      group: (n: number) => `Group ${n} is full`,
    },
    // The phone.
    groupFull: (n: number) => `Group ${n} is full`,
    goToGroup: (n: number) => `Go to group ${n}`,
    pickGroup: "Full · pick another group",
    openCount: (n: number) => `${n} open`,
    addToGroup: (n: number) => `Add to group ${n}`,
    playsHereAs: "Plays here as",
    tapToAdd: "Tap someone to add them to this group.",
    tapToSwap: (who: string) => `Tap someone to put them in for ${who}, or a group above to move ${who} there.`,
    inFor: (who: string) => `In for ${who}`,
    selectPlate: (name: string) => `Select ${name}`,
    phoneStrip: (raid: string, group: number, n: number) => `${raid} · Group ${group} · ${n}/5`,
    raidTabs: "Tonight's raids",
    raidTab: (raid: string, n: number, size: number) => `${raid}, ${n}/${size}`,
    groupWord: "Group",
    roleTotals: (t: number, h: number, d: number) => `${t} ${t === 1 ? "tank" : "tanks"}, ${h} ${h === 1 ? "healer" : "healers"}, ${d} damage`,
    groupSpots: (g: number) => `Group ${g}'s spots`,
    swapWith: "Swap with someone",
    opensBench: "Opens the Bench",
    moveToGroup: "Move to another group",
    pickAGroup: "Pick a group",
    groupOpen: (g: number, free: number) => `Group ${g} · ${free} open`,
    backToBench: "Back to the Bench",
    swapWho: (name: string) => `Swap ${name}`,
    placedWho: (name: string) => `${name} placed.`,
    details: "Details",
    roles: "Roles",
    clearLight: (what: string) => `Stop highlighting ${what}`,
    cardTabs: "Tonight's cards",
    groupTiles: "Groups",
    // Read-only.
    readOnly: {
      eyebrow: (team: string) => `Lineup · ${team}`,
      title: (raid: string, day: string) => `${raid} · ${day}`,
      published: (who: string | null, when: string) => (who ? `Published by ${who}, ${when}.` : `Published ${when}.`),
      you: "You",
      gone: "That lineup isn't published, or the raid isn't on this night any more.",
      noAccess: "Only people in the guild can see this lineup.",
      back: "← Back to the night",
    },
    // The Night page.
    night: {
      heading: "Lineup",
      open: "Open lineup",
      view: (raid: string) => `View ${raid} lineup`,
      viewLabel: "View:",
      toFill: (n: number) => `${n} spot${n === 1 ? "" : "s"} to fill`,
      unpublished: (raids: string) => `Raiders can't see a lineup for ${raids} on this night yet. Open the lineup and publish to show it.`,
      state: { NEW: "Not started", DRAFT: "Draft, not published", PUBLISHED: "Published", PUBLISHED_DRAFT: "Published · newer draft" },
      /** Beside Open lineup: "Lineup not started". */
      stateLine: (state: string) => `Lineup ${String(state).charAt(0).toLowerCase()}${String(state).slice(1)}`,
      yours: "Your lineup",
      placed: (raid: string, group: number, os: string | null) => `${raid}: group ${group}${os ? ` · plays ${os}` : ""}`,
      sub: (raid: string) => `${raid}: sub`,
      notPlaced: (card: string) => `${card}: not placed`,
      noLineup: (card: string) => `${card}: no lineup yet`,
      none: "No lineup published yet.",
    },
  },
  /** The user guide (/guide): its frame's words; the pages themselves are guide/content.ts. */
  guide: {
    title: "User guide",
    crumb: "Guide",
    heroTitle: "How can we help?",
    heroLead: "Step-by-step help for raiders, officers and guild leaders, in Discord and on the website.",
    search: "Search the guide",
    searchShort: "Search",
    searchKey: "/",
    results: (n: number) => (n === 0 ? "Nothing matches. Try another word." : n === 1 ? "1 page matches." : `${n} pages match.`),
    resultsLabel: "Search results",
    iAm: "I am",
    pickRole: "Which are you?",
    pickRoleLead: "Pick one and the guide shows what's yours first. You can change it any time.",
    everyone: "Show everything",
    roles: { raider: "Raider or Trial", freelancer: "Freelancer", officer: "Officer", leader: "Guild leader" },
    roleShort: { raider: "Raider", freelancer: "Freelancer", officer: "Officer", leader: "Leader" },
    roleBlurbs: {
      raider: "Call out, sign up and keep your character up to date, all from Discord.",
      freelancer: "On no team: sign up for the nights you want, on any team.",
      officer: "Join requests, rosters, raid nights and attendance, on the website.",
      leader: "Set your guild up, its roles, channels and teams.",
    },
    forRole: { raider: "For Raiders and Trials", freelancer: "For Freelancers", officer: "For officers", leader: "For guild leaders" },
    forYou: "Start with these",
    allTopics: "Every topic",
    pages: (n: number) => `${n} page${n === 1 ? "" : "s"}`,
    minutes: (n: number) => `${n} min read`,
    rolesLabel: "For",
    onThisPage: "On this page",
    previous: "Previous",
    next: "Next",
    related: "Related",
    door: { label: "Do it in", discord: "Discord", site: "Website" },
    callout: { tip: "Tip", officer: "For officers", warn: "Good to know" },
    shotSoon: "Screenshot coming soon",
    menu: "Guide menu",
    menuButton: "Menu",
    closeMenu: "Close",
    openApp: "Open Ready Check",
    notFound: "That page isn't in the guide.",
    backToGuide: "Back to the guide",
    sectionsLabel: "Guide sections",
    yours: "yours",
    sections: GUIDE_SECTIONS,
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
