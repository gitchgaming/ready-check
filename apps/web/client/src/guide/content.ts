// The user guide's pages (the design canvas's "User guide" boards: front
// page A, role first). Every word the guide shows is here or in text.ts's
// `guide`, which re-exports this, so the pages' own components write none.
//
// Inline marks in any string: **bold**, `code`, and [words](target), where a
// target is another guide page's slug, a slug#heading, or a site path.
// A shot names an image taken by `npm run guide:shots` (e2e/guide/): the
// website's at desktop and phone sizes, Discord's drawn from the bot's own
// messages. Keep a page's words true to what the app does today.

export type GuideRole = "raider" | "freelancer" | "officer" | "leader";

export type Block =
  | { kind: "p"; text: string }
  | { kind: "h"; text: string; id: string }
  | { kind: "steps"; items: string[] }
  | { kind: "list"; items: string[] }
  | { kind: "tip"; text: string }
  | { kind: "officer"; text: string }
  | { kind: "warn"; text: string }
  | { kind: "shot"; name: string; caption: string }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "doors"; discord: Block[]; site: Block[] };

/** The deployment's switches the guide's words follow (QA: it mentioned several teams and alts where they're off). */
export type GuideSwitches = { multipleTeams: boolean; alts: boolean };

export type Article = {
  slug: string;
  title: string;
  /** One line for the section lists, search and Related. */
  summary: string;
  roles: GuideRole[];
  minutes: number;
  /** A page whose words follow a switch is a function of them. */
  body: Block[] | ((f: GuideSwitches) => Block[]);
  related?: string[];
};

export type Section = { id: string; title: string; blurb: string; articles: Article[] };

const p = (text: string): Block => ({ kind: "p", text });
const h = (text: string): Block => ({ kind: "h", text, id: anchor(text) });
const steps = (...items: string[]): Block => ({ kind: "steps", items });
const list = (...items: string[]): Block => ({ kind: "list", items });
const tip = (text: string): Block => ({ kind: "tip", text });
const officer = (text: string): Block => ({ kind: "officer", text });
const warn = (text: string): Block => ({ kind: "warn", text });
const shot = (name: string, caption: string): Block => ({ kind: "shot", name, caption });
const table = (head: string[], ...rows: string[][]): Block => ({ kind: "table", head, rows });
const doors = (discord: Block[], site: Block[]): Block => ({ kind: "doors", discord, site });

