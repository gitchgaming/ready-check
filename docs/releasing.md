# Branching and releases

ready-check uses **trunk-based development** (GitHub Flow) with **tagged,
semantically versioned releases**. There is no `develop` branch.

```
feature branch ──(npm run deploy:branch, ad hoc)──▶ staging bot, branch lane
      │
      └──PR──▶ main ──(auto)──▶ staging bot, main lane (test server)
                 │
                 └─ Release workflow: tag vX.Y.Z ──▶ production ──▶ Railway (raid guild)
```

## The manual flow, start to finish

1. **Try the branch on staging.** Run `npm run deploy:branch`. Wait for the bot's status to read
   `🧪 <branch> @ <commit>` and test in the test server
   ([details](#testing-a-branch-on-staging)).
2. **Put staging back on main.** Merging the PR does it; if you abandon the
   branch, run `npm run deploy:staging`. Either way, wait for the status to
   read `🌿 main @ <commit>`.
3. **Check main on staging.** Once the merge is live there, give it a quick
   look in the test server. This is the code a release ships.
4. **Release to production** following [Releasing](#releasing): the checks
   before, the workflow, then the checks after.

## Branches

| Branch | What it is | Who moves it |
| --- | --- | --- |
| `main` | The trunk. Always type-checks and always deployable. Deploys to staging. | PR merges |
| short-lived branches (`feat/…`, `fix/…`, `claude/…`) | One change each, merged within days. | You |
| `production` | A pointer to the release that is live. Never committed to. | The Release and Rollback workflows only |

Every change goes through a pull request into `main`. CI (`.github/workflows/ci.yml`)
runs `prisma validate`, the type-checks and the tests on the PR, and builds
the Docker image and runs its boot steps. Squash-merge so each PR is
one commit on `main`; the PR title becomes the commit message and the release note.

## Environments

- **Staging** — a Railway environment that tracks `main`, so every merge is live
  in the private test server within minutes. It runs the dev Discord app
  (`ready-check#7940`) with `DISCORD_GUILD_ID` set to the test server, and its
  own Postgres database (`DATABASE_URL`, `DEPLOY_LANES=1`).
  Staging also takes ad hoc **branch deploys** (below).
  The bot's process also serves the website (phase 0c) on Railway's `PORT`.
  Until a service has a public address (Settings → Networking → Generate
  Domain) nothing reaches it; once it does, set `SITE_URL` to that address
  (`https://…`, no path), which sign-in's redirect is built from. A site
  that can't start only logs, and the bot carries on, so leave Railway's
  health check off: one on `/health` would fail the whole deploy, bot
  included, whenever the site can't start. Don't generate production's
  address yet: that waits for the choice between a free Railway address
  and your own domain.
  Sign-in needs its own setup in each environment (below).
- **Production** — the Railway environment that tracks `production`, in the raid
  guild. Only a release changes it.

The staging scripts need `RAILWAY_STAGING_TOKEN` (a Railway project token for
staging) in `.env` or the environment. `STAGING_SERVICE` overrides the
service name if it isn't `ready-check`.

There's no local bot: all testing runs remotely, in CI and Claude cloud
sessions, and a branch deploy to staging is the way to try a change live.

### Setting up sign-in

Each environment signs in through its own Discord app: staging through the
dev bot (`ready-check#7940`), production through the production bot
(`ready-check#2607`). Do production only after D3 and D4 (rate limits, the
origin check and the allowlist) have shipped.

1. Give the service a public address: in Railway, open the environment's
   service → **Settings** → **Networking** → **Generate Domain**. Copy the
   address, such as `https://ready-check-staging.up.railway.app`.
2. Set the service's `SITE_URL` variable to that address, with no path or
   trailing slash.
3. In the [Discord Developer Portal](https://discord.com/developers/applications),
   open that environment's app → **OAuth2** → **Redirects** → **Add
   Redirect**, and enter the address followed by `/auth/callback`, such as
   `https://ready-check-staging.up.railway.app/auth/callback`. Save.
4. On the same page, under **Client Secret**, press **Reset Secret** and copy
   it. Discord shows the secret only right after a reset, and a reset stops
   the old one working wherever it was used.
5. In Railway, add the variable `DISCORD_CLIENT_SECRET` with that value and
   seal it (the variable's ⋮ menu → **Seal**). Paste it only there: never
   into a chat, an issue or a file.
6. Check that `DISCORD_CLIENT_ID` is that same app's client id (OAuth2 →
   Client ID).
7. Set `ALLOWED_SERVER_IDS` to the servers whose owners, guild leaders and
   officers may use the site (staging: the test server; production: the raid
   guild's server), separated by commas. Unset, nobody gets in. In Discord,
   with Developer Mode on (User Settings → Advanced), right-click the server
   → **Copy Server ID**. Then let the service redeploy.

At boot the bot logs a warning when sign-in is off (naming the missing
variable), when Discord's app doesn't list the redirect, when
`DISCORD_CLIENT_ID` belongs to another app, when `ALLOWED_SERVER_IDS` is
empty or malformed, or when it lists a server the bot isn't in. Sign in from the site's front
page, sign out, and sign in again. The second time, Discord shouldn't ask
again.

`SITE_URL` must stay the address people use: the site refuses every change
(sign-out included) from any other origin, and without `SITE_URL` it refuses
them all (the bot warns at boot). When the address changes, such as a custom
domain, change `SITE_URL` and Discord's redirect together.

The rate limits count the last `X-Forwarded-For` entry, which Railway's
edge appends: the client's address. Railway doesn't document it, so it was
checked on staging on 2026-12-24, without logging any address: sign-in
requests with a made-up `X-Forwarded-For` were still refused once the
sender's own limit was spent (so a visitor can't fake a fresh address), and
requests from the few IPv4 egress addresses of a Claude cloud session's
proxy each got their own 20 (so visitors
don't share one limit). Check again if Railway's edge changes, or before
putting another proxy (such as a CDN) in front of the site.
The addresses tested were IPv4; grouping IPv6 visitors by their /64 is
covered by the unit tests only, so try once from an IPv6 network when it's
handy.

Before production's first release with the site:

- Check the database's locale: `SHOW lc_ctype;` in the Postgres service's
  query tab in Railway. Guild names are unique ignoring capitals, which core
  checks itself; the `guild_name_ci` index only catches two creates racing,
  and its `lower()` folds accented capitals only under a UTF-8 locale (under
  `C`, only ASCII). Either way works, but write down which it is.
- Give production its `APP_DATABASE_URL` as a sealed variable (Database
  users, below); boot stops without it.
- Set `ALLOWED_SERVER_IDS`, `SITE_URL` and sign-in's variables as for
  staging (steps above).

### Testing a branch on staging

Staging is one Railway service that runs in one of two **lanes**, and a
service has one active deployment, so the lanes can never run at once:

| Lane | Deployed by | Database |
| --- | --- | --- |
| main | a merge to `main`, or `npm run deploy:staging` | staging's Postgres database (`DATABASE_URL`) |
| branch | `npm run deploy:branch` (any working tree, uncommitted changes included) | `<that database>_branch` on the same server, a fresh copy of staging's |

1. On your branch, `npm run deploy:branch`. It type-checks, runs the tests
   (`-- --skip-checks` skips them; `railway up` bypasses Wait for CI), then
   uploads the tree. The bot's status shows `🧪 <branch> @ <commit>` once it's
   live (`🌿 main @ <commit>` on the main lane).
2. Test in the test server. The branch starts from staging's data, and it's
   the same Discord app, so its commands replace staging's while it runs.
3. Fix and redeploy as often as needed. Each new deploy recopies staging's
   database, so test data from the previous deploy is gone; a restart of the
   same deploy keeps it (the branch database's comment holds the deployment id).
4. Merge the PR (the merge puts staging back on main), or abandon the branch
   and run `npm run deploy:staging`.

Branch migrations only ever run on the copy, so editing or squashing them
mid-branch is safe, and staging's database only sees migrations that reached
`main`. The copy is `CREATE DATABASE … TEMPLATE`, run from the server's
`postgres` database: it only reads staging's database, but needs it to have no
other sessions, so the boot waits up to a minute for the previous deployment
to let go, and starts the branch empty if it doesn't. It also starts empty
when staging has a migration the branch lacks (the branch is behind `main`);
merge `main` in to test with staging's data. Changes made on the branch lane
are discarded when main comes back, and main registers its own commands
again.

How the container picks the lane (`apps/bot/src/lib/lanes.ts`, run by `docker-start.sh`
before migrations): `deploy:branch` uploads a `deploy-info.json` marker; the
main lane needs a GitHub deploy of `main` (`RAILWAY_GIT_BRANCH=main`) and no
marker, and anything else runs on the copy, so a misdetection can only cost
test data. Production doesn't set `DEPLOY_LANES` and always uses its
`DATABASE_URL`. Boot logs show database URLs with the password hidden.

Migrations don't roll back. Before rolling back past a release that added a
migration, check that the older code works with the newer schema.

### Starting staging from nothing

To try setting up a guild from scratch, set `WIPE_STAGING_DATA` on staging's
`ready-check` service to a new value (a date will do) and deploy either lane.
At boot, before anything else, `prepare-db` drops staging's database and the
branch lane's copy and creates staging's empty (`wipeStagingOnce` in
`apps/bot/src/lib/lanes.ts`); migrations then build it up again. The value is
kept as the database's comment, so a restart or later deploy with the same
value never wipes again; leave it set or remove it. It refuses to start
anywhere but staging with lanes on. Earlier backups stay in staging's bucket.
Discord isn't touched: old bot posts stay in the test server's channels.

To keep a setup done by hand on the branch lane, set `KEEP_BRANCH_DATA=1` on
the same service: branch deploys then keep `<staging database>_branch` as it
is (only new migrations apply) instead of copying staging's again. A branch
that lacks a migration that database already has stops at boot rather than
lose it; merge `main` into the branch, or unset the setting for a fresh copy.
A deploy of `main` still runs on staging's own database.

### Ghost test raiders (staging only)

Ghosts are pretend players for trying views at full size (C6,
`packages/core/src/ghosts.ts`). Staging sets `GHOSTS_ENABLED=1`; production
never does. They work only when all three hold:

- `GHOSTS_ENABLED=1`,
- `RAILWAY_ENVIRONMENT_NAME=staging` (Railway sets it),
- the image isn't a release build: the Dockerfile writes `deploy/no-ghosts`
  when the checkout has `release.json`, which only release commits on
  `production` have, and no variable can lift that.

Boot refuses to start when `GHOSTS_ENABLED` is set on a release build or
outside staging, and, outside staging, when the database holds any ghost
(`Person.isTest`). CI builds a release image and checks the lock.

In the test server, `/ghosts setup leader-role:` (server owner, once) adds
a "Test Team" to the server's guild (its oldest, the one every `/ghosts`
command uses) when it has no team, or makes a "Test Guild" with that team
when the server has none. The role, one you hold, is mapped as guild leader
on a new guild, or on an existing one only if you can't manage its teams
yet. Then `/ghosts add preset:` (up to 50 at a time, the same `seed:` gives
the same names), `/ghosts list` and `/ghosts remove`.

`/ghosts seed guild:` (E5, officers) fills a guild with the realistic pool
from `packages/core/src/seedPool.ts`: 62 ghosts with past dates, 42 places
on a "Main Raid" and 13 on an "Alt Raid" (made if missing), 4 approved with
no team, one withdrawn, one declined, and 6 who ask to join through the
normal path, so only those 6 post in the officer channel and nobody is
DMed. Running it again adds nothing. `/ghosts remove` with no team also
removes the teams the seed made, unless a real person was ever placed on
one. The browser tests' world gets the same people as ordinary members. Ghosts are never
mentioned, pinged or messaged, and a removed ghost is forgotten like a real
"forget me".

`/ghosts scenario name:` (officers) sets the server's guild up for one manual
test at a time (core's `scenarios.ts`; the list is `SCENARIOS`). Each load
first clears the last: it forgets every ghost in the guild (as `/ghosts
remove` does) and removes the nights an earlier scenario made (each carries a
`scenario.night` audit row). Then it seeds the pool above without the 6 who
ask, so nothing posts in the officer channel, and makes its own one-off night
with three titled raids (Main group: Hyjal Summit, Team A and Team B: Barrow
Deeps) on the team the seed filled. Past the team's own nights, a coming night
moves a day at a time and one under way moves earlier by quarter hours; if
none is free, it clears what it made and loads nothing. Call-outs, sign-ups,
bringing in and lineups go through core's own functions, with ghosts only;
only a night that has already started is written as if added the day before,
with its call-outs dated before the start. Clear removes the scenario's own
raids wherever they are now and raids added straight to its nights; a raid
moved onto one from the team's own nights stays, with No night yet. The
guild, its settings, weekly nights, other raids and real people stay as they
are (with several teams on, a team the seed made that only ever held ghosts
goes, as with `/ghosts remove`). `name: Clear` takes the scenario away without
loading another.
The reply names the night and links to its Lineup and Night pages.

To try both sides of a workflow from one Discord account (officers of a
guild in the server):

- `/ghosts be` makes you a new ghost visitor, with no characters and no
  guild; `/ghosts be ghost:` picks a ghost already in one of the server's
  guilds. From then on `/join`, its buttons and every other command treat
  you as that ghost (`apps/bot/src/lib/people.ts`), while `/ghosts` itself
  still knows it's you. `/ghosts be-me`, or any deploy or restart, makes you
  yourself again (the choice lives only in memory). Every private reply
  ends with "👻 Acting as …" meanwhile. Choosing a ghost is audited as
  `ghosts.actAs`, by you, naming the ghost; what the ghost then does is
  audited as the ghost. The site is never affected. A new visitor shows in
  the `ghost:` picker once it has asked to join, and `/ghosts remove` (no
  team) forgets the ones that never did.
- `/ghosts ask count:` has new ghosts ask to join a guild through `/join`'s
  own rules (a character each, some Freelancers, some notes), so there are
  requests to review as an officer.

The characters migration (`20261224020000_characters`, E1) deletes every
ghost's characters, since SQL can't compute their name keys. After it reaches
staging, run `/ghosts remove` then `/ghosts add` to rebuild the pool; ghosts
made from then on follow the same name rules and claims as everyone's.

Staging's site also has a read-only `/roster` page (E2), showing every team
you may see with its places and characters, and, for officers, who is
waiting to join (E3); it answers 404 anywhere else.

## Database users

The bot connects to Postgres as an app user, `ready_check_app`, that can read
and write every table but only add to and read the audit tables (`AuditLog`,
`AuditText`): Postgres itself refuses to change, delete or truncate their
rows. Railway's own user stays the owner, which runs migrations, restores and
the grant step.

Each environment needs one variable, `APP_DATABASE_URL`: the same Postgres
with the app user's name and a password of its own, for example
`postgresql://ready_check_app:<password>@${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}`.
Generate the password once (`openssl rand -hex 24`) and keep it only in that
variable. At every start, after migrations, `grant-app-role` (as the owner)
creates the user or updates its password, grants it the database the boot
chose (staging's branch copy included) and prints the app user's URL; the bot
then starts with that URL and without the owner's address. So a new table, a
restore or a branch copy is always granted, and nothing else needs setting up.

Without `APP_DATABASE_URL` boot stops, rather than quietly running as the
owner. `ALLOW_OWNER_DATABASE=1` is the escape hatch: the bot then runs as the
owner, and the boot log says so (`Database user: the owner`). Either way the
log names the user the bot connects as. The bot's service should hold no
other copy of the owner's credentials (`PGPASSWORD`, `PGUSER`,
`DATABASE_PUBLIC_URL`), or unsetting `DATABASE_URL` wouldn't keep them from
it.

## Database backup and restore

Each environment's database is a Postgres 18 service on Railway's private
network (no public address), so nothing outside Railway can connect to it.
Backups and restores both run inside the bot's own container.

### Automatic backups

Railway's own volume backups are Pro-only, so the bot backs itself up to a
Railway bucket (`apps/bot/src/lib/backup.ts`). Each backup is a `pg_dump`
custom-format archive (compressed; `pg_dump` reads one consistent snapshot
while the bot keeps writing), encrypted with [age](https://age-encryption.org)
before it leaves the container, named `….dump.age`:

- **Before every deploy's migrations** (`apps/bot/src/backup-before-deploy.ts`, run by
  `docker-start.sh`): `prod/deploys/<UTC time>.dump.age`, one per deploy, never
  overwritten. This is the copy to restore after a bad migration.
- **On every boot, then daily** (`apps/bot/src/index.ts`): `prod/daily/<weekday>.dump.age`
  and `prod/monthly/<MM>.dump.age`. Names repeat, so the bucket holds the last 7
  days and the latest copy of each of the last 12 months.

Times and weekdays are UTC. Uploads log `Database backed up to …`; a failure
logs and the bot carries on (boot included).

**The backup key.** Backups are encrypted to the public half of an age key
pair (a post-quantum one), committed in `apps/bot/src/lib/backupRecipient.ts`.
The bot can make backups but can't open them, so a leaked bucket credential
or a broken-into bot exposes nothing. The private half (`AGE-SECRET-KEY-…`)
lives in the owner's password manager and in the `BACKUP_AGE_PRIVATE_KEY`
GitHub Actions secret, which only the Restore workflow reads. Lose both and
the backups can't be opened by anyone. To change keys: make a new pair
(`age-keygen`), replace the recipient and the secret in one change, and keep
the old private key for as long as its backups matter.

**Setup**, once per environment: create a bucket (**+ New → Bucket**), then add
these to the `ready-check` service as references to the bucket's variables:
`BACKUP_BUCKET=${{<bucket>.BUCKET}}`, and likewise `ENDPOINT`,
`ACCESS_KEY_ID` and `SECRET_ACCESS_KEY` (`railway variable set ...
--skip-deploys` avoids a redeploy). Leave `BACKUP_REGION` unset or `auto`:
the bucket's `REGION` is its location (`sjc`), not the signing region its
credentials use. Optional `BACKUP_PREFIX` changes the `prod/` folder.
Production's bucket is `ready-check-backups` (set up 2026-10-10). Staging has
its own bucket in the staging environment, with `BACKUP_PREFIX=staging`, so
staging backs itself up too and the Restore workflow can be tried there.
Never give staging production's bucket credentials: with one backup key for
both environments, separate buckets are what keep production's data out of
staging.

Cloud sessions can't reach the bucket (the network policy blocks it), but
`railway bucket info -b ready-check-backups` shows its object count, and the
boot log shows each upload.

### Restoring a backup

Run the **Restore** workflow (GitHub → Actions → Restore → Run workflow), then
approve it when GitHub asks (its secrets sit in a protected Environment):

- **environment**: production or staging.
- **backup**: the backup's name in the bucket, e.g. `prod/daily/tue.dump.age`
  (boot logs name each upload). Only this environment's folder is accepted.
- **target**: `scratch` (the default) restores into `<database>_restore`
  beside the live database and leaves the live one alone: the way to check
  that a backup opens and holds what it should, or to look at old data.
  `live` replaces the live database, and only runs with **confirm** set to
  `replace live database`.

What happens:

1. **In Actions**, the only place the long-term private key is used
   (`apps/bot/src/stage-restore.ts`): the backup is downloaded, decrypted,
   re-encrypted to a key made for this one run, and uploaded as
   `prod/restore/<run id>.dump.age`. A leak on Railway during a restore can
   then expose only that one copy, never the other backups.
2. **On Railway**: the database is private, so the workflow can't reach it.
   It sets two temporary variables on the service, `RESTORE_BACKUP`
   (`<target>:<copy>:<run id>:<unix time>`) and `RESTORE_AGE_IDENTITY` (the
   one-run key), which starts a deployment. That boot (`docker-start.sh`)
   backs the live database up as usual, then restores
   (`apps/bot/src/restore-from-backup.ts`, `lib/restore.ts`) before
   migrations, and unsets both variables before anything else runs. The
   restore loads the dump in **one transaction** (the public schema dropped
   and recreated, then the dump), so a restore that fails partway leaves the
   database exactly as it was. It logs `Restore finished: … (rows: <table>
   <count>, …)`, or `Restore failed at the <step> step` with the details on
   the next line, which the workflow doesn't copy: Actions logs are public,
   and a database error can quote rows.
3. **Clean-up**, whatever happened: the workflow deletes the one-run copy and
   both variables and redeploys, so no key stays on the service.

A request is refused once its run has restored (each database's comment
lists the last 20 Restore runs that restored into it) or once it's over an
hour old, so a later redeploy or rollback that brings the variables back can
never restore an old backup over newer data. After a live restore,
`prisma migrate deploy` brings the restored copy up to the current schema, as
on any boot. Anything written after the backup was taken is lost, though the
pre-restore backup (`prod/deploys/…`) still has it. A scratch database stays
until the next scratch restore replaces it; nothing reads it.

**On staging**, switch the service's **Wait for CI** off (and deploy that
change) before a restore, and back on after. Staging deploys `main`'s latest
commit, and the Restore run is a check on that same commit, so with Wait for
CI on, the restore deployment waits for the run while the run waits for the
deployment. Production deploys a release commit that isn't on `main`, so it
never hits this. Staging's first restore (2026-12-23, run 51232449509)
restored `staging/daily/wed.dump.age` into `railway_restore` this way.

**Setup**, once. The repository is public, so the workflow's secrets live in
GitHub **Environments** (Settings → Environments), one per Railway
environment, named `production` and `staging`. Each has:

- Deployment branches: `main` only, so a workflow changed on another branch
  can't read them. Required reviewers: the owner, so every run waits for
  approval.
- Secrets: `RAILWAY_TOKEN` (a project token for that Railway environment:
  Railway → project settings → Tokens), `BACKUP_AGE_PRIVATE_KEY`, and the
  bucket's `BACKUP_BUCKET`, `BACKUP_ENDPOINT`, `BACKUP_ACCESS_KEY_ID` and
  `BACKUP_SECRET_ACCESS_KEY` (the same values the service has).
- Optional variable `BACKUP_PREFIX`, if the service sets one (default `prod`).

Backups are kept for up to 12 months (the monthly copies), including data of
raiders who have since left or been anonymized; the website's privacy page
should say so.

### By hand

To open a backup on your own machine (for example to inspect it with
`pg_restore --list`), download it with any S3 client and the bucket's
credentials (Railway → the bucket → Credentials), then decrypt it with the
private key:

```bash
aws s3 cp s3://<bucket>/prod/daily/tue.dump.age . --endpoint-url <endpoint>
age -d -i <file holding the AGE-SECRET-KEY line> tue.dump.age > tue.dump
pg_restore --list tue.dump
```

Delete the key file and the decrypted dump afterwards. `railway ssh` isn't
needed for any of this, and Claude cloud sessions can't use it anyway (no SSH
client, and project tokens can't register SSH keys).

## Servers the bot is in

Anyone with the production bot's invite link can add it to their server. The
bot logs its server list at boot and daily (`Servers (N):`, one line per
server with its member count and join date), and a line whenever it joins or
leaves one (`Joined server …`, `Left server …`). A weekly Claude Code routine
reads production's logs with `railway logs -s ready-check` and reports any
server that joined in the last week.

## The owner's name

The owner's name never goes in anything that reaches GitHub: code, comments,
tests, docs, file names, branch names, commit messages, commit authors and
committers, PR titles and descriptions. Write "the owner" instead; the PR
attribution line credits the login (`@gitchgaming`), which the checks allow.
The checks all run `tools/name-guard/name-guard.mjs`, and none stores the
name: they read it from a private setting, `BLOCKED_OWNER_NAMES`. A match
reports only its place ("src/a.ts line 12", "commit message line 3", "branch
name", "PR title"), and everything the checker prints is masked first, so a
name inside a path or a git error shows as `‹name›`. With each refusal it
prints the fix for that kind of place.

`BLOCKED_OWNER_NAMES` is a list separated by commas: the first name, the
surname, and any other spelling or nickname to block, each at least 3
letters. Matching ignores case, accents and invisible characters and looks
inside words (so an email address is caught too; the allowed login only counts as a
whole word), which is why entries
should be full names: a short one, such as the first three letters, would
also match ordinary words.

- **Before it leaves a session**: the git hooks in `.githooks/` refuse a
  commit whose staged changes, file names, message, branch name or author
  and committer hold it (`pre-commit`, `commit-msg`), and a push whose
  commits or branch do (`pre-push`, which also catches a commit made with
  `--no-verify`, and a merge's own changes). Cloud sessions install them: the
  environment's setup script runs `.claude/hooks/session-start.sh`, which
  sets `core.hooksPath`. Where repo hooks load, Claude's GitHub tools are
  checked too (`pr-attribution-guard.sh`), but only what the call itself
  carries.
- **On GitHub**: the **Owner's name** workflow (`name-guard.yml`, job
  `owner-name`) checks every commit in a PR (even one a later commit undid,
  since GitHub keeps them), its branch, title and description, and runs
  again when the title or description is edited. It runs on
  `pull_request` (`pull_request_target` runs failed to start here) and
  always runs main's copy of the checker, read out of git at the PR's base;
  the PR's commits are only read with git. The workflow file itself is the
  PR's, so someone with push access could change it, but they could reach
  the secret through any workflow anyway. A fork's PR never gets the secret
  and always fails the check with a fixed message (never skipped, since a
  skipped required check counts as passing). The names come
  from the `BLOCKED_OWNER_NAMES` repository secret, which Actions hides in
  logs.

Fixes, by place: a file line, edit it; a file name, `git mv`; the branch,
`git branch -m`; the author or committer, fix `git config user.name` and
`user.email`, then `git commit --amend --reset-author --no-edit`; a commit
already made, `git commit --amend` (the last one) or `git reset --soft <the
last clean commit>` and commit again; a PR title or description, edit it on
GitHub. Once a commit is in a PR, GitHub keeps it even after a fix: push
clean commits to a new branch, open a new PR and close the old one. Never
use `--no-verify`.

Without the setting, every check refuses everything with a message saying
so, rather than passing quietly. A session started before the variable was
added doesn't see it: start a new one. To set them up (the owner enters the
values; never paste them into a chat, an issue or a commit):

1. Claude environment: Claude Code → the project's settings → Cloud
   environment → the gear beside **Ready Check Dev** → Environment
   variables → add `BLOCKED_OWNER_NAMES=<first name>,<surname>,<other
   spellings>` → Save. New sessions get it.
2. GitHub secret: <https://github.com/gitchgaming/ready-check/settings/secrets/actions/new>
   → Name `BLOCKED_OWNER_NAMES`, Secret the same list → Add secret.

To make the workflow block merging, add its `owner-name` status check to
`main`'s ruleset.

## GitHub and Railway settings

Set these once in the web UIs (they aren't stored in the repo):

- **GitHub → Settings → Rules → Rulesets**, for `main`: require a pull request
  and the `check` status check (from CI); block force pushes and deletion. For
  `production`: block deletion.
- **GitHub → Settings → Actions → General → Workflow permissions**: leave the
  default (read-only). The Release and Rollback jobs request
  `contents: write` themselves to push the tag and `production`.
- **GitHub → Settings → General → Pull Requests**: allow squash merging only,
  and turn on "Automatically delete head branches".
- **Railway → production service → Settings**: branch `production`, **Wait for
  CI** on.
- **Railway → staging environment**: branch `main`, **Wait for CI** on, a
  Postgres 18 service (private network only), its own backup bucket, and on
  the `ready-check` service the dev app's `DISCORD_TOKEN` and
  `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID` = the test server,
  `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `DEPLOY_LANES=1`, and the
  `BACKUP_*` references to its bucket with `BACKUP_PREFIX=staging`. (Its
  `/data` volume held the SQLite database and is no longer used.) Create a project token for it and set it as `RAILWAY_STAGING_TOKEN` in your
  `.env` and in the Claude Code cloud environment.
