# ready-check

Discord bot (and, from phase 0c, a website) for WoW raid rosters and
attendance, being rebuilt for Forever raiding: guilds with mapped officer
and guild leader roles, teams of Raiders and Trials, Freelancers on no team, and each
player's characters. The plan is the "Forever raiding: attendance and
roster rework" doc (linked from `docs/future-features.md`). Phase 0 removed
today's raid commands and views (C4). The bot MVP (`/mnt/project-files/discord-bot/mvp-handoff.md`,
and the site design spec's "Discord bot" section) gives raiders five
commands, `/join`, `/attendance`, `/character`, `/site` and `/help`, and posts
the Ask to join post, each join request in the officer channel, each team's
schedule post and DMs; officers have one, `/results`, as the rest of their
work is on the site. Production keeps its last release until a new one.

## Stack and commands

Node 26 + TypeScript 7 (ESM, NodeNext) + discord.js v14 + Prisma 7 on Postgres 18
(`@prisma/adapter-pg` driver adapter) + Luxon. Postgres arrived in phase 0b-1
of the Forever raiding rework, with one baseline migration and no data carried
over from SQLite. The site (phase 0c) is Hono, serving React pages built by
Vite 8 with Tailwind 4, in the bot's own process.

- `npm run deploy:branch` — the only way to try a change live (there's no
  local bot): type-check, test, then `railway up` this working
  tree to staging's branch lane (`-- --skip-checks` skips the checks);
  `npm run deploy:staging` puts `main` back; `npm run stop-staging` stops
  staging (either lane). All need `RAILWAY_STAGING_TOKEN`.
- `npm run typecheck:workspaces` — type-check (`tsc -b`, which also builds each
  workspace's `dist/`); run before every commit, with `npx tsc -p test` (the
  tests) and `npm test`
- `npm run build` — `tsc -b`, then Vite builds the site's pages into
  `apps/web/dist/public`; `PORT=4100 node apps/web/dist/main.js` then serves
  the site alone (no Discord) to look at it.
- `npm run e2e` — the browser tests (after `npm run build`): Chromium at
  phone and desktop sizes, one worker; `-- --trace on` to debug one.
- `npm run guide:shots` — the user guide's screenshots (after `npm run build`):
  the bot's messages captured by its own code (`e2e/guide/discord.capture.ts`,
  `vitest.guide.config.ts`) and drawn in Discord's look, and the website's
  pages on the browser tests' world at desktop and phone size
  (`playwright.guide.config.ts`); writes `apps/web/client/public/guide/shots/`
  and the guide's `shots.ts`. Run it after a change the guide's pictures show.
- `npm test` — the Vitest suite (see Testing); `npm run test:watch`,
  `npm run test:coverage` (text summary, HTML report in `coverage/`)
- `npx prisma migrate dev --name <change>` — after any schema change; commit the
  new folder under `packages/core/prisma/migrations/` (production applies them on boot)
- `npm run deploy-commands` — re-register slash commands after any change to a
  command's name, options, or descriptions. Uses `DISCORD_GUILD_ID` if set
  (instant, one guild), otherwise global.
- `npm run clear-global-commands` — remove stale global registrations
- `npm run deploy-emojis` — sync `assets/emojis/` to the application's emojis:
  uploads new and changed images (named `<file>_<hash>`, looked up by file
  name) and removes old versions and unused ones. Container starts run it,
  before the bot, which only loads emojis at startup.

## Layout

- npm workspaces (phase 0a of the Forever raiding rework). Bot code imports
  core by package name, a file at a time (`@ready-check/core/time.js`); core
  never imports the bot. Shared compiler options live in `tsconfig.base.json`,
  and the root `tsconfig.json` only references the workspaces. Tests and `tsx`
  scripts run core from `src/` (a Vitest alias; the `source` export
  condition), the built bot from `dist/`. The site (`apps/web`) is imported
  the same way (`@ready-check/web/start.js`); the bot imports the site, the
  site imports core, and never the other way.
- `apps/web/` — the site (phase 0c). `src/app.ts` (`createSite`: the Hono
  app, with the security headers from `headers.ts` on every response, 404s
  and errors included, the health check, `robots.txt`, and the built pages
  with a catch-all for the app's own routes), `start.ts` (`startSite`, which
  the bot's `index.ts` calls: a site that can't start, or a request that
  throws, only logs and never stops the bot), `config.ts` (`PORT`,
  `SITE_URL`, and `authConfig`: sign-in's client id, secret and redirect)
  and `main.ts` (the site alone, without Discord, for CI and Playwright).
  `auth/` is Discord sign-in (D2): `oauth.ts` (PKCE, the authorize URL,
  `safeReturnPath`, and `DiscordOAuth`, which tests fake) and `routes.ts`
  (`/auth/signin`, `/auth/callback`, `/auth/signout`, `/api/session`, the
  cookies). `guards.ts` is the origin guard and `rateLimit.ts` the limits
  (D3). `access.ts` is the route table (D4): `ROUTE_ACTIONS` names every
  route's action (or public), `guardedRoute` registers a route only from it
  and checks the session, `site.enter` and the action, and `PAGE_PATHS`
  lists the pages (matching `client/src/pages.ts`). `directory.ts` is the
  `SiteDirectory` (core's member cache plus server, role and member names,
  `listRoles` and named `holders`), `home.ts` the officer home's
  `/api/home`, and `setup.ts` the guild setup page's API (D5: `/api/setup`,
  a guild's setup, a role's holders and unmap preview, creating a guild,
  fixing its name and timezone, mapping and unmapping roles; E4's join
  settings, `PUT /api/guilds/:guildId/settings`, which checks the officer
  channel against the directory's `listChannels`).
  `roster.ts` is E6.1's roster page API (`client/src/roster/`, its lines
  in `wording.ts`): a guild's teams and a team's roster behind
  `roster.view` (officers until E10; a removed team is 404 `team_removed`,
  any other team the person can't see 403). The same file creates and renames
  teams (`POST /api/guilds/:guildId/teams`, `PATCH /api/teams/:teamId`,
  `team.manage`), for the wizard's Team step (`setup/Teams.tsx` when several teams are on). `requests.ts` is E6.3's
  requests page API (`client/src/requests/`): a guild's waiting requests
  with their notes, posts and names from the member cache
  (`SiteDirectory.memberName`, never stored), and Approve and Decline
  (`POST /api/requests/:memberId/approve|decline`, `join.decide`), which
  call E4's core functions, so the post redraw and the DM follow as from
  Discord; refusals are core's `DECISION_REFUSALS` codes, worded the same
  on both doors (`text.requests.refusal`, the bot's `REQ_TEXT.refusal`).
  `manage.ts` is feature 4's Add and Take off
  and their Undos (`client/src/roster/Manage.tsx`, words in
  `text.manage`), behind `roster.manage`, with
  `GET …/undo` answering whether an Undo would still work (core's dry run);
  slice 2's Change between Raider and Trial and its Undo
  (`POST /api/places/:id/type|undo-type`, `kind=type` for the check) and
  slice 3's Remove from the guild (`GET /api/guilds/:guildId/members/:personId/removal`,
  what it ends, then `POST …/remove` with that preview's `version` and
  `fingerprint`, `member.remove`). The setup page's `PATCH /api/guilds/:guildId`
  answers 409 `nights_wont_move` (with `why`, `team`, `date`) when a new
  timezone can't keep a coming night at its local time.
  `raids.ts` is the setup wizard's raid steps: a team's weekly nights
  (`GET|POST /api/teams/:teamId/nights`, `DELETE /api/nights/:id`) and
  their raids (`POST /api/nights/:id/raids`, `PATCH|DELETE /api/raids/:id`, `…/move`,
  the PATCH setting a title), behind `raid.view` and `raid.manage`, with
  core's `RaidRefused` codes. `/setup` is only the wizard (`setup/Wizard.tsx`
  draws its own frame through `Gate bare`: top bar with the server chip,
  stepper, pinned footer; the steps are `WizardSteps.tsx` and `RaidSteps.tsx`,
  words in `text.wizard`, built to the canvas's wizard boards): guild, roles
  (chips), team, join requests, then optional Discord posts, raid nights and
  raids, then a summary. Without `?step=` it carries on at the first
  unfinished required step (or Done), and every way into setup lands there;
  `&from=settings` is Settings' Edit (one step: Cancel and Save where the step has a form, else one Done). The old
  one-page setup is gone. An owner holding no mapped role stops at Roles
  with a line saying why.
  `schedule.ts` is the Schedule and Night pages' API (`client/src/schedule/`,
  words in `text.schedule` and `text.night`): `GET /api/teams/:teamId/schedule`
  and `GET /api/raid-nights/:raidNightId` (core's `schedulePage.ts`, behind
  `night.view`), Add raid (`POST /api/teams/:teamId/raids`), Edit night (day,
  time, length and kind, `PATCH /api/raid-nights/:id`), cancel, restore and
  remove a night, a raid's `move`, `close`, `reopen` and `result` under
  `/api/dated-raids/:raidId`, a weekly
  night's time and length (`PATCH /api/nights/:id`), and call-outs and
  sign-ups (`PUT …/me`, `PUT …/people/:teamMemberId`; a Freelancer by their
  membership, `PUT …/members/:memberId`, which also brings them in, and
  `…/members/:memberId/mark`).
  `players.ts` is the player page's API (`client/src/roster/PlayerPage.tsx`,
  words in `text.player`): `GET /api/places/:teamMemberId/player`, or
  `/api/members/:memberId/player` for a Freelancer (core's
  `players.ts`, `roster.manage`, so officers only) and the officer note,
  `PUT …/note` (`note.write`; the text only in `AuditText`). `me.ts` is My
  character (`client/src/me/`, `text.me`): `GET /api/me` (core's `mePage.ts`,
  their own characters, specs and nights) and `PATCH /api/characters/:id`
  (rename, Main spec and Off-spec). `/api/home` also answers `today` (Home's
  greeting team, next night, their next four, and for officers Needs you:
  waiting, Trials due, setup warnings; counts only),
  drawn by `client/src/home/Today.tsx`. `/settings` (`setup/Settings.tsx`,
  `text.settings`) is the wizard's Done rows with Edit, then the Discord
  posts card; the menu's Settings goes there.
  Closed, `/api/session` also says `why`, about the person only
  (`raiders_off`, `waiting`, `not_member` for never joined, declined, left or
  removed alike, `no_server`), and the closed page words each (`text.closed`).
  `/api/session` names the menu's pages (`pages`: home, schedule, roster where
  `roster.view` passes, requests where `join.decide` does, setup, me), the
  top bar's `pill` ("Guild · Team") and the
  number `waiting` in those guilds, which every signed-in page shows
  (`Menu` in `App.tsx`, refetched live under the `["menu"]` key). `events.ts`
  is live updates (D6): `GET /api/events`, a server-sent event stream, and
  its hub (`eventHub`, which `startSite`'s `close` ends first). The pages use
  TanStack Router (`client/src/router.tsx`) and Query; `/setup` is
  `client/src/setup/`, with its calls in `setup/api.ts` and our own
  accessible `components/Combobox.tsx` (no Radix, so no inline styles). `client/src/live.ts`
  keeps the page's one stream up (`connectLive`) and `LiveUpdates.tsx` turns
  its messages into refetches, a brief "Updated just now" and one polite
  announcement per burst. `src/testing/` holds the fake sign-in for tests and Playwright
  (`fakeSignIn.ts`, and `main.ts` run with `tsx --conditions=source`);
  `tsc -b` excludes it, so no build or image contains it, and CI checks. From
  D7 it also holds the browser tests' fake Discord: `world.ts` (every id
  and name), `seed.ts` (seeds as the world's owner and leader through
  core's audited functions), `discordHook.ts` (`POST /test/discord`: reset,
  add or remove a role, remove a member, warm or cool a cache) and raised
  rate limits, which `testingIsolation.test.ts` keeps out of everything
  that ships. The pages are in `client/` (React; every word they show in
  `client/src/text.ts`), built by `vite.config.ts`.
