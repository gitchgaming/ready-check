# ready-check

Discord bot for WoW raid attendance. A raid team is a Discord role; everyone with
the role is assumed to attend every raid unless they call out. See README.md for
the user-facing command reference.

## Stack and commands

Node 26 + TypeScript 7 (ESM, NodeNext) + discord.js v14 + Prisma 7 on Postgres 18
(`@prisma/adapter-pg` driver adapter) + Luxon. Postgres arrived in phase 0b-1
of the Forever raiding rework, with one baseline migration and no data carried
over from SQLite.

- `npm run deploy:branch` — the only way to try a change live (there's no
  local bot): type-check, test, then `railway up` this working
  tree to staging's branch lane (`-- --skip-checks` skips the checks);
  `npm run deploy:staging` puts `main` back; `npm run stop-staging` stops
  staging (either lane). All need `RAILWAY_STAGING_TOKEN`.
- `npm run typecheck:workspaces` — type-check (`tsc -b`, which also builds each
  workspace's `dist/`); run before every commit, with `npx tsc -p test` (the
  tests) and `npm test`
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

- `apps/bot/src/commands/` — `attendance` (call-outs; toggles with a date), `schedule`, `roster` (read-only; raider),
  `timezone` (a raider's own zone, core's `userSettings.ts`), `name` (a
  raider's per-team name, core's `raiderNames.ts`), `howitworks`
  (the guide, `buildHowItWorksMessage`), and
  `raidlead/` (officer): `index.ts` builds the command and routes by
  "group sub" key; `team.ts`, `nights.ts`, `raid.ts` hold the handlers.