/** A heading's id: "Call out of a night" → "call-out-of-a-night". */
export function anchor(words: string): string {
  return words
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const SITE_RAIDERS = "if your guild lets raiders sign in (an officer turns that on in Settings)";

export const GUIDE_SECTIONS: Section[] = [
  {
    id: "start",
    title: "Start here",
    blurb: "What Ready Check is, and which part of it is yours.",
    articles: [
      {
        slug: "what-is-ready-check",
        title: "What Ready Check is",
        summary: "A raid planner for WoW Forever guilds, in Discord and on the web.",
        roles: ["raider", "freelancer", "officer", "leader"],
        minutes: 2,
        body: (f) => [
          p("Ready Check plans your guild's raid nights and keeps track of who's coming. It lives in two places: a **bot in your Discord server**, and **this website**."),
          p("Raiders mostly use Discord. The bot keeps a schedule post in your raid channel, and everyone says whether they're in with one button. Officers and guild leaders use the website to run the guild: the roster, join requests, the schedule and attendance."),
          shot("discord-schedule-post", "The schedule post the bot keeps up to date in your raid channel."),
          h("What it keeps track of"),
          list(
            `**Your guild**, its Guild Leader and Officer roles, and ${f.multipleTeams ? "one or more **teams**" : "its **team**"} (a team is a raid group, like Main Raid).`,
            `**Who's on ${f.multipleTeams ? "each team" : "your team"}**: Raiders and Trials. Approved members on no team are **Freelancers**.`,
            "**Each player's characters**: name, class, main spec (MS) and off-spec (OS).",
            "**Raid nights**: the weekly ones and any extra ones, which raids run on each, and who's coming.",
            "**Attendance**: who called out, who didn't show, and each lockout's results.",
          ),
          h("How a normal week goes"),
          steps(
            "Officers set up the weekly raid nights once. Ready Check makes the coming weeks' nights by itself.",
            "On a **Mandatory** night everyone on the team is in unless they call out. Raiders who can't make it press **Call out** in Discord.",
            "Officers see who's coming by role, bring in Freelancers if they need more people, and build the lineup.",
            "After the night, officers fill in how many bosses went down and mark anyone who didn't show.",
          ),
          tip("Every time Ready Check shows you in Discord is in your own timezone. You never have to convert server time."),
        ],
        related: ["which-part-is-yours", "discord-or-website", "words-we-use"],
      },
      {
        slug: "which-part-is-yours",
        title: "Which part is yours",
        summary: "What Raiders, Trials, Freelancers, officers and guild leaders each do.",
        roles: ["raider", "freelancer", "officer", "leader"],
        minutes: 2,
        body: [
          p("Everyone in a guild has a rank. Your rank decides what you can do, and which pages of this guide are for you. Pick yours at the top of the guide and it'll remember."),
          table(
            ["Rank", "What you do", "Where"],
            ["**Raider**", "Raids every Mandatory night, calls out when they can't make it.", "Discord"],
            ["**Trial**", "The same as a Raider, while officers get to know them. Has a review date.", "Discord"],
            ["**Freelancer**", "In the guild but on no team. Signs up for the nights they want.", "Discord"],
            ["**Officer**", "Decides join requests, runs rosters and raid nights, takes attendance.", "Website, and `/results` in Discord"],
            ["**Guild Leader**", "Everything an officer does, plus setting the guild up.", "Website"],
          ),
          p("Officer and Guild Leader come only from Discord roles that your guild maps in setup. Give someone the role in Discord and Ready Check sees it straight away. Take it away, and they lose that power just as fast."),
          tip("Leaders and officers can be on a team too. They count as Raiders there."),
        ],
        related: ["ranks-and-badges", "discord-or-website"],
      },
      {
        slug: "discord-or-website",
        title: "Discord or the website",
        summary: "What you can do in each, and how to sign in to the website.",
        roles: ["raider", "freelancer", "officer", "leader"],
        minutes: 2,
        body: [
          p("Many pages in this guide show a **Discord | Website** switch, when a task can be done in both. Pick the one you use and the guide remembers it."),
          h("Discord"),
          p("Everything a raider needs works in Discord, with no sign-in: asking to join, calling out, signing up, and your character. Type `/help` in your server to see how it works there."),
          h("The website"),
          p("Officers and guild leaders sign in with Discord at the front page. The site only asks Discord who you are, never for your messages or servers, and forgets Discord's key as soon as it knows."),
          p(`Raiders and Freelancers can sign in too, ${SITE_RAIDERS}. They see the schedule and their nights, call out, and update their character.`),
          steps("Open the website and press **Sign in with Discord**.", "Discord asks if Ready Check may know who you are. Press **Authorize**.", "You land on Home."),
          tip("`/site` in Discord gives you a link to the website."),
        ],
        related: ["signing-in", "discord-commands"],
      },
    ],
  },
  {
    id: "raiders",
    title: "Raiders and Trials",
    blurb: "Join a guild, say when you can't make it, and keep your character up to date.",
    articles: [
      {
        slug: "join-a-guild",
        title: "Join a guild",
        summary: "Ask to join with /join or the Ask to join post, in two short steps.",
        roles: ["raider", "freelancer"],
        minutes: 3,
        body: [
          p("You ask to join a guild from Discord, in the guild's own server. Press **Ask to join** on the guild's join post, or type `/join`. Only you see what happens next."),
          shot("discord-join-post", "The Ask to join post officers put in a channel everyone can see."),
          h("Step 1: your character"),
          p("Pick your main character's **class**, **main spec** (MS) and, if you like, an **off-spec** (OS). Then pick how often you can raid:"),
          list("**Raider**: on a team, every Mandatory night.", "**Freelancer**: on no team. You sign up for the nights you want."),
          shot("discord-join-step-1", "Step 1 of asking to join, only you can see it."),
          h("Step 2: name and note"),
          p("Press **Next: your name**. Type your character's first and last name, as the game shows them, and a note for the officers if you like, then send it."),
          p("Your request goes to the guild's officers. You'll get a DM from Ready Check when they decide. Until then you can withdraw it from the join post or `/join`."),
          h("What happens next"),
          list(
            "If they approve you, the DM says which team you're on and whether you're a Raider, Trial or Freelancer.",
            "If they decline, the DM says why, and when you can ask again (usually in 7 days).",
            "Some guilds approve Raiders automatically. Then you're in straight away, as a Trial.",
            "Already a Guild Leader or Officer by your Discord role? You're in at once, as a Raider.",
          ),
          tip("Names are one per guild. If yours is taken and it really is yours, ask an officer."),
        ],
        related: ["your-character", "trials", "what-is-a-freelancer"],
      },
      {
        slug: "your-character",
        title: "Your character",
        summary: "Change your specs or rename your character.",
        roles: ["raider", "freelancer"],
        minutes: 2,
        body: [
          p("Officers see your character's class and specs on the roster and when they build lineups, so keep them up to date."),
          doors(
            [
              steps("Type `/character` in your server.", "Press **Change specs** and pick a new **MS** or **OS**. Each saves as you pick it, with an Undo.", "To fix the name, press **Rename** and type the first and last name."),
              shot("discord-character", "Your character card from /character."),
            ],
            [
              p(`Open **My character** from the menu, ${SITE_RAIDERS}.`),
              steps("Press **Change specs** and pick a main spec and off-spec.", "Press **Rename** to change the first or last name, then **Save**."),
              shot("site-me", "My character on the website, with your coming nights."),
            ],
          ),
          p("On the website, **My character** also shows your **attendance card**: the last four lockouts, night by night, and how often you showed up. Your guild can see everyone's attendance, but never officers' notes."),
          p("Names are 2 to 12 letters each, as the game shows them. Accents are fine. Your class can't change while you're on a roster; ask an officer if it's wrong."),
        ],
        related: ["join-a-guild", "ranks-and-badges"],
      },
      {
        slug: "the-schedule-post",
        title: "The schedule post",
        summary: "What each part of your team's schedule post means.",
        roles: ["raider", "freelancer", "officer"],
        minutes: 3,
        body: (f) => [
          p(`${f.multipleTeams ? "Each team has one schedule post in the channel its officers chose." : "Your team has one schedule post, in the channel your officers chose."} The bot keeps it up to date by itself, so it's always right.`),
          shot("discord-schedule-post", "A team's schedule post."),
          h("Next up"),
          p("The next night, with its raids, a bar of how many are ready out of 40, the tanks, healers and damage, and who called out. It stays until that night ends."),
          list("**Call out**: you can't make it.", "**I'm in**: you changed your mind and can come after all."),
          h("Coming up"),
          p("The next few Mandatory nights, with how many are ready for each. Call out of those from **My attendance**."),
          h("Optional nights"),
          p("Extra nights. Press **Sign up** to go. Only a no-show counts for attendance: signing up, being put in the lineup and not coming."),
          h("The buttons at the bottom"),
          list("**My attendance**: your own nights, and call out of later ones.", "**How it works**: the short version of this guide.", "**Open the site**: shown only if raiders can sign in."),
          tip("Everything you press on the post answers only you. Nobody else sees your clicks."),
        ],
        related: ["call-out", "plan-ahead", "optional-nights"],
      },
      {
        slug: "call-out",
        title: "Call out of a raid night",
        summary: "Say you can't make the next night, and take it back.",
        roles: ["raider"],
        minutes: 2,
        body: [
          p("On a **Mandatory** night you're in unless you say otherwise. One call-out covers every raid that night."),
          doors(
            [
              steps("Find your team's schedule post.", "Under Next up, press **Call out**.", "The bot answers only you, with an **Undo** in case you pressed it by mistake."),
              shot("discord-call-out", "The answer after pressing Call out."),
              p("Changed your mind? Press **I'm in** on the post."),
            ],
            [
              steps("Open **Schedule** and then the night, or **Home**'s next night.", "On your own card, switch to **Out**.", "Switch back to **In** if you can make it after all."),
              shot("site-night-mine", "Your own card on a night's page."),
            ],
          ),
          p("You can change it until the night starts. After that, ask an officer."),
          officer("Officers can change anyone's, even after the night starts: on the night's page, use that person's In / Out."),
        ],
        related: ["plan-ahead", "the-schedule-post"],
      },
      {
        slug: "plan-ahead",
        title: "Call out of later nights",
        summary: "See all your coming nights in My attendance, and call out ahead.",
        roles: ["raider", "freelancer"],
        minutes: 2,
        body: [
          p("Going on holiday? You can call out of nights weeks ahead."),
          doors(
            [
              steps("Press **My attendance** on the schedule post, or type `/attendance`.", "You see your next nights, each with your state and one button. Press it to change that night.", "Later nights are in the dropdown below. Pick one to call out of it."),
              shot("discord-my-attendance", "My attendance: your own nights, only you see it."),
              table(["Mark", "Means"], ["✅", "In"], ["❌", "Called out"], ["🟦", "On the bench"], ["⬜", "Not signed up"], ["🚫", "Cancelled"]),
            ],
            [
              steps("Open **My character**. **Your nights** lists each coming night with **Call out** beside it.", "Or open a night from **Schedule** and switch your own card to **Out**."),
              shot("site-schedule", "The Schedule page, week by week."),
            ],
          ),
        ],
        related: ["call-out", "optional-nights"],
      },
      {
        slug: "optional-nights",
        title: "Optional nights",
        summary: "Sign up for extra nights. Only a no-show from the lineup counts.",
        roles: ["raider", "freelancer"],
        minutes: 2,
        body: [
          p("An **Optional** night is an extra one. Nobody is expected and only those who sign up are in. Not signing up never counts against you, and neither does cancelling your sign-up before the night starts. But once you're signed up and put in the lineup, not coming counts as a **no-show**, as on a Mandatory night. Listed only as a sub, it doesn't."),
          doors(
            [steps("On the schedule post, find the night under Optional nights.", "Press **Sign up**.", "To take it back, open **My attendance** and press the night again.")],
            [steps("Open the night from **Schedule**.", "Press **Sign up**. Press **Cancel sign-up** to take it back."), shot("site-night-optional", "An Optional night: who signed up, by role.")],
          ),
          tip("Calling out is only for Mandatory nights, and signing up only for Optional ones."),
        ],
        related: ["plan-ahead", "freelancer-nights"],
      },
      {
        slug: "your-lineup",
        title: "Your lineup",
        summary: "Which raid and group you're in, once officers publish it.",
        roles: ["raider", "freelancer"],
        minutes: 2,
        body: [
          p("On a night with several raids, officers build a **lineup**: who goes in which raid, and in which group. You see it only once they publish it; drafts stay with the officers."),
          doors(
            [
              p("From 24 hours before the night, the bot posts each published raid's lineup below your team's schedule post: the raid, its groups, and a tank or healer mark beside those playing one. If an officer posts a raid early, it goes up straight away."),
              shot("discord-lineup-post", "A raid's lineup post, below the schedule post."),
              p("A raid's subs are on a **Subs** line. If officers change a published lineup, the post is edited in place with a **Changed** line. When more than one night is published, each night's posts stay up, in the order the raids happen, and come down after their night."),
            ],
            [
              p(`Open the night from **Schedule** and press **Open lineup**, ${SITE_RAIDERS}. The **Full lineup** button on a Discord lineup post opens it too.`),
              steps("The green box at the top says which raid and group you're in, or that you're a sub.", "Each group lists its players with their spec, and **Subs** are listed under the groups. **Raid buffs** and **Boss debuffs** show what the raid has covered."),
              shot("site-lineup-view", "A published lineup, as a raider sees it."),
            ],
          ),
          tip("Nothing pings you. If you called out, you're not in any raid that night."),
        ],
        related: ["the-schedule-post", "build-a-lineup"],
      },
      {
        slug: "messages-from-the-bot",
        title: "Messages from the bot",
        summary: "The DMs Ready Check sends you, and why.",
        roles: ["raider", "freelancer"],
        minutes: 1,
        body: [
          p("Ready Check sends you a DM only when something changes for you:"),
          list(
            "Your request to join was approved or declined.",
            "An officer added you to a team, took you off one, or made you a Raider or Trial.",
            "You were removed from the guild, or reinstated.",
            "An Optional night you signed up for moved to another day.",
          ),
          p("If your DMs are closed, the message waits and shows up on your next private answer from the bot instead."),
          tip("Ready Check never pings you in a channel. Names on posts are plain text."),
        ],
        related: ["join-a-guild", "trials"],
      },
      {
        slug: "trials",
        title: "Trials: your review",
        summary: "What being a Trial means, and when you'll hear.",
        roles: ["raider"],
        minutes: 1,
        body: [
          p("A **Trial** raids just like a Raider: you're in every Mandatory night unless you call out. It's a way for officers to get to know you first."),
          p("Each Trial has a review date, four weeks after they start. Officers see it on the roster. Nothing happens by itself when it passes: an officer makes you a Raider when they're ready, and you get a DM when they do."),
        ],
        related: ["ranks-and-badges", "messages-from-the-bot"],
      },
    ],
  },
  {
    id: "freelancers",
    title: "Freelancers",
    blurb: "In the guild, on no team: sign up for the nights you want.",
    articles: [
      {
        slug: "what-is-a-freelancer",
        title: "What a Freelancer is",
        summary: "Approved in the guild, on no team.",
        roles: ["freelancer", "officer"],
        minutes: 1,
        body: (f) => [
          p(`A **Freelancer** is anyone approved in the guild who isn't a Raider or Trial on ${f.multipleTeams ? "any team" : "the team"}. You're never expected, and you never call out. You sign up for the nights you want${f.multipleTeams ? ", on any team" : ""}.`),
          p(`Nobody marks you as a Freelancer: you become one when an officer approves you as one, or takes you off ${f.multipleTeams ? "your last team" : "the team"}. You stop being one when you're added to a team.`),
          tip("Leaving the guild ends your coming sign-ups. Joining a team clears them, as you're in for that team's nights instead."),
        ],
        related: ["freelancer-nights", "join-a-guild"],
      },
      {
        slug: "freelancer-nights",
        title: "Sign up, the bench and being brought in",
        summary: "How Freelancers get into a night.",
        roles: ["freelancer", "officer"],
        minutes: 2,
        body: (f) => [
          doors(
            [steps("Press **I'm in** under Next up on a team's schedule post, or **Sign up** for an Optional night.", "For later nights, open **My attendance** and pick from the dropdown of nights you can sign up for.")],
            [steps(f.multipleTeams ? "Open **Schedule** and pick the team." : "Open **Schedule**.", "Open the night and press **Sign up**.")],
          ),
          h("The bench"),
          p("On a **Mandatory** night, a Freelancer who signs up waits **on the bench** until an officer brings them in. Once brought in, you count and sit in your role like anyone else. On an **Optional** night there's no bench: signing up is enough."),
          shot("site-night-bench", "The bench on a Mandatory night, with Bring in."),
          officer("On the night's page, press **Bring in** beside a Freelancer on the bench, or **Bench** to send them back. Nothing is sent to them; they see it on the site and in My attendance."),
        ],
        related: ["optional-nights", "what-is-a-freelancer"],
      },
    ],
  },
  {
    id: "officers",
    title: "Officers",
    blurb: "Join requests, rosters, raid nights and attendance, on the website.",
    articles: [
      {
        slug: "signing-in",
        title: "Signing in",
        summary: "Who can sign in to the website, and what to do if you can't.",
        roles: ["officer", "leader"],
        minutes: 1,
        body: [
          p("Sign in with Discord from the front page. You get in if you hold your guild's Officer or Guild Leader role in its Discord server."),
          list(
            "The site reads your roles from Discord each time, so a new role works straight away.",
            "If you lose the role, leave the server or are banned, you're signed out.",
            "A session lasts 30 days from the last time you used it.",
          ),
          p("Can't get in? The page tells you why. The usual fix is asking your guild leader to map the Officer role, or to give it to you in Discord."),
        ],
        related: ["discord-or-website", "roles", "problems-and-fixes"],
      },
      {
        slug: "home",
        title: "Home",
        summary: "Your next night, and what needs you.",
        roles: ["officer", "leader", "raider"],
        minutes: 1,
        body: [
          p("Home greets you with your team's **next night**: how many are in, called out or signed up, and a button to open it."),
          p("Below, **Needs you** lists what's waiting for an officer: join requests, Trials due for review, and setup problems such as a channel the bot can't post in. Each has a button to fix it."),
          shot("site-home", "Home for an officer."),
        ],
        related: ["join-requests", "roster"],
      },
      {
        slug: "join-requests",
        title: "Join requests",
        summary: "Approve or decline people who asked to join.",
        roles: ["officer", "leader"],
        minutes: 3,
        body: (f) => [
          p("Each request is posted in your officer channel in Discord, and listed on the **Requests** page, oldest first. The menu shows how many are waiting."),
          shot("site-requests", "The Requests page, with one request open."),
          h("Approve"),
          steps(
            "Open the request. You see their character, how they want to raid and their note.",
            "Pick a **Place**: Raider, Trial or Freelancer.",
            ...(f.multipleTeams ? ["For a Raider or Trial, pick the **Team** if your guild has several."] : []),
            "Press **Approve**. They get a DM, and the Discord post shows who approved them.",
          ),
          p("A new Trial's review date is four weeks away. A Freelancer goes on no team."),
          h("Decline"),
          steps("Press **Decline**.", "Type a reason if you like. They'll see it.", "Pick when they can ask again: **In 7 days** or **Straight away**.", "Press **Decline**."),
          doors(
            [p(`The request's post in your officer channel has **Approve** and **Decline** too. Approve asks for the place${f.multipleTeams ? " and team" : ""} in a private message, then saves.`), shot("discord-request-post", "A join request in the officer channel.")],
            [p("Each request has its own link: the **Requests** button on its Discord post opens it on the website.")],
          ),
          tip("You can't decide your own request. Another officer, or a guild leader, has to."),
        ],
        related: ["roster", "settings"],
      },
      {
        slug: "roster",
        title: "The roster",
        summary: "Everyone on a team, by role, class or rank, with filters.",
        roles: ["officer", "leader"],
        minutes: 2,
        body: (f) => [
          p(`**Roster** shows ${f.multipleTeams ? "one team at a time" : "your team"}: its Raiders and Trials, then the guild's Freelancers, each with their class, specs and rank. It's laid out like a raid night's page.`),
          shot("site-roster", "The Roster page."),
          list(
            "**Group by** shows them by Role (Tanks, Healers and Damage side by side), by Class, or by Rank (Guild Leader, Officers, Raiders, Trials and Freelancers). It remembers your choice on this device.",
            "The tiles at the top filter by rank or role, with how many are in each. Press the one that's on again to show everyone.",
            "The class pills and the search box narrow it further.",
            "A Trial shows their review date. One that's due is edged in amber. By Rank, Trials are listed soonest review first.",
            `On a phone, press **Filter** for ${f.multipleTeams ? "the team, " : ""}Group by, the tiles and classes in one sheet. A line above the list says what's on, with **Clear**.`,
          ),
          p("Press anyone to open their **Quick look** at the foot of the page: who they are, their attendance, what they're saved to this lockout and your officer note. **More** shows everything, **Open page** their [player page](player-page), and ‹ › or the arrow keys step to the next person. Everyone who sees the Roster can look at anyone's attendance; notes, review dates and place history are only for officers."),
        ],
        related: ["add-and-take-off", "player-page"],
      },
      {
        slug: "add-and-take-off",
        title: "Add to a team, take off, and Undo",
        summary: "Put approved members on a team, or take them off.",
        roles: ["officer", "leader"],
        minutes: 2,
        body: (f) => [
          h("Add a player"),
          steps(
            "On the Roster, press **Add player**.",
            "Search for them by character name. Everyone approved who isn't on this team is listed.",
            "Pick **Raider** or **Trial**, and their main (their oldest free character is picked for you).",
            "Press **Add**. They get a DM.",
          ),
          shot("site-roster-add", "Adding a player to a team."),
          h("Take off"),
          steps("Open their player page.", "Press **Take off**, add a reason if you like (they'll see it), and confirm."),
          p(f.multipleTeams ? "Taken off their last team, they become a Freelancer." : "Taken off the team, they become a Freelancer."),
          h("Undo"),
          p("Taking someone off shows an **Undo**, which works for 24 hours. If they'd already heard about the change, they're told it was undone. Adding has no Undo: take them off again instead."),
          ...(f.multipleTeams ? [tip("A character can be the main on only one team of a guild. To put someone on a second team, use another character as the main there.")] : []),
        ],
        related: ["change-type-and-remove", "roster"],
      },
      {
        slug: "change-type-and-remove",
        title: "Raider or Trial, and removing someone",
        summary: "Change someone's place, or remove them from the guild.",
        roles: ["officer", "leader"],
        minutes: 2,
        body: (f) => [
          h("Make someone a Raider or a Trial"),
          p("On their player page, under **Place on** the team, pick **Raider** or **Trial**. They keep their characters and their place. A new Trial gets a review date four weeks away, and they get a DM."),
          h("Remove from the guild"),
          steps(
            "On their player page, press **Remove from guild**.",
            `Ready Check lists what it ends: ${f.multipleTeams ? "their places on teams" : "their place on the team"} and any sign-ups for coming nights.`,
            "Add a reason if you like, and confirm.",
          ),
          p("An approved member goes to the [Archive](archive), where an officer can reinstate them. Their character names stay theirs in the guild."),
          warn("You can't remove yourself, the server owner, anyone holding a mapped role, or anyone of your own rank or higher. Take a role away in Discord first."),
        ],
        related: ["archive", "player-page"],
      },
      {
        slug: "player-page",
        title: "A player's page",
        summary: "Their characters, places, attendance and an officer note.",
        roles: ["officer", "leader"],
        minutes: 2,
        body: (f) => [
          p(`A player's page shows their characters and specs, ${f.multipleTeams ? "the teams they're on" : "their place on the team"}, their coming nights and their **attendance card**. Only officers can open it. Raiders see their own card on My character, and everyone's marks on each night that has started.`),
          shot("site-player", "A player's page."),
          h("The attendance card"),
          p("The last four lockouts, and the time since they joined the team: every Mandatory night that ran, as **there**, **called out**, **excused** or **no-show**, and each Optional night where they signed up, were put in the lineup and didn't come (a dashed **NS**). **Showed up** is the nights they were there out of those nights, so coming to an Optional night never makes up for missing a Mandatory one."),
          h("The officer note"),
          p("A note about the player that only your guild's officers see. It never reaches Discord."),
        ],
        related: ["take-attendance", "add-and-take-off"],
      },
      {
        slug: "archive",
        title: "The Archive and reinstating",
        summary: "Bring back someone who was removed from the guild.",
        roles: ["officer", "leader"],
        minutes: 2,
        body: (f) => [
          p("When an officer removes an approved member, they go to the **Archive**, on the Roster (the **Archive** button at the top, or at the foot on a phone). Their names stay claimed, so nobody else can take them."),
          steps(
            "On the Roster, open the **Archive** and pick them.",
            "Their old places are listed, ticked. Untick any they shouldn't go back to, and pick Raider or Trial for each.",
            "Press **Reinstate**. Nothing changes until you do. With nothing ticked, they come back as a Freelancer.",
          ),
          shot("site-archive", "Reinstating someone from the Archive."),
          p(`They start a new place on ${f.multipleTeams ? "each team" : "the team"}, and they get a DM: \"You're back in\" your guild. Their attendance while away counts neither way.`),
          tip("An archived person can also ask to join again. While they wait, they're out of the Archive."),
        ],
        related: ["change-type-and-remove"],
      },
      {
        slug: "schedule",
        title: "The schedule",
        summary: "Coming weeks, the weekly plan, and past lockouts.",
        roles: ["officer", "leader", "raider"],
        minutes: 3,
        body: (f) => [
          p(`**Schedule** shows ${f.multipleTeams ? "one team's nights" : "your team's nights"}, lockout by lockout. A lockout runs from the weekly reset to the next.`),
          list(
            "**Coming weeks**: this lockout and the next ones, as a **List** or a **Calendar**. This lockout's raids are listed first, with how many bosses are down.",
            "**Weekly**: the usual nights and raids Ready Check makes each week.",
            "**Past**: earlier lockouts and their results.",
          ),
          shot("site-schedule", "Coming weeks, as a list."),
          shot("site-schedule-calendar", "The same weeks as a calendar."),
          h("Mandatory and Optional"),
          p("A **Mandatory** night counts for attendance: everyone on the team is in unless they call out. On an **Optional** night only those who sign up are in, and only a no-show counts: someone signed up and put in the lineup (not only as a sub) who didn't come. That goes for Freelancers too, and for a Freelancer brought in on a Mandatory night."),
          h("Raid sizes"),
          table(["Raid", "Players", "Colour"], ["Onyxia's Lair", "40", "Gold"], ["Hyjal Summit", "20", "Cyan"], ["Barrow Deeps", "10", "Slate"]),
          p("Two of the same raid in one lockout are numbered, like \"Barrow Deeps 2 (10)\", unless they have a title."),
        ],
        related: ["plan-raids", "raid-nights"],
      },
      {
        slug: "plan-raids",
        title: "Add, change and move raids",
        summary: "Add a raid, edit or cancel a night, and move raids.",
        roles: ["officer", "leader"],
        minutes: 3,
        body: [
          h("Add a raid"),
          steps(
            "On Schedule, press **Add raid** (or **+ Add raid on this day** in the calendar).",
            "Pick **Mandatory** or **Optional**, then **Continue**.",
            "Pick the raid, the date, the start time and the length, and a title if you like.",
            "Press **Add raid**. It joins that night if there is one, or makes a new one.",
          ),
          shot("site-add-raid", "Adding a raid."),
          h("Change a night"),
          p("Open the night's ··· menu, or the night itself:"),
          list(
            "**Edit night**: its day, time, length, or whether it's Mandatory or Optional. A Mandatory night stays in its lockout.",
            "**Cancel night**: nobody is expected. **Restore night** brings it back.",
            "**Remove night**: for an extra night that shouldn't be there at all.",
          ),
          p("Moving an Optional night tells everyone who signed up."),
          h("Move a raid"),
          p("Each raid's ··· menu moves it to another night of its lockout that hasn't started, closes it for the lockout, or reopens it. A raid that didn't finish moves to the next Mandatory night by itself when you fill in its result."),
          h("The weekly plan"),
          p("On **Weekly**, a raid can move to another usual night from the next lockout on. The raids already made follow, unless an officer put one somewhere else."),
        ],
        related: ["schedule", "raid-results", "raid-nights"],
      },
      {
        slug: "build-a-lineup",
        title: "Build a lineup",
        summary: "Place people in each raid and group, lock raids in and publish.",
        roles: ["officer", "leader"],
        minutes: 4,
        body: [
          p("On the night's page, press **Open lineup**. The sheet has a card for each raid kind of the night (two Hyjal Summits share one card), and a **bench** of everyone who's in and not yet placed."),
          shot("site-lineup", "The lineup sheet, with one raid locked in and published."),
          h("Place people on a computer"),
          list(
            "Drag someone from the bench to a spot, or click them and then a spot. **Enter** puts them in the first open spot.",
            "The filters narrow the bench to Tanks, Healers or Damage, or one class.",
            "Clicking someone opens their **player card** above the bench: how often they showed up over the last 4 lockouts, a square for each raid night, what they're saved to this lockout and the first lines of your officer note. **Less** folds it, and **Open player page** shows the rest.",
            "A **gold ring** on a badge means they're playing their off-spec. Click MS or OS on their row to switch the spec they play.",
            "**Undo** (or Ctrl+Z) takes back the last change. The line under each raid names the buffs it's missing, and **All buffs** lists every buff, debuff and Blessing; press one to light everyone who can bring it.",
            "**Change order** sets the order you run the raids in. Raiders see the night in that order.",
          ),
          h("Place people on a phone"),
          p("A phone has no dragging, so you tap instead. Pick a raid at the top, then:"),
          steps(
            "Tap an open spot. The **Bench** opens.",
            "Tap someone to place them. Keep tapping to fill the group, then tap **Done**.",
          ),
          p("Tap someone who's placed to see their **player card** at the top, switch the spec they play, **Swap with someone**, **Move to another group**, or take them out. **Details** shows the raid's roles and tier tokens, and **All buffs** under the group its buffs."),
          shot("site-lineup-phone", "On a phone, tapping an open spot opens the Bench."),
          h("Tier tokens and highlights"),
          p("The top of each raid shows its **tier tokens**. Click one to light up everyone who can use it. Click a Tanks, Healers or Damage count to light up those people. Everyone else dims, and clicking it again stops the highlight."),
          h("Subs"),
          p("Under each raid's groups is **Subs**: people left over who may swap in on bosses, say an 11th player for a 10 who rotate by loot. Subs don't count toward the raid's fill, roles, tier tokens or buffs."),
          list(
            "On a computer, drag or click someone from the bench onto **+ Add sub**. Drag a sub onto an open spot to place them, or onto someone placed to swap the two.",
            "On a phone, the **S** tab after the group numbers holds the subs. **+ Add sub** opens the Bench. Tap a sub to **Swap in for someone**, **Put in a group** or **Take out of subs**, and tap someone placed to **Move to subs**.",
            "Someone is in one place per card: placed or a sub, never both, and never a sub for two raids of one card. A raid takes up to 10 subs, and a raid with one boss, like Onyxia's Lair, takes none.",
          ),
          h("Already saved to a raid"),
          p("Once a raid kills a boss, everyone who was in it is **saved** to it until the weekly reset, as in the game. A raid with saves shows a chip like **21 saved · 2 out**."),
          list(
            "Someone saved to another copy of the same raid is folded at the bottom of the bench, under **Saved to** that raid, marked **Can't join**. The sheet won't place them in another copy: tap or click them to see where they're saved, with a link to that raid's **Who was in**.",
            "Someone placed before their save came in stays where they are, outlined in red and marked **Saved: Hyjal 1** (the raid they're saved to). They don't count toward the raid. The raid's red **Take out** chip takes them all out at once. On a phone, it's in **Details**. You can't lock in that raid until they're out.",
          ),
          shot("site-lineup-saved", "Two people saved to Hyjal 1, still placed in Hyjal 2."),
          p("Who's saved comes from [Who was in](raid-results#who-was-in) on each night's page once it has started."),
          h("Each raid's status"),
          table(["Status", "Means"], ["**Not published**", "Raiders can't see this raid's lineup yet."], ["**Published**", "Raiders see it as it stands."], ["**Changes not published**", "Unlocked and changed since it was published. Raiders still see the last publish until it's locked in again."]),
          h("Lock in and publish"),
          p("**Save draft** keeps your work for the other officers. Drafts never reach raiders or Discord."),
          p("Click a raid's **lock**, at the right of its heading, to lock it in and publish it. The lock turns gold, raiders see the raid on the site straight away where they can sign in, and it posts in Discord below the schedule post 24 hours before the night. Nobody can change it until someone clicks the lock again to unlock it."),
          p("Locked one by mistake? The message that says it's published has **Undo** for a few minutes: raiders see what they saw before, and the raid is unlocked. A raid locked inside the 24 hours waits a minute before it posts, so an Undo never reaches Discord."),
          p("Unlocking lets officers change the raid again. Raiders keep what was published until it's locked in again, which publishes the changes."),
          p("The raid's ··· menu has **Lock in and post now**, which posts it to Discord straight away, or **Post to Discord now** once it's locked in. The top of the page says how many raids are published."),
          p("Every published night's posts stay up together, in the order the raids happen: a night or raid that comes sooner than ones already posted goes above them, and the bot posts those again below it, quietly."),
          h("When someone calls out"),
          p("Someone who calls out leaves every raid that night, and a locked-in raid shows the gap. Unlock it to fill the spot, then lock it in again: the Discord post is edited with a **Changed** line."),
          tip("If the team has no schedule post, lineups can't go to Discord. Choose its channel in Settings."),
        ],
        related: ["your-lineup", "freelancer-nights", "channels-and-posts"],
      },
      {
        slug: "take-attendance",
        title: "Take attendance",
        summary: "Mark who didn't show, once a night has started.",
        roles: ["officer", "leader"],
        minutes: 2,
        body: [
          p("Once a night has started, open it: each raid is a panel listing who was in it, with **Who was there** and the counts above. Everyone starts as **Was there**. Press a person's button only for the exceptions:"),
          list(
            "**No-show**: they were in but didn't come. On an Optional night, or for a Freelancer, it counts only if they were in the published lineup; subs never count.",
            "**Excused**: they told an officer late. On a Mandatory night it counts like a call-out; on an Optional night it doesn't count.",
          ),
          shot("site-take-attendance", "A started night: a person's button and its menu."),
          p("A mark covers the whole night, in every raid they're in, and they stay where they are. A normal night needs no presses. Each press saves at once. Everyone in the guild who can sign in sees the marks, and their own attendance on My character; only officers set them."),
          p("Someone who called out is in **Called out**, at the end: their button can still mark them **Was there** or **No-show**, or put them in a raid."),
        ],
        related: ["player-page", "raid-results"],
      },
      {
        slug: "raid-results",
        title: "Raid results",
        summary: "Fill in how many bosses went down.",
        roles: ["officer", "leader"],
        minutes: 2,
        body: (f) => [
          p("After a raid, fill in how many bosses are down in the lockout so far. Ready Check uses it to show what's cleared, and to carry an unfinished raid on."),
          doors(
            [steps("Type `/results`.", "Each raid of this lockout that has started has a dropdown. Pick the bosses down; it saves as you pick."), shot("discord-results", "/results, officers only.")],
            [steps("Open the night once it has started. Each raid's panel has the bosses down at the top.", "Pick the bosses down for each raid. Each pick saves at once."), shot("site-results", "A started night's raid panels.")],
          ),
          list(
            "**Cleared**: every boss down. The raid is done for the lockout.",
            "**Bosses left**: it moves to the next Mandatory night, marked \"Cont'd\".",
            "**Left blank**: it stays where it is.",
          ),
          h("Who was in"),
          p("Each raid's panel starts as that night's lineup, less anyone who called out. Its subs are under it, under **Subs · didn't play**. The panel says how many were in and whether they're **saved**, which happens once a boss died in it that night."),
          steps(
            "A person's button also has **Move to** another raid that night, and **Take out of this raid**. Someone taken out of their only raid goes to **Not in a raid**, and was still there that night.",
            "**Filled** puts a sub, or someone not in a raid, into one.",
            "**+ Add someone** lists everyone else, each with where they are. Someone in another copy of the raid that night, or saved to one on another night, can't be added.",
            "A raid with no lineup says so, with **Add everyone who was in** (or **who signed up**), which adds everyone not in a raid yet.",
          ),
          shot("site-who-was-in", "+ Add someone, with where each person is."),
          p(`Everyone in a raid that night who isn't a no-show or excused is **saved** to it until the reset, by the character they played${f.multipleTeams ? ", on every team of the guild" : ""}. The lineup sheet then keeps them out of other copies of that raid. Each change saves at once, one person at a time, so two officers never overwrite each other.`),
          p("Results can still be corrected later, from **Past**."),
        ],
        related: ["plan-raids", "take-attendance", "build-a-lineup"],
      },
    ],
  },
  {
    id: "leaders",
    title: "Guild leaders",
    blurb: "Set your guild up, and change it later in Settings.",
    articles: [
      {
        slug: "set-up-your-guild",
        title: "Set up your guild",
        summary: "The setup wizard, step by step.",
        roles: ["leader"],
        minutes: 4,
        body: (f) => [
          p("The server owner creates the guild. Then the wizard walks through the rest; you can stop any time and carry on where you left off. A banner reminds you until setup is done."),
          table(
            ["Step", "What you do"],
            ["Guild", "The guild's name and timezone. Raid times are set in this timezone."],
            ["Roles", "Which Discord roles are Guild Leader and Officer. See [Leader and Officer roles](roles)."],
            ["Team", f.multipleTeams ? "Name your first team, like Main Raid." : "Name your team, like Main Raid."],
            ["Join requests", "The officer channel where requests are posted, and whether Raiders are approved automatically."],
            ["Discord posts", `Optional: where the Ask to join post and ${f.multipleTeams ? "each team's" : "your team's"} schedule post go.`],
            ["Raid nights", "Optional: your weekly nights, like Wednesdays at 8:00 PM."],
            ["Raids", "Optional: which raids run on each night."],
            ["Done", "A summary, with Edit beside each step."],
          ),
          shot("site-wizard-roles", "The wizard's Roles step."),
          tip("Only the server owner can create a guild and map its first Guild Leader role. After that, guild leaders do the rest."),
        ],
        related: ["roles", "channels-and-posts", "raid-nights"],
      },
      {
        slug: "roles",
        title: "Leader and Officer roles",
        summary: "Map the Discord roles that make someone a leader or officer.",
        roles: ["leader"],
        minutes: 2,
        body: [
          p("Ready Check never stores who is an officer. It reads it from the Discord roles you map, every time. You can map several roles at each level."),
          list(
            "**Guild Leader**: everything, including setup and Settings. The server owner maps the first one.",
            "**Officer**: join requests, rosters, raid nights and attendance. Guild leaders map these.",
          ),
          p("Unmapping a role signs out anyone it let in. The wizard tells you who first, and warns you if it would lock you out."),
          tip("Role order in Discord doesn't matter for mapping. It only matters for a role the bot hands out, which must sit below the bot's own role."),
        ],
        related: ["set-up-your-guild", "which-part-is-yours"],
      },
      {
        slug: "channels-and-posts",
        title: "Channels and posts",
        summary: "Where the bot posts join requests, the join post and schedule posts.",
        roles: ["leader", "officer"],
        minutes: 2,
        body: [
          p("You choose the channels on the website; the bot posts and keeps the posts up to date by itself."),
          table(
            ["Post", "Where it should go"],
            ["**Join request posts**", "An officers-only channel. One post per request, with Approve and Decline."],
            ["**Ask to join post**", "A channel everyone in the server can see. You can add your own message."],
            ["**Schedule post**", "One per team, in the channel its raiders read."],
          ),
          p("The channel pickers group channels by who can see them, and say when the bot can't post in one. The bot needs **View channel**, **Send messages** and **Read message history** there, and in a schedule post's channel **Embed links** too, for the lineup posts. Settings warns when it's missing."),
          h("Repost"),
          p("In **Settings**, each post shows when it was last posted. **Repost** takes it down and posts it again within a minute, at the bottom of the channel. If someone deletes a post by hand, the bot posts it again."),
          shot("site-settings", "Settings: the Discord posts card."),
        ],
        related: ["settings", "the-schedule-post"],
      },
      {
        slug: "raid-nights",
        title: "Weekly raid nights",
        summary: "Set the nights Ready Check makes each week.",
        roles: ["leader", "officer"],
        minutes: 2,
        body: (f) => [
          p(`${f.multipleTeams ? "Each team has its own weekly nights. " : ""}On Schedule's **Weekly** tab (or the wizard's Raid nights step), press **+ Add a raid night**, pick the day, start time and length, then add its raids.`),
          p("Ready Check makes the coming weeks' nights from this plan, once each. Changing one dated night never changes the plan, and changing the plan never undoes what you changed by hand."),
          shot("site-schedule-weekly", "The weekly plan."),
          h("Clock changes and timezones"),
          p("A night keeps its local time across daylight saving. Changing the guild's timezone moves every coming night to keep its local date and time, or says why it can't."),
          ...(f.multipleTeams
            ? [h("More than one team"), p("Where your guild has several teams, the wizard's Team step and Settings let you add and rename them. Each team has its own roster, nights and schedule post.")]
            : []),
        ],
        related: ["plan-raids", "set-up-your-guild"],
      },
      {
        slug: "settings",
        title: "Settings",
        summary: "Everything from setup, and who can sign in.",
        roles: ["leader", "officer"],
        minutes: 2,
        body: (f) => [
          p("**Settings** lists every setup step with **Edit**, then the Discord posts. Officers can see it; guild leaders change most of it."),
          h("Raiders on the website"),
          p("**Let raiders sign in** lets your guild's Raiders, Trials and Freelancers use the website: the schedule, their nights and their character. Off, only leaders and officers can sign in, and raiders use Discord. Turning it off signs raiders out."),
          h("Auto-approve"),
          p(
            f.multipleTeams
              ? "In the **Join requests** step (Edit beside it in Settings), you can approve Raider requests automatically when the guild has one team. They join it as a Trial. Freelancer requests, and guilds with several teams, always wait for an officer."
              : "In the **Join requests** step (Edit beside it in Settings), you can approve Raider requests automatically. They join your team as a Trial. Freelancer requests always wait for an officer.",
          ),
        ],
        related: ["channels-and-posts", "join-requests"],
      },
    ],
  },
  {
    id: "reference",
    title: "Reference",
    blurb: "Commands, ranks, words, privacy and fixes.",
    articles: [
      {
        slug: "discord-commands",
        title: "Discord commands",
        summary: "Every slash command, and who it's for.",
        roles: ["raider", "freelancer", "officer", "leader"],
        minutes: 1,
        body: [
          table(
            ["Command", "What it does", "For"],
            ["`/join`", "Ask to join the server's guild, or withdraw your request.", "Everyone"],
            ["`/attendance`", "Your coming nights: call out or sign up.", "Members"],
            ["`/character`", "Your character: specs and name.", "Members"],
            ["`/site`", "A link to the website.", "Everyone"],
            ["`/help`", "How Ready Check works.", "Everyone"],
            ["`/results`", "Fill in this lockout's raid results.", "Officers"],
          ),
          p("Everything a command shows answers only you."),
          shot("discord-help", "/help in Discord."),
        ],
        related: ["discord-or-website"],
      },
      {
        slug: "ranks-and-badges",
        title: "Ranks and badges",
        summary: "The badge beside every name, and what it means.",
        roles: ["raider", "freelancer", "officer", "leader"],
        minutes: 1,
        body: [
          p("Every name on the website has a small badge for its rank."),
          table(
            ["Badge", "Rank"],
            ["Gold crown", "**Guild Leader**, from a mapped Discord role"],
            ["Slate pip", "**Officer**, from a mapped Discord role"],
            ["Fuchsia chevrons", "**Raider** on a team"],
            ["Teal sprout", "**Trial** on a team"],
            ["Sky arrow", "**Freelancer**, on no team"],
          ),
          p("A dashed outline on a night means someone came from the bench."),
        ],
        related: ["which-part-is-yours", "words-we-use"],
      },
      {
        slug: "words-we-use",
        title: "Words we use",
        summary: "A glossary.",
        roles: ["raider", "freelancer", "officer", "leader"],
        minutes: 2,
        body: (f) => [
          table(
            ["Word", "Means"],
            ["**Guild**", "Your WoW guild in Ready Check. A server usually has one."],
            ["**Team**", "A raid group with its own roster and nights, like Main Raid."],
            ["**Lockout**", "One raid week, from the weekly reset (Tuesday) to the next."],
            ["**Mandatory night**", "Counts for attendance. Everyone on the team is in unless they call out."],
            ["**Optional night**", "Only those who sign up are in. Only a no-show from the lineup counts."],
            ["**Call out**", "Say you can't make a Mandatory night."],
            ["**Bench**", "Where a Freelancer who signed up for a Mandatory night waits to be brought in."],
            ["**MS / OS**", "Main spec and off-spec."],
            ["**Main**", f.alts ? "The character someone raids on a team. Others are alts." : "The character someone raids on a team."],
            ["**No-show / Excused**", "Marks an officer gives after a night starts."],
            ["**Archive**", "Where removed members wait, so they can be reinstated."],
            ["**Lineup**", "Who goes in which raid and group on a night. Raiders see it once it's published."],
            ["**Locked in**", "A raid's lineup that's ready, shown by a gold lock: nobody changes it until it's unlocked."],
            ["**Ready**", "How many are in for a night, out of what it needs (40 on a Mandatory night)."],
            ["**Saved**", "Was in a raid on a night it killed a boss, so can't join another copy of it until the weekly reset."],
            ["**Sub**", "Someone kept beside a raid's groups who may swap in on bosses. Subs don't count toward the raid."],
          ),
        ],
        related: ["ranks-and-badges"],
      },
      {
        slug: "privacy",
        title: "Privacy and your data",
        summary: "What Ready Check keeps about you.",
        roles: ["raider", "freelancer", "officer", "leader"],
        minutes: 1,
        body: [
          p("Ready Check keeps only what it needs to run your guild's raids: your Discord id, your characters, your places on teams, your call-outs and sign-ups, and a record of changes. It never reads your messages."),
          p("The [privacy page](/privacy) says exactly what is kept and for how long."),
        ],
        related: ["discord-or-website"],
      },
      {
        slug: "problems-and-fixes",
        title: "Problems and fixes",
        summary: "When something doesn't work as you expect.",
        roles: ["raider", "freelancer", "officer", "leader"],
        minutes: 2,
        body: [
          table(
            ["What you see", "What to do"],
            ["\"Ready Check is starting up\"", "The bot just restarted. Try again in a minute."],
            ["The site says you can't sign in", "Ask your guild leader for the Officer role, or ask an officer to let raiders sign in."],
            ["No schedule post in the channel", "An officer chooses its channel in Settings. If the bot can't post there, Home says so."],
            ["Your name is taken", "Names are one per guild. Ask an officer if it's yours."],
            ["You can't call out", "The night has started, is cancelled, has no raids, or is Optional."],
            ["No DM from the bot", "Open your DMs from server members. The message shows on your next answer from the bot."],
            ["Someone can't be removed", "They hold an officer or leader role. Take it away in Discord first."],
          ),
        ],
        related: ["signing-in", "discord-commands"],
      },
    ],
  },
];

export const GUIDE_ARTICLES: Article[] = GUIDE_SECTIONS.flatMap((s) => s.articles);

/** A page's blocks, with the words for the deployment's switches. */
export const bodyOf = (a: Article, f: GuideSwitches): Block[] => (typeof a.body === "function" ? a.body(f) : a.body);