- `apps/bot/src/commands/index.ts` — the `Command` shape and the registered
  list: `/join` (`join.ts`, E3: asking to join a guild in two private steps; its
  draft lives in its custom ids, `rc-join:<action>:<guildId>:<state>`, so
  a restart never loses it; `joinPost` draws the Ask to join post with a
  Privacy link), `/attendance` (`callout.ts`, once `/callout`) opens My attendance
  (`myAttendance.ts`, also the post's My attendance button,
  `rc-att:my:<teamId|all>`): one private message with their own status on
  up to `MY_SHOWN` (8) nights, raid nights first, then off-night raids, one
  button each (`rc-att:mset:<scope>:<nightId>:<out|in|on|off>`) that updates
  the same message with what changed on top and no Undo, and later raid
  nights in a dropdown (`rc-att:mpick:<scope>:<fingerprint>`), with a second
  for later nights they'd sign up for (`rc-att:mjoin:`, a Freelancer's every
  night and anyone's Optional ones); Next up's
  Call out and I'm in, `rc-att:out|in:<nightId>`, answer privately with an
  Undo (`rc-att:set:`, `rc-att:su:`); old posts' Sign up and Future raids
  (`rc-att:signup:`, `rc-att:future:`, its dropdown `rc-att:pick:` and
  `rc-att:fundo:`) still work,
  `/character` (`character.ts`: their character card, MS and OS dropdowns
  with Undo, and a Rename form, `rc-char:` ids), `/site` (`site.ts`: a link
  to the site) and `/help` (`help.ts`: how it works, naming the schedule
  channel, with Open the site while raiders can sign in, and no Privacy button; also the post's How it works,
  `rc-help:post`), `/results` (`results.ts`, officers: this lockout's raids that
  have started, one dropdown each, saved as picked, `rc-res:` ids), and on
  staging `/ghosts` (`ghosts.ts`).
- `apps/bot/src/interactions/router.ts` — routes slash commands and
  autocomplete by command name (`index.ts` only sets up the client). Every
  button, select or form gets `RETIRED_VIEW_REPLY` privately (the old
  views' posts are still in channels), except `/join`'s (`rc-join:` ids),
  the officers' Approve and Decline (`rc-req:` ids,
  `interactions/joinRequests.ts`, E4; parsed strictly; Decline's form has a
  reason and one checkbox, Let them ask again straight away), the
  call-outs' buttons (`rc-att:`, `commands/callout.ts`), `/character`'s
  (`rc-char:`), `/results`'s (`rc-res:`) and How it works (`rc-help:post`). Old buttons (`/roster`'s
  `rc-roster:`, Manage's `rc-mg:`, `/raidlead`'s `rc-reqlist:`, `rc-req:`
  ids marked `:list:`, `rc-att:of:` and `rc-att:status:`) get the retired
  reply. It also puts a person's waiting
  join outcomes on their next private `reply` (`carryOutcomes`).