- `apps/bot/src/interactions/` — `router.ts` (routes every interaction by command name
  or customId prefix; `index.ts` only sets up the client), then the select and
  button handlers. State lives in the customId:
  `attendance:btn:<teamId>:<raidId>` (public date buttons),
  `attendance:help:<teamId>` (Next Up's "How it works" select, value `guide`),
  `attendance:pub:<teamId>` (public "See more dates" select, value `more`;
  `roster:<raidId>` from posts drawn before its roster options were dropped),
  `attendance:cal:<teamId>:<offset>` (personal date select, value is a raid id),
  `attendance:ros:<teamId>:<raidId>` (personal view's per-day Roster button),
  `attendance:in:<teamId>:<raidId>[:t]` (`/attendance`'s Back in button; only
  ever switches back in, so a stale view can't call anyone out; `:t` redraws
  only that team, for a view narrowed by `team:`),
  `attendance:undo:<teamId>:<raidId>:<in|out>:<view>` (a confirmation's Undo;
  sets the named state, never toggles, then redraws `view`: `s` the Status
  reply, `a` `/attendance`, `t` `/attendance` for that team only,
  `c<offset>` `/schedule`),
  `mynav:<dir>:<teamId>:<offset>`,
  `teamdelete:<confirm|abort>:<teamId>`,
  `raidlead:cancel:<raidId>:<1|0>`, `raidlead:remove:<raidId>` (`raid add`'s
  Undo), `raidlead:readd:<teamId>:<unix seconds>` (a removed one-off, back
  without its call-outs) and `raidlead:att:<raidId>:<userId>:<out|in>`
  (officers' Undo buttons on `raid add`, `raid cancel`, `raid remove` and
  `/raidlead attendance`; each sets the named state, never toggles).
- npm workspaces (phase 0a of the Forever raiding rework). Bot code imports
  core by package name, a file at a time (`@ready-check/core/time.js`); core
  never imports the bot. Shared compiler options live in `tsconfig.base.json`,
  and the root `tsconfig.json` only references the workspaces. Tests and `tsx`
  scripts run core from `src/` (a Vitest alias; the `source` export
  condition), the built bot from `dist/`.
- `packages/core/` — `prisma/` (schema and migrations) and, in `src/`, `db.ts`,
  `scheduler.ts` (instance generation and paging), `roster.ts`, `pickers.ts`
  (all autocomplete), `access.ts`, `classes.ts` (class/type role names),
  `emojis.ts` (loads application emojis by name), `time.ts`, `weekdays.ts`,
  `userSettings.ts`, `raiderNames.ts`.
- The Forever raiding tables (C1 of the rework; nothing uses them yet) sit in
  `schema.prisma` beside today's six, which C4 drops: `Person`, `Session`,
  `Guild`, `GuildRole`, `GuildMember`, `Team`, `TeamMember` (one player's
  place on a team), `RosterCharacter` (one of their characters on it, main or
  alt), `Character`, `CharacterSpec`, `GuildCharacterNote`, `AuditLog`,
  `AuditText`. Rules Prisma can't express are hand-written SQL at the end of
  their migration (`20261223000000_forever_core`), each named in a `Rule`
  comment in the schema; the partial unique indexes use Prisma's
  `partialIndexes` preview feature, so `migrate dev` keeps them. Their rule
  tests are in `packages/core/test/integration/schema/`, and their factories
  (fixed UUIDs) in `test/forever.ts`.
- Access for the Forever model (C2) is core's `accessControl.ts`: one
  action table (`ACTION_RULES`), deny by default. `guildStanding` ranks a
  person in a guild (outsider, visitor, pending, member, officer, guild
  leader) from their `GuildMember` row, the guild's `GuildRole` mappings (only
  in the guild's own server) and a `MemberDirectory`, which the bot builds
  from its member cache (`apps/bot/src/lib/memberDirectory.ts`). While a
  server's cache isn't complete, only an actor's own-data actions pass. The
  server owner may only create guilds and map the guild leader role. Today's
  commands keep `access.ts`'s `isOfficer` until C4 replaces them. The access
  matrix test is in `packages/core/test/integration/access/`.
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
- `apps/bot/src/lib/` — `scheduler.ts` (re-exports core's, plus the hourly
  sync's re-render and the schedule message render), `embeds.ts`,
  `attendance.ts`, `lanes.ts` (staging's main/branch lane and database
  choice), `railway.ts` (staging CLI helper), `backup.ts` (encrypted `pg_dump`
  backups to a Railway bucket), `restore.ts` (a backup back, at boot, while
  the Restore workflow asks; once per run, refused after an hour),
  `stageRestore.ts` (the workflow's re-encryption to a one-run key), `postgres.ts` (database URLs and Postgres's
  client tools), `release.ts` (production's version, baked in at build
  from the release commit's `release.json`), `guilds.ts`.
- `apps/bot/src/prepare-db.ts` + `docker-start.sh` — the container boot; the
  other top-level `apps/bot/src/*.ts` files are the npm scripts' entry points.
- `assets/emojis/` — images uploaded as application emojis by `deploy-emojis`.
- `test/` — the shared test harness; each workspace's tests are in its own
  `test/` (see Testing).
- `branding/` — the app icon (PNG + SVG); upload it as each Discord app's icon.

## Decisions to keep

- Officers = guild owner or anyone with Manage Events. `/raidlead` uses that as
  its default member permission so Discord hides it from raiders; handlers and
  buttons re-check with `isOfficer` because admins can override visibility.
  Officers can view every team (`viewableTeams`, oldest first, their own
  teams first, so `/schedule` and `/roster` default to a team they're on).
  `/raidlead` subcommands (all but `team setup`, which takes the `role:` it
  creates the team from, and `attendance`, whose picker covers the raider's
  teams) take an optional `team:` picker last (Discord puts
  required options first). `pickTeam` (`raidlead/shared.ts`) uses the pick (an
  id, or a typed team name), else the server's only team, else the officer's
  only team, else asks: these commands change things, so it never guesses.
- Raider commands take at most a date and a team. The team comes from the
  user's roles; `/schedule` and `/roster` have an optional `team:` for raiders
  on several teams (and officers), while `/attendance` covers all their teams.
  `/timezone` and `/name` are the settings a raider keeps. Every reply to a raider is private.
- Every view labels its team with `teamDisplayName` (the team's name, else its
  role's name), as a small-caps "TEAM · LABEL" line (NEXT UP, SCHEDULE,
  ROSTER, YOUR SCHEDULE, YOUR ATTENDANCE); never a hard-coded "Raid".
  Confirmations use one wording everywhere: "❌ You're out for **<date>**." /
  "✅ You're back in for **<date>**.", the date as `raidTime`
  (`confirmation` in `embeds.ts`); an officer's change for someone else reads
  "❌ <@user> is out for **<date>**." (`officerAttendanceReply`). Every change a raider makes gets one
  privately, with an Undo button (the Status reply; a notice on top of
  `/attendance` and `/schedule`), so a misclick is one click to fix.
- Discord can't personalize a shared message, so the public schedule message
  never pages or shows per-viewer state. Personal views (`/schedule`) are
  ephemeral and carry their state in customIds. The public message has one
  button per visible date for one-click toggling, plus a select whose one
  option, **See more dates**, opens the personal view, where each day has a
  Roster button. (It used to list each Coming Up raid's roster too; those
  options were plain text in team time, so their times didn't match the
  timestamps beside them for anyone elsewhere.) The personal select
  lists every open raid (cap 25) with the viewer's status. Re-rendering the
  public message after each interaction resets its select.
- Class and raid-type roles are matched by role name (`classes.ts`), not
  configured per team. The roster counts each raider once, by type priority
  Tank > Healer > Damage (DPS, Wizards and Phys count as Damage). `Offtank` and
  `Offheals` roles mark a damage main's off-spec (`OFF_SPECS`); alone they mean Damage.
  The schedule counts raiders with no type role as Damage and lists class-less
  ones on an unlabelled last line; `/roster` without a date does the same.
- Icons are application emojis (owned by the bot, not a server), uploaded from
  `assets/emojis/` by `deploy-emojis` and looked up by name — IDs differ between the
  dev and production apps, so never hard-code them.
- Schedule messages use Components V2. The public one (design 9a) is two
  containers: **Next Up** (next raid: attendance bar, role summary, attending
  roster in Tanks/Healers/Damage sections (small-text headings, then one
  normal-size line per class with names as inline-code chips), Called Out block, one Status ⇄ button on its own line,
  then a "How it works" select (`attendance:help:<teamId>`) whose one option privately shows the `/howitworks` guide;
  accent = raid status) and
  **Coming Up** (one section per later raid with its own button, then the
  "See more dates" select). The personal view (`buildCalendarMessage`) is one
  container under a small-caps "TEAM · YOUR SCHEDULE" label, days between
  dividers: each day is Coming Up's line (`raidLine`) plus the viewer's own
  status and called-out chips, with a Roster button beside it (cancelled days
  are text only). Someone not on the roster gets it view-only, without the
  select. V2 caps a message at 40 components and 4,000 text characters, so
  at most `MAX_PUBLIC_DAYS` = 9 raids show: Next Up plus `displayCount` (the
  `coming-up` option, default 3, max `MAX_COMING_UP` = 8) — and class lines
  truncate with "…and N more". V2 text pings mentions, so these messages always
  send `allowedMentions: { parse: [] }`.
- `/attendance` (was `/callout`) is private. Without a date it's one container
  per team the user is on (`buildAttendanceMessage`): "TEAM · YOUR ATTENDANCE",
  "You're in for X of the next N raids", then each open raid they're called
  out of as Coming Up's line with a Back in button (capped by the 40-component
  limit, the rest pointed at `/schedule`). With a date it toggles and shows the
  same view under a confirmation. Its picker uses the schedule select's words
  (`PICK_TO_CALL_OUT` / `PICK_TO_COME_BACK`) after a dash, since autocomplete
  choices have no description. An optional `team:` (the user's own teams only;
  officers get no extra teams here) narrows both the view and the picker.
- There's no roster post any more: the schedule post shows the next raid's
  roster. `/roster` is read-only and private for everyone: with a date it's that
  raid's card (`buildRaidRosterCard`, Next Up minus the button); without one it's
  one team's whole roster in Next Up's sections (`buildTeamRosterCard`). Its
  date picker skips cancelled raids, which have no roster (as
  `/schedule`'s Roster buttons do). The bot sends no embeds; every
  view is a V2 container.
- Each team has a raid size, 20 or 25 (`raidSize`, the `size` option on
  `team setup`/`team settings`, default 25), with fixed role targets
  (`roleTargets` in `classes.ts`): Tanks need 2 / want 3, Healers 4 / 5,
  Damage wants the rest and needs 2 fewer. A role is 🟢 at its want, 🟡 at
  its need, 🔴 below, shown as in/want with a dot on every Next Up role. The
  raid's status (accent, Coming Up dot, bar color) is headcount only: 🟢 at
  the size, 🟡 up to 2 under, 🔴 more. The bar is 10 segments in that color,
  filled for raiders in out of the size, outlined (`seg_empty`) for open spots.
  Officer-set targets are a possible later step (`docs/future-features.md`).
- A cancelled raid stays in the Next Up spot until it closes (a few hours
  after its start), rather than promoting the next raid.
- Attendance rows exist only for call-outs (status "OUT"); attending = no row.
  Call-outs are only displayed/counted for current role holders.
- Raids are generated from weekly nights (`RaidSlot`, called "nights" in the
  UI) and upserted hourly. Never delete a generated raid — the sync recreates
  it. `cancelled` keeps it visible as 🚫 Cancelled; `raid cancel` toggles, for
  any raid. A one-off raid (`oneOff`, from `/raidlead raid add`) added by
  mistake can also be deleted with its call-outs by `raid remove`, whose
  picker lists only one-offs (`removeChoices`, `removeOneOff` in `raid.ts`);
  `raid add`'s Undo does the same.
  The exception is a team's final raid date (`finalRaidDate`, "yyyy-MM-dd" in
  team time, set or cleared with `team settings final-raid:`): the sync
  generates nothing after it (`scheduleCutoff`) and deletes open raids after it;
  closed raids stay as attendance history.
  Removing a weekly night (`nights remove`) is the other: its upcoming
  non-one-off raids go with it, since nothing would generate them again.
  Changing one's time (`nights edit`) moves those raids with their
  call-outs, so the sync matches them instead of adding new ones. A night
  never changes day: that's a remove and an add, by the user's choice.
- Changing a team's timezone never moves a raid: `changeTeamTimezone`
  (`scheduler.ts`) rewrites each weekly night to the same moment in the new
  zone, so the sync matches the raids it already made. Where the zones change
  clocks on different dates, those weeks' raids shift to the night's new time
  with their call-outs, and the final raid date moves later if its last raid
  would fall past it.
- Every date or time in message text is a Discord timestamp (`raidTime`
  in `time.ts`), so each viewer sees their own timezone: full (`F`, the only
  style with a weekday) where it has room, short (`s`, "10/14/26, 8:00 PM")
  wherever it would wrap on a phone beside a button (Coming Up, `/schedule`
  days, confirmations). The Next Up heading keeps the full style. Tapping a short one shows
  the full date. Plain text Discord shows as is (autocomplete choices, select
  options) can't follow the viewer, and Discord never tells a bot a user's
  timezone, so it uses the zone the viewer set with `/timezone` (`UserSetting`,
  `userTimezone`), else team time, always with the zone's short name
  (`formatRaidLabel`: `Tue, Oct 6 · 8:00 PM CDT`). The public message is
  shared, so it holds no plain-text times at all, and its Status note stays
  one line: the `/timezone` pointer goes under the private Status reply
  (`timezoneTip`), only for raiders who haven't set a zone. Weekly nights, which are rules, stay in
  team time with the zone's generic name (`Central Time`), plus their next raid
  in the viewer's zone if they set one.
  Never the server clock, which is UTC.
- Every date input is an autocomplete picker. Only `raid add` accepts free-typed
  dates (`parseTypedDate`); pickers for existing raids list real raids only.
  Start times (`nights add`/`edit`, `raid add`) are autocomplete too, in team
  time: `readTimes` (`time.ts`) reads `8pm`, `20:00` or `830`, a bare hour
  from 1 to 11 reads as evening first, and `timeChoices` names each reading
  with the team's zone (`8:00 PM Central Time`, value `20:00`). Officer
  confirmations show team time and a `<t:…>` timestamp.
- A raider's name is their Discord display name unless a name is set for
  that team (`RaiderName`, by the raider with `/name`, which covers all their
  teams without `team:`, or by an officer with `/raidlead name`; last change
  wins). `fetchRosterMembers` applies it as a prototype copy of the cached
  member with its own `displayName`, so every view uses it and the cache
  never changes. Max 32 characters, Discord's nickname limit. This is the
  first step of `docs/future-features.md` → Registered characters.
- Role membership comes from the member cache (warmed once at startup, kept
  current by member events). Never `guild.members.fetch()` per render — it hits
  Discord's gateway rate limit. Member events trigger a debounced refresh of
  schedule messages.

## Gotchas

- Claude Code cloud sessions start on Node 22. `.claude/hooks/session-start.sh`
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

- `unit/` — pure tests, no database. Core: pickers, recurrence (including
  DST), classes, time, access, roster membership. Bot: emojis, message
  builders (with snapshots), and
  `discordLimits.test.ts`, which pins Discord's hard limits (40 components and
  4,000 text characters per V2 message, select/choice/customId lengths, command
  definitions) at worst-case rosters.
- `integration/` — real Postgres. `test/globalSetup.ts` migrates a template
  database once per run; `test/databasePerFile.ts` (a setup file) gives each
  test file its own copy and drops it after, so files run in parallel and
  never see each other's rows. Bot: scheduler, attendance, buttons/selects,
  every command, the router. Core: the harness's own isolation check.
- The harness in `test/`: `world.ts` resets the DB and freezes the clock at
  Tue 2026-10-06 12:00Z; `fixtures.ts` builds plain Prisma-shaped rows;
  `db.ts` has `resetDb` and factories; `discord.ts` has minimal discord.js
  fakes (guild, members, channel, client, interactions) that record replies,
  updates, autocomplete responses and posted/edited messages for assertions.
- Fake only `Date` (`vi.useFakeTimers({ toFake: ["Date"] })`) so Prisma's timers work.
- Snapshot changes from an intended layout change: review the diff, then
  `npx vitest run -u`.
- A bug a test uncovers gets fixed in its own commit; a test for an undecided
  behaviour can sit as `it.fails` with a `// BUG:` note until it's decided.

## Pending work

- `docs/future-features.md`: ideas and open questions to pick up later (officer-set
  role targets, image size). Add new ones
  there; remove them once built.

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
- Never put the owner's name in anything on GitHub (PR titles, bodies,
  comments, reviews, commits), even when an attribution template supplies
  it. The PR attribution line credits the login only:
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
  as the app user. A failed command registration stops boot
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
  commands), since cloud sessions can't run Docker. Railway's **Wait for CI** is on, so a
  `production` deploy waits for those checks to pass.
