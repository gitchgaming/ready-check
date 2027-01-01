# ready-check

Discord bot and website for WoW raid rosters and attendance,
being rebuilt for Forever raiding: guilds with officer and guild leader
roles, teams of Raiders, Trials and Free Lancers, and each player's
characters, mains and alts.

**Status:** the rework is in phase 0. Today's raid commands (`/attendance`,
`/schedule`, `/roster`, `/timezone`, `/name`, `/howitworks`, `/raidlead`)
and the schedule post were removed so the new model starts clean, so the
bot in `main` has only `/site`, `/join` (ask to join a guild) and
`/raidlead join-post` until phase 2 rebuilds the rest. Buttons on old
posts reply privately that the view was retired. Production keeps its last
release, which still has them, until a new release ships. The website
(phase 0c) runs in the bot's own process; so far it has a front page and
Discord sign-in, and only its owner and officers will get in (D4).

## Development

There's no local bot. All testing runs remotely: CI on every pull request,
and Claude cloud sessions (or a GitHub Codespace, from the repo's
`.devcontainer`) for type-checks and tests. To try a change live, deploy its
branch to staging.

1. Install: `npm install` (Node 26; it also generates the Prisma client and
   fetches a Postgres for the tests).
2. Type-check and test: `npm run typecheck:workspaces`, `npx tsc -p test`
   and `npm test` (Vitest; `npm run test:coverage` for coverage). The tests
   start and stop their own Postgres; set `TEST_DATABASE_URL` to use another.
3. After a schema change, create its migration against a scratch Postgres
   (`DATABASE_URL` in `.env`, from `.env.example`):
   `npx prisma migrate dev --name <change>`.
   This adds a folder under `packages/core/prisma/migrations/`, which **must
   be committed**: every environment applies the migrations on boot.
4. Look at the site: `npm run build`, then `PORT=4100 node apps/web/dist/main.js`
   serves it alone, without Discord, at http://localhost:4100.
5. Try it live: `npm run deploy:branch` (see `docs/releasing.md` → Testing a
   branch on staging); `npm run deploy:staging` puts `main` back.

If old or duplicate commands linger in Discord after a reload, they may have
been registered globally at some point. `npm run clear-global-commands` lists
and removes all global commands. Production uses global commands, so if your
test and production bots share one Discord application, run
`npm run deploy-commands` without `DISCORD_GUILD_ID` afterward to restore them.

## Creating the Discord application

1. https://discord.com/developers/applications → **New Application**.
2. **Bot** tab → Reset Token, copy it into `.env` as `DISCORD_TOKEN`. Turn on
   the **Server Members Intent** (the bot needs it to check role membership).
3. **OAuth2 → General** → copy the **Client ID** into `.env` as
   `DISCORD_CLIENT_ID`.
4. **OAuth2 → URL Generator** → scopes: `bot` and `applications.commands`.
   Bot permissions: `Send Messages`, `Read Message History`, `Embed Links`
   (the lineup posts are embeds).
   Open the generated URL to invite the bot to your server.
5. **Installation** → set **Install Link** to **None**, then **Bot** → turn
   off **Public Bot**, so only you can add the bot to a server. A server's
   owner gets into the site's setup, so nobody else may add it to theirs.

## Deploying (Railway)

Releases are cut by the **Release** GitHub Actions workflow, which tags
`main` and moves the `production` branch that Railway deploys. See
[docs/releasing.md](docs/releasing.md) for the branching model, releases, and
rollbacks. First-time setup:

1. New Railway project → **Deploy from GitHub repo** → pick this repo. It
   will build from the `Dockerfile` automatically.
2. Add a **Postgres** database (**+ New → Database → PostgreSQL**), private
   network only.
3. Set environment variables: `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`,
   `DATABASE_URL=${{Postgres.DATABASE_URL}}` (the private-network URL) and
   `APP_DATABASE_URL`, the bot's own limited database user
   (`docs/releasing.md` → Database users). Leave `DISCORD_GUILD_ID` unset, so
   commands register globally.
4. Deploy. On every boot the container applies the committed migrations
   (`prisma migrate deploy`), grants the bot's database user its rights
   (`grant-app-role`), registers the slash commands
   (`deploy-commands`) and syncs the icons (`deploy-emojis`) before starting
   the bot, so command changes go live with the deploy. The bot's process
   also serves the site on Railway's `PORT`; it's reachable only once the
   service has a public address (**Settings → Networking → Generate
   Domain**), which then goes in `SITE_URL`. Only the owners, guild
   leaders and officers of the servers in `ALLOWED_SERVER_IDS` can get in
   (`docs/releasing.md` → Setting up sign-in).

## Notes

- Everything lives in one Postgres database per environment.
- Every date and time in a message is a Discord timestamp, so each person sees
  it in their own timezone.