- `packages/core/` — `prisma/` (schema and migrations) and, in `src/`, `db.ts`,
  `accessControl.ts`, `audit.ts`, `guildRoles.ts`, `guilds.ts` (D5:
  `createGuild`, `updateGuildBasics`, name and timezone rules), `appRole.ts`, `ghosts.ts`,
  `sessions.ts` (site sessions, `sessionAlive` and `personForDiscordUser`),
  `changes.ts` (D6: `announce` and `onChange`, the in-process hub of
  changes), `characters.ts` (E1: a person's own characters and timezone,
  the name rules, `NAME_LETTERS`, and the per-guild name claims with
  `claimNamesInGuild`/`releaseNamesInGuild` under a per-person lock), `teams.ts` (E2:
  teams, places as Raider or Trial, roster characters, a
  Trial's review date, `removeFromGuild`, and the roster page's reads
  `listTeams`/`getRoster`), `joins.ts` (E3: `requestToJoin`,
  `withdrawRequest`, `joinState` and the requests page's
  `listJoinRequests`, oldest first; E4's `approveRequest`, `declineRequest`,
  `markOutcomeSeen`, and the bot post's system-job helpers
  `requestForPost` and friends), `siteAccess.ts`
  (`endSessionsIfRefused`),
  `archive.ts` (the Archive: `listArchived`, `archivedMember`,
  `reinstateMember`, `REINSTATE_REFUSALS`),
  `places.ts` (feature 4: `restorePlace`, `undoAdd`, `addCandidates`,
  `undoCheck`, `PLACE_REFUSALS`/`placeRefusal`), `notices.ts` (feature 4's
  `PersonNotice`s, written by `AuditEntry.notify`; the bot's
  `lib/personNotices.ts` sends them),
  `raidInstances.ts` (the raids and sizes, `raidLabel`: "Onyxia's Lair (40)"),
  `raidNights.ts` (pieces 4 and 5: weekly and one-off nights and raids,
  moving, cancelling, the sync `syncTeam`/`syncAll`, and `retimeNightsInTx`
  for a timezone change), `schedulePost.ts` (what the schedule post shows:
  `schedulePostState`),
  `lineupPosts.ts` (the Discord lineup posts' bookkeeping:
  `prepareLineupPosts`, which night a team's channel shows and what each
  raid's post holds, from published spots only, and `lineupChanges`),
  `callOuts.ts` (piece 6: `setAttendance`, `setAttendanceFor`,
  `setSignUp`, `setBroughtIn`, `myAttendance`), `nightMarks.ts` (piece 8: Take attendance's
  `setNightMark` and the officers-only `attendanceCard`), `nightRoster.ts`
  (`countedPlaces`, who's a Freelancer: `freelancerWhere`/`freelancerCheck`, and
  who's in: `whosIn`/`countsOf`),
  `specs.ts` (each class's specs and their roles), `emojis.ts`
  (loads application emojis by name) and `time.ts` (Discord timestamps,
  time parsing, zone names; kept for phase 2).
- The schema is the Forever model (C1): `Person`, `Session`, `Guild`,
  `GuildRole`, `GuildMember`, `Team`, `TeamMember` (one player's place on a
  team), `RosterCharacter` (one of their characters on it, main or alt),
  `Character`, `CharacterSpec`, `CharacterNameClaim` (E1), `GuildCharacterNote`, `AuditLog`,
  `AuditText`, and for raids `TeamNight` and `TeamRaid` (weekly), `RaidNight`
  and `Raid` (dated) and `CallOut` (`20261231000000_raid_nights`,
  `20270101000000_call_outs`). C4 dropped today's six tables (`20261224000000_drop_old_views`).
  Rules Prisma can't express are hand-written SQL at the end of their
  migration (`20261223000000_forever_core`), each named in a `Rule` comment
  in the schema; the partial unique indexes use Prisma's `partialIndexes`
  preview feature, so `migrate dev` keeps them. Their rule tests are in
  `packages/core/test/integration/schema/`, and their factories (fixed
  UUIDs) in `test/forever.ts`.
- Access (C2) is core's `accessControl.ts`: one action table
  (`ACTION_RULES`), deny by default. `guildStanding` ranks a person in a
  guild (outsider, visitor, pending, member, officer, guild leader) from
  their `GuildMember` row, the guild's `GuildRole` mappings (only in the
  guild's own server) and a `MemberDirectory`, which the bot builds from its
  member cache (`apps/bot/src/lib/memberDirectory.ts`, with
  `ensureMembersCached`). While a server's cache isn't complete, only an
  actor's own-data actions pass. The server owner may only create guilds and
  map the guild leader role. The access matrix test is in
  `packages/core/test/integration/access/`.
- Audit (C3): core's `audit.ts` `withAudit` runs a change and its audit row
  in one transaction; `guildRoles.ts` maps and unmaps guild roles (the first
  audited change), refusing @everyone and bot-managed roles (`RoleNotMappable`;
  position doesn't matter, as the bot only reads them). Postgres has two users: the owner
  (Railway's) runs migrations, restores and `grant-app-role`; the bot runs as
  `ready_check_app` (`appRole.ts`), which may only add to and read
  `AuditLog`/`AuditText` and only read `_prisma_migrations`. Boot runs
  `grant-app-role` after every migrate, then swaps `DATABASE_URL` for the app
  user's (`APP_DATABASE_URL`; unset, boot stops unless `ALLOW_OWNER_DATABASE=1`;
  `docs/releasing.md` → Database users). The tests run as the app user too
  (`test/databasePerFile.ts`); `ownerSql` in `test/testDatabase.ts` does what
  only the owner may, such as emptying the audit tables. Their tests are in
  `packages/core/test/integration/audit/`.
- `apps/bot/src/lib/` — `memberDirectory.ts` (also `siteDirectory`),
  `lineupPosts.ts` (each raid's lineup post below the schedule post,
  `drawLineupPost`; see Decisions → Lineup posts),
  `schedulePosts.ts` (piece 5: each team's schedule post, drawn by
  `drawSchedulePost`, redrawn per team on changes in its guild, batched to
  one edit per `REDRAW_MS` and every `TICK_MS`; an unchanged text isn't
  edited; a removed team's post says so once and is forgotten),
  `joinPosts.ts` (E4: each join request's post in the officer channel,
  redrawn from current state, the outcome DM and the reply notice;
  `escapeNote` and `escapeName`, which escape what people type and every
  name so masked links, headings, lists and `-#` never format; every `[`
  and `]` is escaped, as discord.js's maskedLink option catches only the
  first link on a line),
  `siteAccessWatch.ts` (ends site sessions on Discord events, D4),
  `serverChanges.ts` (announces Discord changes in listed, warm servers, D6),
  `intents.ts` (`BOT_INTENTS`: Guilds, GuildMembers, GuildModeration for
  bans; a test checks they cover every event the watcher listens to),
  `siteChecks.ts` (boot warnings for sign-in and the allowlist), `ghostGuard.ts`, `people.ts`
  (a user's `Person`, made on first use), `lanes.ts` (staging's
  main/branch lane and database choice), `railway.ts` (staging CLI helper),
  `backup.ts` (encrypted `pg_dump` backups to a Railway bucket), `restore.ts`
  (a backup back, at boot, while the Restore workflow asks; once per run,
  refused after an hour), `stageRestore.ts` (the workflow's re-encryption to
  a one-run key), `postgres.ts` (database URLs and Postgres's client tools),
  `release.ts` (production's version, baked in at build from the release
  commit's `release.json`), `guilds.ts`.
- `apps/bot/src/prepare-db.ts` + `docker-start.sh` — the container boot; the
  other top-level `apps/bot/src/*.ts` files are the npm scripts' entry points.
- `assets/emojis/` — images uploaded as application emojis by `deploy-emojis`
  (the old views' icons, kept for phase 2).
- `test/` — the shared test harness; each workspace's tests are in its own
  `test/` (see Testing).
- `e2e/` — the browser tests (D7, Playwright): `serve.ts` (their server, on its
  own database as the app user), `helpers.ts` and the specs;
  `playwright.config.ts` at the root.
- `tools/name-guard/` — the owner's-name check (`name-guard.mjs`, plain Node
  with no dependencies), run by the git hooks in `.githooks/` and by the
  **Owner's name** workflow; names come from `BLOCKED_OWNER_NAMES`, never the
  repo (`docs/releasing.md` → The owner's name). Its tests use made-up names.
- `branding/` — the app icon (PNG + SVG); upload it as each Discord app's icon.

## Decisions to keep

- Today's views (the schedule post, `/attendance`, `/schedule`, `/roster`,
  `/timezone`, `/name`, `/howitworks`, `/raidlead`) were removed in C4. Their
  design decisions (Components V2 layout, role targets, confirmations and
  Undo, timestamps) are in `git show 357cee4:CLAUDE.md` → Decisions to keep,
  for phase 2 to reuse or replace.
- **Guilds, not roles, own the model.** A Discord server holds one or more
  `Guild`s (usually one). A guild maps Discord roles as Guild Leader or
  Officer (`GuildRole`, several per level); standing comes only from those
  roles, read from the member cache, never from a stored flag. Mapped roles
  count only in the guild's own server. The server owner is a fail-safe: they
  may create guilds and map the guild leader role, nothing else. Role
  position doesn't matter for mapping (the bot only reads those roles); it
  matters only for the approved-member role the bot hands out, which must
  sit below the bot's own.
- **Teams and rosters.** A `Team` belongs to a guild. A player's place on it
  is one `TeamMember` (Raider or Trial; ended rows keep
  history, and at most one is active per person per team), and their
  characters on it are `RosterCharacter`s, one active roster main plus alts.
  Sign-ups, call-outs and attendance will point at the `TeamMember`, so a
  call-out covers every character.
- **Teams and places** (E2, `teams.ts`). Team names follow guild names'
  rules, unique among a guild's live teams ignoring capitals (a stored
  `nameKey` and the partial `team_name_key` index). Removing a team is soft
  and ends its places (`TEAM_REMOVED`); `restoreTeam` brings them back
  where it still can. Only approved members are placed, one active place
  per team, any number of teams; roster characters are their own live
  ones with one main. A Trial's `reviewBy` is 28 days by default (rule
  `team_member_review`), and nothing happens when it passes. Type changes
  update the place in place. Ended places keep `endedById` and an
  `endReason`; reasons people type go in `AuditText`. Locks always go guild
  row first, then the team (FOR SHARE to place or change, FOR UPDATE to
  remove or restore), then people in sorted order. `removeFromGuild` reads
  membership from the guild's records (someone who left Discord can be
  removed), and refuses themselves, the server owner, anyone holding a
  mapped role and anyone of the remover's standing or higher; it never
  touches Discord roles. The agent may not remove people or teams
  (`member.remove`, `team.remove` in `AGENT_REFUSED`). Ghosts are placed
  through `placeGhostInTx`, which refuses real people.
- **Freelancers** (owner, 2026-12-31; `nightRoster.ts`, `callOuts.ts`,
  `/mnt/project-files/rework/freelancers-no-team-plan.md`). A Freelancer is
  anyone approved in the guild with no Raider or Trial place on any of its live
  teams. Nothing stores it: `freelancerWhere` and `freelancerCheck` read it, so
  Take off makes one and Add ends it. Where a team's own person is named by
  their place, a Freelancer is named by their `GuildMember` id (`memberId`). They sign up
  for any team's night of either kind (`SignUp`, one live row per person and
  night, keyed to `(guildId, personId)`). On a Mandatory night they wait on the
  **bench** until an officer brings them in (`setBroughtIn`, `attendance.manage`,
  agent refused; `SignUp.broughtInAt`, `broughtInById`, rule
  `sign_up_brought_in`), and then they count and sit in their role like anyone
  else, keeping the bench's dashed outline as well as their rank badge (owner,
  2027-01-01); an Optional night has no bench. The bench goes
  away once it's empty (owner, 2027-01-01). Brought in, a Freelancer's row has one Bench button instead
  of In / Out, as they move (owner, 2027-01-01); an Optional night
  lists every Freelancer, those not signed up after the team in Not signed up, with the
  same outline (owner, 2027-01-01). Someone marked No-show can't be benched
  or taken off until that's changed (`marked_no_show`). Bring in
  sends no message (owner: that waits for published lineups); it shows on the
  site and in /attendance. `whosIn` and `countsOf` are the one counting rule for
  every reader. Joining a team clears what was chosen, and leaving the guild
  ends coming sign-ups. A started night goes by who they were when it began.
  `broughtInById` never leaves core, and `raidersOnSite.test.ts` checks every
  raider-visible answer for it. The old per-team Freelancer places and their
  team limits went with `20270114000000_drop_freelancer_places`.
- **One main per guild.** A character is the active roster main on at most one
  team of a guild (`RosterCharacter.guildId`, rule `roster_main_per_guild`;
  `MainElsewhere` with the team's name, from the check after the person's lock
  or that index's P2002 only). A team place is only Raider or Trial
  (`InvalidPlaceType`; rule `team_member_not_freelancer`). `restoreTeam`
  switches a main that's the main elsewhere to a free character or leaves the
  person out, and says who. Rosters list the guild's Freelancers after the
  team's own, with either team, and `alsoOn` names this guild's other teams.
- **Asking to join** (E3, `joins.ts`, `commands/join.ts`). Only a visitor
  (never joined, declined, left, withdrawn or removed; not forgotten) asks,
  with their live characters, or their first one made in the same
  transaction (`createCharacterInTx`, membership row first so it claims
  here). One `GuildMember` row per person and guild, reset in place when
  they ask again (`confirmedAsOfficerAt` cleared). The guild must be in the
  server the interaction came from (`wrong-server`). Locks: guild row
  `FOR NO KEY UPDATE`, then the person, then the row (a future guild
  delete must lock the guild row before any person). Limits: 20 attempts
  an hour per person, in memory, counted before names are checked (so
  taken names can't be probed), 5 requests a rolling day (from the audit
  log by `subjectIds`), 200 pending per guild. Withdrawing sets
  `WITHDRAWN` and frees names. The note allows newlines (`cleanParagraph`,
  also used by `cleanReason`) and never reaches `AuditLog`. The agent may
  not ask or withdraw. On Discord, class is a dropdown (button rows wrap
  on phones), the picked Raider/Freelancer option is text with a check
  mark and no button, and a refused name's Try again carries a name in its
  id only when it's clean letters.
- **Deciding join requests** (E4, `joins.ts`, `lib/joinPosts.ts`,
  `interactions/joinRequests.ts`). Each request posts to the guild's
  officer channel (`Guild.alertsChannelId`, set on the setup page by a
  guild leader, `guild.settings`; it must be in the guild's own server
  with View, Send and Read Message History for the bot; setup warns, without
  refusing, when @everyone can view it or a mapped role can't, from Discord's
  permissions at every load and on channel events), from core's
  announcement, never from `/join`; the boot sweep posts what a restart
  missed and redraws the last day's. Post work is serialised per request
  in-process and always drawn from `requestForPost` (system job
  `join.notify`, kept to `joinPosts.ts` by the import guard); the message
  id is stored only where none is (`recordRequestPost`), so there's one
  post. Ids are `rc-req:<action>:<memberId>:<requestedAt ms>`: a press for
  a replaced request is `StaleRequest`, a decided one `AlreadyDecided`.
  Locks: guild row, then the team `FOR SHARE`, then the person, then the
  row. The guild comes from the row and the team is in the target. An
  officer can't decide their own request; a guild leader can. Approving
  checks they're still in the server and, with a team, places them with
  every live character (oldest as main) through `placeInTx`, in the same
  transaction. Declining frees names and sets `mayAskAgainAt` (7 days, or
  none if the officer waives it), which `requestToJoin` checks before the
  attempts limiter; the reason is only in `AuditText`. Auto-approve
  (`Guild.autoApprove`) approves a Raider request in its own transaction, as a
  Trial on the guild's one team, one `join.request` row with `auto: true`. With
  no team or several it waits for an officer, as a Freelancer request always
  does (owner, 2026-12-31), except from someone holding a mapped role.
  The outcome is a DM; when that fails `outcomeUnseen` stays set and the
  router puts it on their next private reply, then clears it. A ghost is
  never DMed. A request that ends with no decision (an officer removes the
  person, `member.remove`; `/ghosts remove`) has its post redrawn too, from
  `PEOPLE_ACTIONS` through `postedRequestsOf` (undecided requests only, so a
  decided post keeps its decision), one post at a time; an officer's
  removal reads "Removed from the guild by" them (`removedBy`, none once
  they're forgotten); a forgotten person's post shows no name, note,
  character or mention (`FORGOTTEN_POST`; `discordId` comes back blank), and
  the boot sweep redraws the last day's.
  **Approve** has Place (Raider, Trial, Freelancer) and, for a Raider or Trial
  when the guild has several teams, Team (A to Z), on both doors; a Raider or
  Trial needs a team (`team_needed`) and a Freelancer has none
  (`freelancer_no_team`). The rules are `client/src/requests/approveTeams.ts` on
  the site and `lib/approvePicker.ts` on Discord, which a test runs as one
  table; the words are `text.requests` and `PICKER_TEXT`. On Discord, Approve
  answers with one private message that each tap updates; its state lives in
  the ids, `rc-req:e<tap>:<memberId>:<ms>:<place><team or ->:<fingerprint>`, the
  team by its number among the live teams sorted by id and the fingerprint 6
  hex of their ids' SHA-256, so changed teams reset the pick (the site does the
  same, and rechecks the teams just before sending). An older picker's press
  (`rc-req:b…`, `rc-req:c…`) redraws from the start and decides nothing. A
  second Approve tap by the officer who approved shows the result line again.
  Every tap reruns every check. Up to 20 teams fit Discord's 40 components;
  above that, a Raider or Trial is approved on the site. The post changes only
  from core's announcement; `rc-req:approve-free:` (old posts) says it was
  replaced.
  The line after a decision comes only from core's answer, in the site's
  words (`lib/requestsView.ts`, which a test checks). Discord's requests
  list (E6.4) went with `/raidlead`; officers use the Requests page.
- **Add and Take off, with Undo** (feature 4 slice 1,
  `/mnt/project-files/rework/e6-5-manage-people-contract.md`). `TeamMember`
  and `GuildMember` carry an integer `version` that every
  write bumps in the same update; Undo and Take off buttons carry it, and a
  mismatch is `StalePlace` ("Their place changed since."). `addToTeam`'s
  main defaults to their oldest free live character, alts are optional.
  `restorePlace` restores only a
  `REMOVED_FROM_TEAM` place; `undoAdd` ends it `ADD_UNDONE` (never restored).
  Undos work
  for 24 hours from the change's audit row. Locks: guild row FOR SHARE,
  teams sorted FOR SHARE, the person, then rows. `roster.manage` is in
  `AGENT_REFUSED`. Officers' changes write a `PersonNotice` (no text; the
  words are drawn when sent) for Add, Take off and Remove from the guild; an
  Undo cancels an unsent one and says "That change was undone." only if they
  heard; the bot DMs them in order (claimed first, so never twice), and a
  failed DM rides on their next private reply. A ghost gets none.
- **Switches** (`features.ts`, the first release's "Starting small"):
  several guilds in a server, several teams in a guild and alts,
  each a deployment variable (`FEATURE_MULTIPLE_GUILDS`,
  `FEATURE_MULTIPLE_TEAMS`, `FEATURE_ALTS`; "1" or "true"), read once at boot,
  so changing one needs a restart; missing means off. Off, core refuses what would make a new one
  (`FeatureOff`, code `feature_off`, worded the same on both doors), and both
  doors hide it (the site reads them from `/api/session`'s `features`,
  `siteFeatures()`). Every word people see follows the switches too (the Join
  post, requests, rosters, auto-approve, `/help`); a Join post drawn
  before a switch changed has its steps line redrawn when pressed
  (`refreshJoinPost`). A switch is meant to go only from off to on, and nothing
  handles turning one back off: off over data that has it just hides it
  again, with a boot warning (`featureChecks.ts`), never a stop.
  Freelancers have no switch (`FEATURE_FREELANCERS` is no longer read).
  Tests and the browser tests run with all of them on (`vitest.config.ts`,
  `playwright.config.ts`); each switch's own tests turn it off with
  `setFeatures`. The
  session's `features` is for screens only. While several teams is off, the
  guild's one team can't be removed (`LastTeam`; rename it instead), and
  removing or restoring a team locks the guild row before the team, as
  Approve does.
- **Raid nights and raids** (piece 4, `raidNights.ts`,
  `/mnt/project-files/rework/raid-nights-contract.md`). A team's weekly
  night (`TeamNight`, a weekday and time in the guild's timezone) holds
  weekly raids (`TeamRaid`); the sync makes the next `WEEKS_AHEAD` weeks'
  dated nights (`RaidNight`) and raids (`Raid`) once each, never again
  (`(teamRaidId, weekStart)` unique over every row, so a moved raid is
  never remade on its old night). One-off nights and raids are added
  directly. A raid moves only to a live, uncancelled night of its own team
  in its own lockout week (Tuesday to Monday from the guild's reset
  columns; both links carry the week). Raids are WoW Forever's, each at
  its one size (`RAID_INSTANCES`: Barrow Deeps 10, Hyjal Summit 20,
  Onyxia's Lair 40), so picking the raid is the whole choice; Vanilla's codes
  are `RETIRED_INSTANCES`, never offered but still named, and boot logs any
  still stored. Raids are written "Onyxia's Lair (40)" everywhere. A raid may have a
  title (`TeamRaid.title`, copied to its dated `Raid`s; 1 to 40 characters,
  rules `team_raid_title`/`raid_title`; the
  audit row says only `titled`, never the words): "Main group: Barrow Deeps (10)".
  Untitled raids of one kind in a lockout are numbered ("Barrow Deeps 1
  (10)", `raidNames`), and a night's raids sort by size, then raid, then
  number (`RAID_ORDER`). Every time the wizard writes names the
  guild's zone ("Wednesdays at 8:00 PM CST"). Attendance belongs to the night: a night with no raids
  expects nobody. Night times on a clock change: a time that doesn't exist
  moves forward an hour; one that happens twice takes the first. Changing
  the guild's timezone moves every coming night to keep its local date and
  time (started ones stay), and is refused in words, moving nothing, if one
  would land on another night of its team, leave its lockout week, or start
  in the past (`NightsWontMove`). `raid.view`, `raid.manage` and
  `raid.removeOneOff` (agent refused) are officers'.
- **Raid nights and off-night raids** (`raid-kinds-build-notes.md`). A
  `RaidNight` is `MANDATORY` (counts for attendance; everyone is in unless
  they call out) or `OFF_NIGHT` (opt-in `SignUp`s, by person, no spot limit;
  only a no-show from the lineup counts, below); weekly dates start mandatory and an officer can switch
  one. Call-outs are refused on off-nights and sign-ups on
  raid nights. Nights have a `lengthMinutes` (30 to 720 in 15-minute steps,
  default 180; the site offers 1 to 6 hours), copied by the sync and kept
  on a night edited by hand; a night past midnight belongs to its start's
  day and week. `addRaid` joins that moment's night, whichever kind, or
  makes one. `moveNight` (Change day or time) moves a whole night: a raid
  night within its lockout week, no messages, `movedFrom` shown as "Moved
  from"; an off-night raid to any coming day, its sign-ups DMed
  (`raid.night.move` notice). It sets `editedAt`, so the sync and a
  timezone change leave it alone; a weekly night keeps its `date`. The post keeps a night in Next
  Up until it ends.
- **Raid results and lockouts** (lockout planning). `Raid.raidNightId` is only where
  a raid is now; each night it ran is a `RaidRun` (`raidResults.ts`,
  `setRaidResult`: bosses down over the lockout so far, null for not filled
  in, never fewer than an earlier night; `bossTotal` as it was then). A raid
  leaving a night that started keeps it through `keepRunInTx`. `closeRaid`
  and `reopenRaid` set `closedAt`; at the reset a raid is closed with no job
  (`isClosed`). What's on for a night is `raidOff` and `nightHolds`
  (`raidState.ts`): closed before the start it wasn't on, after it was, and a
  night whose raids all moved on was still held, so attendance never loses
  one. Never test `cancelledAt` alone. Untitled raids of one kind are numbered
  across the lockout (`Raid.number`, `raidNumbers.ts`), following the weekly
  plan until its first night starts, then fixed; every change that adds,
  removes or renames raids takes `lockTeamForRaids` and calls
  `numberLockouts`. Removing a weekly night or raid leaves any raid that ran.
  **Moving** (`raidMoves.ts`, `raidPlacing.ts`): an officer moves a raid to
  any night of its lockout that hasn't started, from a started, cancelled or
  removed one too, and between Mandatory and Optional; back to the last night
  it ran on undoes a move while that night is still on (`nightOver`, an hour past
  its end), and a night that's over is never offered (owner, 2026-12-31). A result with bosses left sends it to the next
  Mandatory night (never an Optional, cancelled or full one); a blank one stays
  (owner, 2026-12-31), all down takes it back off a night that hasn't started,
  and blanking takes back only a raid its result moved (`autoMoved`). A live
  raid on a cancelled or removed night has No night yet. `moveNight`'s `kind`
  switches a date until it starts; call-outs and sign-ups stay stored under
  their own kind, so every reader counts only the night's own kind's. A
  cancelled night takes no time (`raid_night_live_key`, the overlap check), and
  Restore checks for a clash. Everything that changes a team's nights or raids
  takes `lockTeamForRaids`.
  **On the site** (`lockoutRaids.ts`'s `readLockouts`, `schedule/Lockout.tsx`):
  raids are read by lockout, and a raid shows on the night it's on now and on
  each it ran. `now` is null while it waits (No night yet): its night was
  cancelled or removed, it sat its night out, or it wasn't finished and a later
  Mandatory night is still to come. `controls` says what an officer can do with
  it (none once cleared or after the reset). Coming weeks is one box per
  lockout, its raids listed first in this one; later lockouts fold on phones.
  Every raid has the same ··· (move, close, reopen), with Move ▾ beside it only
  in No night yet and Results. A night has Ended an hour past its end. Results
  replaces the raids on a started night's page, each pick saving at once. An
  Optional night is measured against its raids' sizes added up. Both doors say
  Mandatory and Optional, never "off-night raid".
  The boss count always shows (`BossCount`: green once cleared, amber part done,
  grey with none down, "–/13" for a night never filled in), and the status is
  apart from it: This lockout's raids has a column each for the count, Cleared,
  Open, Closed or Not filled in, and the day, or the count under the name where they don't
  fit (owner, 2027-01-01). An officer's press anywhere on a raid that has run (night card,
  this lockout's list, calendar, Past's pills) opens its latest result (`ResultLink`,
  `/night?id=&raid=`), and Back keeps the scroll position (`keepPlace.ts`).
  **Past** (`pastLockouts`, `GET /api/teams/:teamId/past?before=`) is the
  lockouts before this one that had a night, 4 at a time back to the team's
  first; results there can still be corrected. A started night counts and lists
  who was on the team when it began (`countedPlaces` with a moment,
  `countedAt`), those gone since marked Left since; no-shows go to whoever sees the night.
  **On Discord**: the post marks a raid moved from an earlier night ("↪ Hyjal
  Summit 2 (20) · cont'd from Wed · 12/13 bosses"; "moved from" with none down; owner, 2026-12-31), says "last before
  reset" and names what's cleared elsewhere this lockout. `/results`
  (`lockoutResults`, `raid.manage`) has each raid's latest started night,
  `RESULTS_PAGE` (8) to a page so notices and the footer fit 40 components.
  **Usual nights** (`moveWeeklyRaid`, `POST /api/raids/:id/move`): a weekly
  raid moves to another weekly night from the next lockout on, and the dated
  raids already made follow, except one an officer put elsewhere. Each `Raid`
  keeps its own lockout's usual night (`Raid.teamNightId`, rule
  `raid_usual_night`), so earlier ones never read as moved.
- **Raid sizes' colours** (owner decision): 40 gold `#a16207`, 20 cyan
  `#0e7490`, 10 slate `#475569`, white text, the size always written on
  the tile (`sizeTile` in `client/src/schedule/parts.tsx`, used by every
  tile and the calendar's day badges). The calendar shows every week as day
  tiles, at any width, when any week can't give each raid day 150 px and
  each empty day 56 px (`weekWidth`), so the two formats never mix.
  The calendar fills the browser while the heading, tabs, switch and every
  other view keep the centred column (`column` in `SchedulePage.tsx`; owner,
  2027-01-01), so switching between List and Calendar moves nothing. A raid
  from an earlier night says so on its new day only ("Cont'd from Wed · 11/13
  bosses", as much as fits). Once every day can have 150 px all seven are
  equal, so the weeks line up (UX).
- **The schedule post** (piece 5, redrawn for the bot MVP, `lib/schedulePosts.ts`,
  `drawSchedulePost`, Components V2). Next Up's night has "35/40 ready"
  (against 40 on a Mandatory night, its raids' sizes added up on an Optional
  one), a bar out of the same 40 (the rest empty), the roles and who called out (first names, `CALLED_OUT_SHOWN`), with
  Call out or I'm in for each raider's own answer; Coming Up lists up to
  `POST_RAID_NIGHTS_MAX` Mandatory nights as text only (owner, 2026-12-30: each
  person's buttons are in My attendance) and `POST_OFF_NIGHTS_MAX` Optional
  nights that still hold a raid, each with + Sign up (owner, 2026-12-30), Called out one line per
  class, then the My attendance button, How it works and Open the site. An
  edit that fails deletes the message and forgets it, so the sweep posts
  it again. One per team
  (`Team.channelId`, `messageId`), posted where officers chose (Discord
  posts, below). Next Up stays until the night ends. Called out names
  roster mains' first names only, never a Discord name or mention, so a
  ghost shows like anyone and a forgotten person not at all. Counts are
  `countedPlaces`: active Raider and Trial places of approved, unforgotten
  members.
- **Lineup posts** (the Discord bot page's lineup-posts boards; core's
  `lineupPosts.ts`, the bot's `lib/lineupPosts.ts`, table `LineupPost`,
  migration `20270117000000_lineup_posts`). Once a night is published and
  from `POST_BEFORE_MS` (24 hours) before it, each raid with a published spot
  gets a classic embed below the team's schedule post (Components V2 has no
  columns), in the published order: the size's colour, "MAIN RAID · LINEUP",
  the raid, the night as a bold date then how far away ("**<t:F>** · <t:R>"; Discord design, so nights with same-named raids stand apart), "4/20 · Tanks 1 · Healers 1 · Damage
  2", one inline field per group (tanks, healers, damage; the class icon, the
  first name, a tank or healer mark for what they play, OS on their OS), a
  card's one bench ("Bench for Hyjal", who's in and on none of its raids) on
  its last post, "Published by" with the publish time, and Full lineup
  (`/lineup?night=&raid=`) only while raiders can sign in. Only published
  spots are read; a spot whose person isn't in any more is *Open*, never
  named, and a forgotten person is never named anywhere. Publishing again
  edits in place with "Changed:" (up to `CHANGES_SHOWN`, ids stored on the
  row, names drawn when posted; a publish that left a raid alone keeps its
  line). Every published night with a raid due keeps its posts until an hour
  after it ends, all in the order the raids happen: night by night by start,
  each in its published order (owner, 2027-01-01). A new order, a new raid, a
  night that goes in before ones already up, a reposted schedule post or a post
  deleted by hand posts again from the first out of place on (message ids count
  up), silently (`SuppressNotifications`, for a raid in `postedRaidIds`) and
  keeping its Changed line;
  a cancelled night, a raid left out, a changed channel or no schedule post
  deletes them. A raid goes up only once it's published and either final
  (`NightLineup.finalRaidIds`) within the 24 hours or after the night's Post
  to Discord now (`postNightAt`), or posted now by itself (`postRaidIds`,
  final or not; `postLineupNow`, `lineup.manage`, audited `lineup.postNow`,
  `POST /api/raid-nights/:id/lineup/post-now`; owner, 2027-01-01); once up
  (`postedRaidIds`) it stays up, final or not. A card's bench goes up only
  once all of its raids, drafts included, are due. The sheet's `discord`
  (`lineupDiscord`) says each raid's state and why nothing can go up
  (`no_schedule_post`, `cancelled`, `over`). Each post's footer names who
  published that raid (`raidPublished`). Rows have no links to nights, raids or teams, so a post
  outlives what it showed until the bot deletes it; every change in the
  guild, a one-minute tick and the boot sweep run a round (each `TICK_MS`
  fetches every post). Nothing pings. Being embeds, they need Embed Links in the
  schedule post's channel (`botCan.embed`; the schedule post works without it,
  and Settings warns, `embedLinks` on the channel); deleting needs nothing, as a
  bot deletes its own messages.
- **Discord posts** (core's `discordPosts.ts`, the bot's `lib/discordPosts.ts`,
  the site's `posts.ts` and the wizard's `PostCards` in `setup/WizardSteps.tsx`). The bot
  posts by itself: officers choose where on the site (`PUT
  /api/teams/:teamId/schedule-post`, `raid.manage`; `PUT
  /api/guilds/:guildId/join-post` with an optional message, `join.post`),
  and the site checks the channel is the guild server's and the bot can
  post there. A chosen channel with no message is posted by the bot's sweep
  (on every change in the guild and every `TICK_MS`); the record lands
  only while that channel is still chosen and nothing is posted, else the
  new message is deleted. A new channel retires the old post
  (`RetiredPost`, which the sweep deletes). A post deleted by hand is
  posted again, since the channel stays chosen; choosing none stops it.
  Settings shows when the bot posted each current message (`Team.postedAt`,
  `Guild.joinPostedAt`, set by the bot's record and cleared with the message)
  and Repost (`POST …/schedule-post/repost`, `…/join-post/repost`), which
  retires the message so the sweep posts a new one.
  The Ask to join post's message is in `Guild.joinMessage` and only in
  `AuditText` (`guild.joinPost`), and a new message alone is an edit.
  The bot's tests choose channels and add nights through core, as the
  site does (`apps/bot/test/raidSetup.ts`).
- **Call-outs** (piece 6, `callOuts.ts`). Raiders and Trials are in unless
  they call out (`CallOut`, one live row per place and night, ended rows
  kept); one call-out covers every raid that night, and it points at the
  place, so a new place starts in. A raider changes their own until the
  night starts (`callout.own`, agent refused); a cancelled night or one with
  no raids can't be called out of, but someone out can come back in. An
  officer (`attendance.manage`, agent refused) can change someone's even
  after it starts, audited with the officer as actor. Freelancers don't call
  out; they sign up (`signup.own`). Every change answers privately with an Undo that
  sets the state it names, except My attendance, whose row button flips
  back (owner, 2026-12-30). Each night there starts with one mark, so they line
  up (✅ in, ❌ out, 🟦 on the bench, ⬜ not signed up, 🚫 cancelled), and only
  "On the bench" and "Cancelled" are written out (owner, 2027-01-01).
- **Take attendance and the attendance card** (piece 8, `nightMarks.ts`,
  `NightMark`, migration `20270106000000_night_marks`). Once a raid night
  has started, an officer (`attendance.manage`) marks those who were in as
  No-show or Excused (counts like a call-out); Was there is no row, so a
  normal night needs no taps. One audited `attendance.mark` per tap
  (`change: {from, to}`), Undo sets the mark it names, a call-out deletes
  the place's mark, and forgetting a ghost deletes theirs. Attendance is the
  guild's to see (owner, 2027-01-02): the Night page's `marks`, the schedule's
  `noShows`, My character's own `attendance` and a raid's Who was in (`GET
  …/who`, `night.view`: the published lineup only, no one to add) go to
  whoever may see the night; only officers set them (`attendance.manage`,
  `raid.manage`), and `markedById` never leaves core. The player page, with
  its note and review date, stays officers' (`raidersOnSite.test.ts` checks). The card covers the last 4 lockout weeks
  and the time since the place began: one state per raid night held
  (mandatory, uncancelled, with a live raid, started) in the order no-show,
  excused, called out, there; Showed up is there ÷ held. Sat out waits for
  published lineups, so it's left out rather than shown as zero.
  **Sign-up no-shows** (owner, 2027-01-01: "No shows for optional raids are
  still important"; core's `countedNoShows.ts`, the one rule every reader
  uses): a No-show marked on a sign-up (anyone on an Optional night, a
  Freelancer brought in on a Mandatory one) counts only when the night was
  held, the sign-up still stood, and they had a published spot that isn't a
  sub in a raid that ran that night, as the lineup stood at the start: the
  first publish after the start saves it (`NightLineup.startSpots`, empty if
  nothing was published by then), so a later swap never moves whose no-show
  counts, and a lineup first published after the start counts nobody. Not signing up, cancelling before the
  start and subs never count. The attendance card adds the team's Optional
  nights only as counted no-shows (NS with a dashed edge), so coming to one never makes up
  for a missed raid night; the sign-up card counts only those
  (`counted` per night, the rest a grey "–"); the lineup's Last 4 weeks counts
  place marks plus these.
- **What raiders see** (piece 6). `night.view` (rule `officerOrSiteMember`)
  lets the guild's approved members, where raiders may sign in, and officers see its schedule and a night's
  roster (on the site): who's in by role, then class, by roster
  main's name, and who called out. Never the whole server, and nothing
  officers-only (notes, join notes, decline reasons, waiting requests,
  review dates, the audit log). 
  messages use Discord timestamps.
- **The Night page's In / Out** (owner, option B, 2026-12-30). On a raid
  night nobody moves: everyone stays in their role section, those out with a
  dimmed badge, Called out's tint and Out lit (names keep AA contrast, so
  never dim the whole row), and each heading says "7 in · 1 out". Called out is one line
  of first-name chips in class colour (as many as fit, then "+N more", which
  opens them all), whose names unfold, scroll to and ring their row for 2 s. Your own card
  has the same switch, one size up (full width inside the card on phones, never pinned). Switches show what
  they saved, so they get no toast, only a refusal. Off-nights keep the Not
  signed up card, under the roster. Who's coming measures every raid night against 40, whatever its raids
  (owner, 2026-12-31: a raid night needs the whole roster) (`FULL_RAID`;
  green at it, yellow from 75%, `barLevel` in `parts.tsx`, red below, in the calendar too; an Optional night against
  its raids' sizes added up), with "N short of 40." under the bar.
- **The Night page is roster first** (layout B, owner and UX, 2027-01-01;
  `/mnt/project-files/reviews/ux-night-roster/build-spec.md`). One 44 px line
  with the night, its kind and when in muted words, and at the right Take
  attendance, Edit night, the lineup's state and Open lineup (no Lineup card;
  its warnings and a raider's own lines are one line each under it, only when
  there's one); then the raids (Results once started) with your own card at
  the right; then Who's coming with a 200 px bar, Called out, Group by and
  search; then the roster as panels (`components/RosterPanels.tsx`, the numbers
  in `rosterPanels.ts`, shared with the Roster page): by Role, Tanks, Healers
  and Damage side by side with the columns shared so the tallest is shortest;
  by Class (remembered per device, `rc-night-group`), a panel per class in two
  rows, A to Z, in class colour. Columns go by everyone in a section, so a
  switch never resizes a panel, and people read down each column. Cards stay
  280 to 340 px. The Bench is the last column while anyone's on it. Fewer than
  5 columns (a laptop), the panels stack full width. On a Mandatory night
  those out sit at the end of their section as they were when the page opened
  or the grouping changed (`useOutLast`; owner); a press or a live update
  never moves a row. `Gate tight` gives the page 14 px above and 12 px gaps.
  Phones: a smaller title, one muted line, Open lineup and Edit night side by
  side, the raids folded into one line, your card, then one card with the
  count, bar, Group by beside search, and Called out (a name clears a search
  that hides them). An **Optional night** (owner, 2027-01-01;
  `OptionalRoster`) has no Called out: Signed up (no count in its heading),
  then Not signed up (gone once everyone's in), each a box with the panels
  inside (`bare`). By Role both boxes share one layout from everyone in both
  (`columnsBy`), so roles line up and a sign-up never changes widths; by Class
  Signed up is one list in class order. Freelancers come last in their group.
  On a phone the boxes are tabs ("Signed up 8/10", "Not signed up 52"), opening
  on Signed up unless nobody has, with search and View ▾ (Group by) under them.
- **One button where pressing moves the person** (owner, 2027-01-01). A two-way
  switch is only for someone who stays put: a Mandatory night's In / Out, on your own
  card too. A sign-up is a button everywhere (owner, 2027-01-01): your own says Sign up or
  Cancel sign-up (`MySignUp`), and a Freelancer's nights on the player page Sign up or
  Remove, with the state in words beside it. Where pressing moves them to another list,
  each list has one plain button saying what it does, with their name for screen
  readers: Bring in and Bench, and on an Optional night Remove and Sign up
  (`SignUpButton`). Keyboard focus follows them, and there's no Undo; a
  3-second message names who moved (UX).
- **A person's button stays close to their name, however wide the browser is**
  (owner, 2027-01-01). On the Night page each person with a button is a card at
  most 340 px wide (`PEOPLE_CARDS` in `NightWho.tsx`, and the panels' columns), and a wider page gets more
  columns, never wider cards; below 440 px they're one ruled column. Your own
  card and Attendance give the words a set width with the switch after them, so
  a press never moves it. `e2e/bench.spec.ts` measures the gap (at most 200 px)
  from 390 to 3440 px.
  A name wraps only between its words (owner, 2027-01-01): the words' column is
  never narrower than its longest word (`NAME_ROW`, `NAME_WORDS`), so where one
  doesn't fit, the button or the Roster's review date goes under it.
- **Change type and Remove from the guild** (feature 4 slices 2 and 3, the
  site first; Discord's Manage doesn't have them yet). Change type takes the
  place's version, tells the person, and its Undo puts the old type and
  review date back (`undoChangeType`, from the audit row's `reviewByBefore`,
  24 hours, latest change only). Remove is offered only where
  `removalBlock` passes, lists what it ends, and Confirm sends the
  membership's version and a fingerprint of their
  places: a change since does nothing (`removal_changed` or `stale`) and the
  new list shows. Locks go guild, their teams sorted, the person, then the
  rows. Every `GuildMember` write bumps its `version`. The person hears
  "You were removed from Ascend." with the reason; they drop out of coming
  nights' counts and rosters at once.
- **The Archive** (owner, 2027-01-01;
  `/mnt/project-files/rework/archive-reinstate-proposal.md`, core's
  `archive.ts`, the site's `archive.ts` and `roster/ArchivedPlayer.tsx`). An
  officer's Remove from the guild of an approved member sets `ARCHIVED`
  (`archivedAt`, `archivedById`, with `leftAt` and `removedById`): places and
  coming sign-ups end as before, but the names they had stay claimed here;
  characters they make later claim nothing in this guild, a rename leaves this
  guild's claim on the old name (`CLAIMS_NEW_NAMES` in `characters.ts`;
  Security), and a request from the Archive that ends releases the names of
  characters made since (`releaseNamesSinceArchive`) and gives a character
  renamed since its kept name back (`CharacterNameClaim.keptNameKey`, set while
  the request waits, "" for a character with no name kept here, cleared on
  approval; gone if someone took it meanwhile). A blank run an officer set Who
  was in for is never deleted, so filling its result in again brings the list back. Officers see only
  characters with a name kept here, by that kept name. The Privacy page says so. A waiting request removed is still
  `LEFT`, names freed; someone who leaves by themselves is never archived, and
  asks to join again. An archived person may also ask again (the row resets to
  `PENDING`, out of the Archive while it waits, `archivedAt` kept); withdrawn,
  declined or removed, they're back in the Archive with their names
  (`IN_ARCHIVE`; its post is never sent again as an approval after a
  Reinstate), and only an approval or Reinstate clears `archivedAt` (rule
  `guild_member_archived`). Reinstate (`member.reinstate`, officers, agent
  refused; site only, owner) is on their player page (`/player?member=`),
  reached from the Roster's Archive card: the places the archive ended (ended
  `REMOVED_FROM_GUILD` at `archivedAt`) are listed ticked with Raider or Trial,
  nothing counts until Reinstate, and it starts a new place for each ticked
  one, never reopening the old, with their live roster characters
  (`pickRestoredMain`); none ticked is a Freelancer. The new place's
  `continuesId` names the old (rule `team_member_continues`), so the nights
  away count neither way while the attendance card reads both places, each
  over its own time, and call-outs on the old place stay with it. A new Trial
  gets a fresh review date. Sign-ups stay ended. Refused: a stale version,
  themselves, someone out of the server, a removed team's place, no live
  character, no free main, or a name someone took (only for people removed
  before the Archive, whom `20270115000100_archive_removed_members` archived,
  claiming their names where still free). They hear "You're back in Ascend."
  (`member.reinstate` notice). Forgotten people are never listed.
- **Characters** (E1, `characters.ts`). Every Forever character has a first
  and a last name, 2 to 12 letters each from `NAME_LETTERS` (A–Z, Latin-1
  and Latin Extended-A letters, minus look-alikes), stored as the game
  shows them: a capital, then lower case. No realms. Players enter both;
  views choose what to show. Full names are unique per guild, ignoring
  capitals but not accents (`characterNameKey`: NFC `toLowerCase()`, never
  Postgres's `lower()`; ß stays apart from ss): a `CharacterNameClaim` per
  guild where the person is pending or approved, under a unique index, and
  every path touching a person's characters or claims takes
  `lockPersonCharacters` first. Removing is soft (`removedAt`); a rostered
  character can't be removed or change class, and a pending or approved
  person keeps at least one. At most 10 live characters. A `Character` is
  shared across guilds; officer notes (`GuildCharacterNote`) belong to the
  guild that wrote them. `"self"` actions refuse a forgotten person.
- **Access is one table, deny by default** (`ACTION_RULES` in
  `accessControl.ts`). Every new action gets a row and a line in the access
  matrix test. The guild is resolved from the records a request names, never
  trusted from the request. While a server's member cache isn't ready, only
  an actor's own-data actions pass. An agent acts for an officer and never
  changes power (`AGENT_REFUSED`); a system job never passes the action
  table.
- **Every change is audited** through `withAudit`, in the change's
  transaction. `AuditLog` holds fixed action names, ids and non-personal
  before/after values, never names or free text; free text goes in
  `AuditText`. The app's database user can only add and read them.
- **Guild setup** (D5): only the owner of a listed server creates a guild
  there; the owner or a guild leader fixes its name and timezone
  (`guild.editBasics`). Names are NFC, trimmed, inner spaces collapsed, 2
  to 50 code points, no control, zero-width or bidi characters, unique per
  server ignoring capitals (core compares NFC lower case; the
  `guild_name_ci` index backs the race). Timezones are stored as Intl
  resolves them. Mapping again is a no-op; unmapping takes the level, so a
  mapping at the other level stays, and Undo is the inverse call. A race
  returns the winner's row or `MappingConflict`, never overwrites.
  `guardedRoute` also refuses a target whose server, or whose guild's
  server, isn't listed. A guildId that isn't a UUID becomes the nil UUID
  (403, never 500). Unmaps and moves recheck the holders' sessions without
  the response waiting (`createSite`'s `endSessionsIfRefused`).
- **Live updates** (D6): `withAudit` announces each change after it
  commits, sessions announce when they end, and the bot announces Discord
  changes in listed servers once their cache is warm (and the warm-up
  itself). Announcements carry ids and fixed action names only, and run on
  the next tick, so a listener never delays a change and its failures only
  log. One hub per site gathers them for 250 ms, works out once per person
  which guilds they may see (`guild.viewSetup`; `{"all":true}` only to the
  owner of a server that changed) and sends at most one `change` per stream
  every 2 s. Each stream rechecks its session (`sessionAlive`, which never
  extends it) and `site.enter` every 25 s, and closes with a reason
  (`signed_out`, `not_allowed`, `replaced`, `restarting`). Limits: 5 per
  person (a 6th replaces the oldest), 500 in all (503), 30 opens per 5
  minutes per address, outside the API's limit. A cold cache still opens a
  stream, silent until it warms. Pages refetch on every (re)connect, ignore
  their own changes' echo, and never move focus or reset what's being
  edited. It's in-process because there's one process and one replica;
  Postgres notifications arrive with a second replica or a service split. When
  streams grow, batch first the per-person checks a server event runs
  (`site.enter` and `guild.viewSetup`, one at a time per batch today).
- **Raiders on the site** (`FEATURE_RAIDERS_ON_SITE`, the switch
  `raidersOnSite`; forced off when `RAILWAY_ENVIRONMENT_NAME` is
  production, until the full security review passes). On, `site.enter`
  also lets in approved members and `roster.view` is `officerOrSiteMember`:
  raiders read what officers read and change only their own (call-outs,
  sign-ups, My character). The server holds back everything officers-only:
  officer notes, join notes, decline reasons, waiting requests, Trials'
  review dates (`getRoster` shows them only where `roster.manage` passes)
  and the player page; `raidersOnSite.test.ts` reads every raider-visible
  route's raw answer for them. Lineups show only once published. **Each
  guild chooses** too (Security's a–e): `Guild.raidersSignIn`, off by
  default, set on Settings' Raiders on the website card (`PUT
  /api/guilds/:guildId/raider-sign-in`, `guild.raiderSignIn`, officers,
  agent refused, audited). Below officer, `site.enter`, `roster.view` and
  `night.view` need both (`raidersOnSiteIn`), and `guardedRoute` refuses any
  guild's target where it's off (`siteGuildRefusal`). Turning it off rechecks
  sessions and announces a server change. The bot's links to the site follow
  it: the schedule post by its guild (`SchedulePostState.raidersSignIn`),
  `/site`, `/help` and My attendance by the server (`raidersOnSiteInServer`),
  `/character` by its guild. The browser tests run with the switch on; the
  world's `MEMBER` (`signInAsMember`) is a seeded Main Raid Raider.
- **Setup progress** (owner feedback, 2026-12-30). `Guild.setupStep`
  (rule `guild_setup_step`) is the furthest wizard step opened while setup
  is unfinished, null once Done is reached; `recordSetupStep` only moves it
  forward (`guild.setupProgress`, `PUT /api/guilds/:guildId/setup-step`).
  `/api/session`'s `setup` names the next step (an unsaved required step
  before it wins) where the person may do it, and every signed-in page
  shows the setup banner (`SetupBanner.tsx`) until Done; Settings has a
  Setup wizard button. Creating a guild makes no team: the Team step always
  asks, "Main Raid" as its grey default. Weekly nights list in lockout
  order (from `Guild.resetWeekday`, Tuesday first), a night holds at most
  `RAIDS_PER_NIGHT_MAX` (12) raids, largest first.
- **Asking to join goes by their own record** (owner, 2026-12-30).
  `GuildStanding.membership` is their `GuildMember` row alone (MEMBER,
  PENDING or VISITOR); the `visitor` rule and `/join` use it, so a guild
  leader or officer by role who never joined (the person who set the guild
  up) asks like anyone and can be put on a team. Power still comes from
  roles.
- **Channel pickers** are one `Combobox` per choice (`ChannelPicker` in
  `WizardSteps.tsx`), grouped by who can see each channel from Discord's
  permissions (`channelList.ts`: join requests start with officers' own,
  the posts with everyone's; can't-post last, disabled with the reason).
- **The Roster page** (UX's Roster spec, in the Night page's spirit; owner,
  2027-01-02; `/mnt/project-files/reviews/ux-roster-match/build-spec.md`):
  a header line with the team picker, Add player, the waiting line and
  Archive ▾ (hidden while empty); nine tiles (Everyone, Guild Leader,
  Officers, Raiders, Trials, Freelancers, Tanks, Healers, Damage; Raiders
  counts the Raider mark only), class pills (one class at a time, with a
  tile), a search, then Group by Role, Class or Rank (remembered per device,
  `rc-roster-group`) over the Night page's `RosterPanels`: by Role the three
  roles side by side, by Class a panel per class in class colour, by Rank
  Guild Leader and Officers stacked, then Raiders with every spare column,
  Trials (by review date, soonest first) and Freelancers (`RANK_SHAPE`,
  `stacksLayout`; a laptop puts the others in one column beside the
  Raiders). Each person is a card, 288 to 340 px (`ROSTER_CARDS`), one link
  to their player page: name with rank mark, "Restoration Druid · OS
  Damage", a Trial's review chip (due edged amber; officers only, as the
  server holds the dates back). The old Trial reviews rail went (owner: the
  Trials panel shows them). Phones: "Main Raid · by role" under the title,
  search and Filter, whose View and filter sheet (a `<dialog>`, sliding up)
  holds the team, Group by, the tiles and classes with Show N and Clear; a
  filter on shows a line ("Healers · Druids", "4 of 46", Clear). Headings
  stick while their people scroll and still fold; no jump bar; the Archive
  is a card at the foot.
- **Undo only where a change is hard to put back** (UX's rule,
  2026-12-30): cancelling a night or raid, and Take off.
  Everything else that saves at once shows "Saved ✓" beside
  its heading for two seconds (`components/Saved.tsx`, a `quiet` toast:
  words for screen readers only). Toasts that stay close after 8 seconds,
  paused on hover or focus. The bot keeps its Undo buttons.
- **The schedule post fits Discord's 4,000 characters** (`POST_TEXT_MAX`):
  `drawSchedulePost` drops what's least missed until it fits (`FITS`: the
  bar's custom squares, then titles, then role marks and class icons, then
  names past 10 and later nights), never the counts. An Optional night in Next
  up names who signed up instead (`signedUpText`; owner, 2026-12-31), as its Night page
  leads with them: the bar, the total in words and the role counts (option B; owner,
  2027-01-01), then **Signed up** in Called
  out's own layout, both drawn by `namesByClass` (a line a class, each name with its
  role mark; owner, 2027-01-01), naming up to 40. In a channel it
  shares with the Ask to join post, the Join post is posted first
  (`schedulePostsBelowJoin` reposts a schedule post left above it). Coming
  up shows each night's "38/40 ready". "Ready" is
  the word on both kinds of night, with no people icon (owner, 2027-01-01). Its site links show
  only while raiders can sign in.
- **Rank badges** (owner, 2026-12-30; `components/RankBadge.tsx`, words in
  `text.rank`): Guild Leader (gold crown), Officer (slate pip), Raider
  (fuchsia chevrons), Trial (teal sprout, solid edge like the rest, owner
  2026-12-30; the sprout tells it from Healers' green), Freelancer (sky arrow, owner
  2026-12-31), beside every person's name the site shows (owner,
  2026-12-30): roster rows, the player page, join requests, Approve's Place
  chips, the Night page (`RankMark`), My character and Home's greeting (their
  own, `HomeToday.rank`). A mapped role's badge replaces
  Freelancer too; a list that is all one rank (Home's Trials due) needn't repeat it. Leader and officer come only
  from the guild's mapped roles (core's `mappedLevels`, Guild Leader over
  Officer; `RosterEntry.lead`, `PlayerPage.lead`, `WaitingRequest.lead`),
  replace the Raider pill, count as Raiders (except on the Roster's Raiders tile and Rank panel), and have their own Roster tiles (Guild Leader, Officers).
  Someone holding a mapped role starts as a Raider on Approve (both doors)
  and is always approved at once when they ask (read from the cache as they
  ask, none while it's cold; `byRole: true` in the audit row); asking again keeps `confirmedAsOfficerAt`.
- **The front page** (owner's pick, option A on the MVP canvas's "Landing
  page options", 2026-12-30): signed out, "/" is the landing page
  (`client/src/landing/Landing.tsx`, words in `text.landing`, through `Gate`'s
  `signedOutPage`); every other page keeps the small sign-in card, and signed
  in, "/" stays Home. Only features in the first release are listed, Lineup
  builder among them (its construction tape came off 2027-01-01). How it works opens the
  user guide.
- **The user guide** (`/guide`, public; the canvas's guide boards, front
  page A, role first): every page is `client/src/guide/content.ts` (blocks:
  paragraphs, steps, tips, tables, screenshots and a Discord | Website
  switch), drawn by `guide/GuidePage.tsx`, with the frame's words in
  `text.guide`. The role and the Discord | Website choice are kept in
  localStorage. A page whose words follow the several-teams or alts switch has
  a `body` function of them (`bodyOf`), read from `/api/session`'s `features`,
  which every answer carries, signed out too. The landing page's How it works and the account menu's User
  guide open it. Keep a page's words true to what the app does when a
  feature changes, and retake the screenshots (`npm run guide:shots`; an
  image whose bytes happen to spell the owner's name is encoded again).
- **Forget me** happens only on request (`Person.forgottenAt`), never on a
  timer.
- **Ghost test raiders** (C6, core's `ghosts.ts`) are staging-only test
  people: `GHOSTS_ENABLED=1` plus staging's environment name, in an image
  that isn't a release build (`deploy/no-ghosts`); boot stops on the switch
  or on ghost rows anywhere else. Their ids are `ghost:<uuid>` (the
  `person_test_id` rule), they hold no roles, and `withGhosts` adds them to
  the member directory. Anything that names a person to Discord goes
  through `apps/bot/src/lib/ghostGuard.ts`, so a ghost is never mentioned,
  pinged or messaged. To test both sides of a workflow from one
  account, `/ghosts be` (officers) makes the bot treat its caller as a ghost
  (a fresh visitor or an existing ghost) until `/ghosts be-me` or a restart:
  `personFor` in `lib/people.ts` swaps them, from an in-memory map
  (`lib/actingAs.ts`), and `/ghosts` uses `realPersonFor`. `/ghosts ask`
  has ghosts ask to join through `requestToJoin`, each ghost made just
  before it asks. While acting, the router ends every private reply with
  "👻 Acting as …" (`withFooter`). What a ghost does is audited with the
  ghost as actor; the link to the real person is the `ghosts.actAs` entry
  (by them, naming the ghost). `/ghosts remove` with no team also forgets
  the guild's ghost visitors that never asked, and removes the teams
  `/ghosts seed` made that never held a real person. `/ghosts seed` (E5,
  core's `seed.ts` and `seedPool.ts`) writes a realistic pool of 62 with
  past dates through `seedMemberInTx` (only in `seed.ts`; refuses real
  people outside a local test database), and only its 6 pending people ask
  through `requestToJoin`, so only they post; the browser tests' world
  seeds the same pool as ordinary members. `/ghosts scenario` (core's
  `scenarios.ts`) loads one manual test at a time into the server's guild:
  it clears the last (every ghost, and nights with a `scenario.night` audit
  row), seeds without the pending six, and sets up its own night through
  core's functions, leaving the guild's own setup alone. `docs/releasing.md` → Ghost test raiders.
  **View as** (staging only; the MVP canvas's "View as (staging)" page and
  Security's conditions): a guild leader sees the site as one of the guild's
  test people. The choice is only `Session.viewAsPersonId`/`viewAsGuildId`
  (never a header, cookie, query or body), set by `POST /api/view-as`
  (`site.viewAs`, leaders, agent refused, audited) and cleared by `DELETE`
  (Back to me, this session's row only); the four `/api/view-as` routes are
  `session` routes checked on the real person. On every request, after the
  real person passes `site.enter`, `actingFor` (core's `resolveViewAs`)
  checks ghosts allowed, the test person live and in the chosen guild, the
  guild listed and the real person still its guild leader; any failing
  clears the row. The request then runs as the test person inside
  `runViewingAs` (`viewAsScope.ts`, an AsyncLocalStorage): access checks for
  them refuse any other guild, `site.enter` counts only that guild, live
  streams send only it (and reopen when the choice changes, checked each
  beat), and every audit row they write carries `actedForPersonId`. A
  leader may mark a test person as holding the guild's Officer role
  (`GuildMember.testOfficer`, `PUT /api/view-as/officer`, `ghosts.officer`,
  audited; rule `guild_member_test_officer`), honoured only while ghosts are
  allowed and the guild maps an Officer role, never Guild Leader. The site's
  `components/ViewAs.tsx` draws the account menu's entry, the picker and the
  amber bar; the setup banner hides while viewing, and a pick or Back to me
  reloads the page. Discord's `/ghosts be` doesn't set `actedForPersonId`
  yet. The browser tests turn ghosts on with the hook's `ghosts` op.
- **The site shares the bot's process** (phase 0c), so nothing on it may
  stop the bot: a site that can't start, a request that throws, or a
  promise rejected with nobody waiting only logs (`startSite`, `createSite`'s
  `onError`, `logUnhandledRejections`). That last one is a net, not a plan:
  await or catch every promise, above all in streams (D6). A Discord login
  failure still stops the process, so Railway retries. Every response, 404s and
  errors included, carries `headers.ts`'s security headers (a Content
  Security Policy with no inline script or style, no framing, `noindex`),
  so the pages never use inline scripts or styles. Errors show details only
  when `NODE_ENV` is development or test; anything else fails safe. Pages follow the site design spec (a Claude Doc the
  owner keeps): its colours are named tokens in `client/src/styles.css`
  (`bg-surface`, `border-line`, `text-muted`, `bg-accent`…), Inter is
  self-hosted from `@fontsource-variable/inter`, and every signed-in page
  sits in `App.tsx`'s `Shell` (top bar with the account menu, the pages as a
  side menu from 1024 px and a tab bar below, the page in a 1040 px column; `Gate focus` drops the menu,
  `narrow` keeps Settings and My character to 880 px; each page opens with `components/PageHeader.tsx`). Pages are dark by default, every colour comes with a word,
  focus is always visible, tap targets are at least 44 px, and every word
  they show lives in `client/src/text.ts`.
- **Sign-in** (D2) is Discord's code flow with PKCE and the `identify` scope
  only; Discord's token is revoked as soon as we know who signed in, and
  nothing of theirs is stored. A session is a random token in the
  `__Host-rc_session` cookie (HttpOnly, Secure, SameSite=Lax), stored only
  as a SHA-256 hash, new at every sign-in, 30 days from last use and 90 at
  most, deleted on sign-out. After sign-in, `safeReturnPath` allows only a
  path on this site. The fake sign-in exists only in `src/testing/`, never
  in a build.
- **Request guards** (D3): every request other than GET, HEAD or OPTIONS
  must come from the site's own origin (`SITE_URL`): a matching `Origin`,
  or with none, `Sec-Fetch-Site: same-origin`; else 403 (so without
  `SITE_URL`, behind Railway's proxy, every change is refused). Then rate
  limits keyed by `addressKey` (IPv4 as is, IPv6 by its /64) on the last
  `X-Forwarded-For` entry, the one Railway's proxy adds (confirmed on
  staging 2026-12-24; `docs/releasing.md`): the API 300 per 5 minutes (429 with
  `Retry-After`), sign-in 20 per 10 minutes, and callbacks 300 overall, a
  cap one person can spend for everyone, to keep the bot's IP off Discord's
  ban list. Then the 64 KB body limit, so an oversized body still counts.
  Limits live in memory (one process, one replica; at most 10,000 keys
  each, oldest forgotten first) and reset on every deploy. Refusals are
  never cached. Tests that POST send `origin: http://localhost`. No request
  log; nothing logs a query string.
- **Only the allowlist gets in** (D4): `site.enter` lets in the owner, or
  an officer or guild leader of a guild, of a server in
  `ALLOWED_SERVER_IDS`, which the site reads once at startup and passes as
  `authorize`'s options, never in a target. Unset or malformed, nobody gets
  in. Every route is in `ROUTE_ACTIONS` by exact path and registered with
  `guardedRoute`, which checks the session, then `site.enter`, then the
  route's own action, and builds any target itself; the router tests walk
  the app for a route registered any other way, and call every guarded
  route signed out (401) and refused (403). Refusals tell pages only
  `not_open`, `starting` (cache not ready) or `not_allowed`. Every request
  re-reads standing from the cache; on top of that the bot's watcher ends a
  person's sessions when Discord says they left, were banned (outright, even if another listed server would still let
  them in; they sign in again), or
  lost a role, a role was deleted, the owner changed, or the bot left the
  server, but never while a cache is cold. A listed server the bot isn't in
  reads as warm and empty to the site (`siteDirectory`). `guild.viewSetup`
  is the owner's read-only view of a guild's name, server and mapped roles.
- Every command option that names an existing record (a team, raid,
  character, member, night) is an autocomplete picker whose value is the
  record's id, never a box to type a name into; a typed name may still be
  accepted. `apps/bot/test/unit/commandPickers.test.ts` checks every
  registered command, so a new one can't forget.
- Every date or time in message text is a Discord timestamp (`raidTime` in
  `time.ts`), so each viewer sees their own timezone. Never the server
  clock, which is UTC.
- V2 message text pings mentions, so messages always send
  `allowedMentions: { parse: [] }` unless a ping is meant.
- Icons are application emojis (owned by the bot, not a server), uploaded from
  `assets/emojis/` by `deploy-emojis` and looked up by name — IDs differ between the
  dev and production apps, so never hard-code them.
- Role membership comes from the member cache (warmed once at startup, kept
  current by member events). Never `guild.members.fetch()` per request — it
  hits Discord's gateway rate limit.

## Gotchas

- Claude Code cloud sessions start on Node 22, one folder above the repo,
  where its hooks don't load, so the environment's setup script runs
  `.claude/hooks/session-start.sh`. It sets `core.hooksPath` to `.githooks`,
  installs the Node major in `.nvmrc` into `~/.local/bin` and runs `npm install`;
  bump `.nvmrc` (and `engines`) together when moving to a new Node major.
- The tests bring their own Postgres: without `TEST_DATABASE_URL`,
  `test/localPostgres.ts` starts the `embedded-postgres` package's binaries
  (a dev dependency, same major as Railway's, data in `.postgres/`) on port
  54329 and stops it when the run ends, so `npm install` then `npm test` works
  in a cloud session, a Codespace, Windows or a Mac with nothing else
  installed. CI sets `TEST_DATABASE_URL` to its `postgres:18` service. Its
  database name is the template the per-file copies are named after
  (`test/testDatabase.ts`). When Railway's Postgres major changes, bump the
  CI image and `embedded-postgres` together. Its binaries' install script is
  denied in `allowScripts`; it recreates their symlinks itself. dotenv never
  overrides existing vars, so a stale `DATABASE_URL` in the environment wins
  over `.env`. Check `echo $DATABASE_URL`.
- The backup and restore tests (`apps/bot/test/integration/backupRestore.test.ts`)
  need Postgres's client tools at version 18 (`pg_dump`, `pg_restore`, `psql`),
  from `PG_BIN` or PATH. embedded-postgres doesn't ship them and Ubuntu 24.04's
  are 16, so without them the tests skip, except in CI (which installs
  `postgresql-client-18`), where they fail instead. In a cloud session,
  conda-forge has them: download micromamba from its GitHub releases, run
  `micromamba create -p /tmp/pg18 -c conda-forge postgresql=18`, then
  `PG_BIN=/tmp/pg18/bin npm test`. When Railway's Postgres major changes,
  bump the image's `postgresql18-client` and CI's client too.
- embedded-postgres's server is SQL_ASCII, where `lower()` skips accented
  letters, so `test/globalSetup.ts` creates the template database as UTF8,
  as Railway's and CI's are.
- Prisma refuses `migrate reset` when an AI agent runs it, so `test/globalSetup.ts`
  drops and recreates the template database itself, then runs `migrate deploy`.
- Prisma 7 generates the client into `packages/core/src/generated/prisma/`
  (gitignored;
  `npm install` regenerates it). Import Prisma types from there, not
  `@prisma/client`. The CLI reads `prisma.config.ts`, which loads `.env` itself.
- In discord.js 14.16+, `isTextBased()` includes group DMs, which have no
  `send`; also check `"send" in channel` before sending.
- During autocomplete, read other options as raw values
  (`options.get("team")?.value`); only the focused option is fully resolved.

## Testing

Vitest, one config (`vitest.config.ts`) over every workspace: each keeps its
tests beside its code in `<workspace>/test/unit` and `/integration`, and the
shared harness lives in the root `test/`. It runs in CI and gates production
deploys. Manual Discord testing is for look and feel only. Core's tests never
import the bot.

- `unit/` — pure tests, no database. Core: time. Bot: emojis, lanes,
  backups and restores, the member directory, release info, the ghost
  guard, and the picker rule over every command's options. Site: the
  security headers on every kind of response, routes, errors, `SITE_URL`,
  the OAuth helpers and `safeReturnPath`'s hostile inputs.
- `integration/` — real Postgres. `test/globalSetup.ts` migrates a template
  database once per run; `test/databasePerFile.ts` (a setup file) gives each
  test file its own copy and drops it after, so files run in parallel and
  never see each other's rows. Core: schema rules, the access matrix, audit
  and the app user's rights, the harness's own isolation check. Bot: the
  router, lanes, backup and restore round trips, audit round trip. Site: a
  real server that keeps serving after a request throws, and that gives up
  without throwing when its port is taken; sign-in with a fake Discord
  (every cookie, failure reason, expiry and sign-out) and the fake sign-in.
  Core: sessions and `personForDiscordUser`. Site (D4): the allowlist
  through `/api/session` and `/api/home`, every guarded route's 401 and
  403, the route table, and the pages' wording; bot: the watcher that ends
  sessions. Site (D6): the live-update stream through a real server
  (`liveEvents.test.ts`, with `test/sse.ts` as its client: delivery within
  2 s, two-guild isolation, throttling, limits, closing reasons, shutdown,
  the cold cache) and the page's side (`live.test.ts`, a fake EventSource);
  bot: which Discord events announce (`serverChanges.test.ts`).
- The harness in `test/`: `forever.ts` has `resetForever` and factories with
  fixed UUIDs; `discord.ts` has minimal discord.js fakes (guild, members,
  channel, client, interactions) that record replies, updates and
  autocomplete responses for assertions; `world.ts` builds a guild, channel
  and client and reads replies.
- Browser tests (`e2e/`, D7): Playwright pinned to 1.63.0, the version whose
  Chromium cloud sessions have preinstalled (`/opt/pw-browsers`); keep it out
  of automatic bumps, and if a session's browser moves on, launch with
  `executablePath: '/opt/pw-browsers/chromium'` rather than re-pinning. Every
  test resets the world first (`reset` in `helpers.ts`); traces, videos and
  screenshots stay off unless asked for, since a trace holds a session cookie.
- Fake only `Date` (`vi.useFakeTimers({ toFake: ["Date"] })`) so Prisma's timers work.
- Snapshot changes from an intended layout change: review the diff, then
  `npx vitest run -u`.
- A bug a test uncovers gets fixed in its own commit; a test for an undecided
  behaviour can sit as `it.fails` with a `// BUG:` note until it's decided.

## Pending work

- `docs/future-features.md` points at the rework plan's "Possible later
  additions"; add new ideas there, and remove them once built.

## Production hosting (Railway)

- Trunk-based: every change is a short-lived branch → PR → squash-merge into
  `main`. No `develop` branch, and no direct commits to `main`: release notes
  only list PRs. See `docs/releasing.md`.
- A PR title is its release-notes line, so write it for the people reading
  the release: what changed for them, in their words ("Show who called out
  under each raid", not "Refactor roster embed"), sentence case, no trailing
  period, no ticket numbers. Label PRs that raiders or officers will notice
  `user-facing` (listed under "For raiders and officers"); everything else
  lands under "Behind the scenes" (`.github/release.yml`).
- Commit messages never carry claude.ai links (no `Claude-Session:` trailer,
  session, project or artifact URLs), even when an attribution template asks
  for one; `Co-Authored-By` is fine. PR descriptions may link them.
- Never put the owner's name in anything on GitHub or in the repository
  (PR titles, bodies, comments, reviews, commits, branch and file names,
  and code, comments, tests, test data and docs), even when an attribution
  template supplies it; write "the owner". Search the staged changes, the
  commit message and the branch name for it before every commit and push;
  the git hooks also refuse a commit or push that holds it and CI checks
  every PR (`docs/releasing.md` → The owner's name); a refusal names only
  the place. Never bypass them with `--no-verify`. A "BLOCKED_OWNER_NAMES
  isn't set" refusal means the session predates the setting: say so, don't
  work around it. The PR attribution line credits the login only:
  `_Requested by @gitchgaming · [project thread](...)_`, under the marker
  comment line. `.claude/hooks/pr-attribution-guard.sh` blocks GitHub tool
  calls whose text has a bolded "Requested by" name.
- Railway deploys the `production` branch, which only the **Release** workflow
  (`.github/workflows/release.yml`: CI, a release commit adding
  `release.json`, tag `vX.Y.Z`, fast-forward `production`, GitHub Release) and **Rollback** workflow move. Never push to
  `production` by hand. Only release when the user asks.
- The container (`docker-start.sh`) runs `prepare-db` (picks the database;
  a pass-through outside staging), `backup-before-deploy` (production only;
  a failure only logs), `restore-from-backup` (only while the **Restore**
  workflow has set `RESTORE_BACKUP`; a failure only logs), `prisma migrate deploy`, then
  `grant-app-role`, then `deploy-commands`, then `deploy-emojis`, then the bot
  as the app user, which also starts the site on Railway's `PORT`. A failed command registration stops boot
  (Railway retries); a failed emoji upload only logs, since icons are cosmetic.
- Production is a separate Discord application from the dev bot, so the same
  token never runs in two places and neither clobbers the other's commands.
  The dev bot lives only in a private test server; keep it out of the raid guild.
- Staging is a Railway environment that deploys `main` (Wait for CI on) with
  the dev bot's token, `DISCORD_GUILD_ID` = the test server, `DEPLOY_LANES=1`,
  its own Postgres 18 service (private network only,
  `DATABASE_URL=${{Postgres.DATABASE_URL}}`) and its own backup bucket
  (`BACKUP_PREFIX=staging`; never production's credentials).
  It also takes ad hoc branch deploys (`npm run deploy:branch`): one service,
  two lanes, so they replace each other. The branch lane runs on
  `<staging database>_branch`, a fresh `CREATE DATABASE … TEMPLATE` copy of
  staging's per deploy (kept across a restart of the same deploy), so branch
  migrations never touch staging's (`apps/bot/src/lib/lanes.ts`,
  `docs/releasing.md` → Testing a branch on staging). A merge to `main`
  replaces a branch deploy.
- There's no local bot: all testing runs remotely (CI, and Claude cloud
  sessions), and branch deploys to staging are the only way to try a change
  live. When the user asks to deploy a branch to staging, that is permission
  to run `deploy:branch`, and later `deploy:staging` to put main back.
- Live since 2026-10-04 as `ready-check#2607` (production app; the dev bot is
  `ready-check#7940`). Railway: Hobby plan, Dockerfile build, volume at
  `/data` (attached 2026-10-10; before that the database lived on the
  container disk), `DATABASE_URL=file:/data/prod.db` (SQLite until the first
  release with Postgres, which needs a production Postgres first), one replica, no public
  domain. Railway's volume backups are Pro-only, so the bot uploads its own
  to a bucket in the production environment via the `BACKUP_*` variables
  (`docs/releasing.md` → Automatic backups); staging has its own. Backups are
  `pg_dump` archives encrypted with age to the public key in
  `backupRecipient.ts`; the private key is only in the owner's password
  manager and the `BACKUP_AGE_PRIVATE_KEY` secret of the `production` and
  `staging` GitHub Environments (limited to `main`, owner approval), so never
  ask for it, and never let it reach Railway or a log: the **Restore**
  workflow (`restore.yml`) re-encrypts the backup to a one-run key in Actions
  (`stage-restore.ts`) and hands the service only that. The repository and
  its Actions logs are public. Like any Railway mutation, only run a restore
  when the user asks.
- `railway ssh` can't run from a Claude cloud session (no SSH client, and
  project tokens can't register SSH keys). Nothing needs it any more:
  backups and restores run in the container itself (`docs/releasing.md` →
  Database backup and restore).
- Cloud sessions get the Railway CLI from the SessionStart hook, authenticated
  by `RAILWAY_TOKEN` (a project token for the production environment);
  `RAILWAY_STAGING_TOKEN` covers staging (`RAILWAY_TOKEN=$RAILWAY_STAGING_TOKEN
  railway status`). Claude may read status, deployments and logs freely, but
  must ask the user before any redeploy, restart, rollback, variable change or
  other mutation, in either environment. The exception: branch deploys they
  ask for (above).
- Production leaves `DISCORD_GUILD_ID` unset, so commands register globally
  (the bot may serve a second server). Dev sets it for instant updates.
- CI (`.github/workflows/ci.yml`) runs `prisma validate` and `tsc -b` on
  PRs and pushes to `main`, then type-checks the tests and runs `npm test`;
  a second job builds the Docker image and runs its boot steps up to the
  bot (database choice, migrations on a scratch database, loading the
  commands), and starts the site from the image to check its health check
  and security headers (and that neither test route answers), since cloud
  sessions can't run Docker. A third job, `e2e`, runs the browser tests. Railway's **Wait for CI** is on, so a
  `production` deploy waits for those checks to pass.
