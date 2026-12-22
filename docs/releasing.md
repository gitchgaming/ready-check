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
- **Production** — the Railway environment that tracks `production`, in the raid
  guild. Only a release changes it.

The staging scripts need `RAILWAY_STAGING_TOKEN` (a Railway project token for
staging) in `.env` or the environment. `STAGING_SERVICE` overrides the
service name if it isn't `ready-check`.

There's no local bot: all testing runs remotely, in CI and Claude cloud
sessions, and a branch deploy to staging is the way to try a change live.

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
2. Test in the test server. The branch starts from staging's teams and nights,
   and edits the same schedule posts, since it's the same Discord app.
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
(call-outs, new teams) are discarded when main comes back, and main
re-renders the schedule posts.

How the container picks the lane (`apps/bot/src/lib/lanes.ts`, run by `docker-start.sh`
before migrations): `deploy:branch` uploads a `deploy-info.json` marker; the
main lane needs a GitHub deploy of `main` (`RAILWAY_GIT_BRANCH=main`) and no
marker, and anything else runs on the copy, so a misdetection can only cost
test data. Production doesn't set `DEPLOY_LANES` and always uses its
`DATABASE_URL`. Boot logs show database URLs with the password hidden.

Migrations don't roll back. Before rolling back past a release that added a
migration, check that the older code works with the newer schema.

## Database backup and restore

> **Being rebuilt for Postgres (phase 0b-1 of the Forever raiding rework).**
> Backups are paused (the boot logs say so) until encrypted `pg_dump` backups
> and a restore workflow arrive (task B7), which rewrites this section. What
> follows describes the SQLite backups.

Each environment's SQLite database is one file on its Railway volume
(`/data/prod.db`, `/data/staging.db`; the default rollback journal, so no
`-wal` file).

### Automatic backups

Railway's own volume backups are Pro-only, so the bot backs itself up to a
Railway bucket (`apps/bot/src/lib/backup.ts`), taking a consistent copy each time:

- **Before every deploy's migrations** (`apps/bot/src/backup-before-deploy.ts`, run by
  `docker-start.sh`): `prod/deploys/<UTC time>.db`, one per deploy, never
  overwritten. This is the copy to restore after a bad migration.
- **On every boot, then daily** (`apps/bot/src/index.ts`): `prod/daily/<weekday>.db`
  and `prod/monthly/<MM>.db`. Names repeat, so the bucket holds the last 7
  days and the latest copy of each of the last 12 months.

Times and weekdays are UTC. Uploads log `Database backed up to …`; a failure
logs and the bot carries on (boot included).

It runs only where the `BACKUP_*` variables are set (production). Setup,
once: in the production environment, create a bucket (**+ New → Bucket**),
then add these to the `ready-check` service as references to the bucket's
variables: `BACKUP_BUCKET=${{<bucket>.BUCKET}}`, and likewise `ENDPOINT`,
`ACCESS_KEY_ID` and `SECRET_ACCESS_KEY` (`railway variable set ...
--skip-deploys` avoids a redeploy). Leave `BACKUP_REGION` unset or `auto`:
the bucket's `REGION` is its location (`sjc`), not the signing region its
credentials use. Optional `BACKUP_PREFIX` changes the `prod/` folder.
Production's bucket is `ready-check-backups` (set up 2026-10-10).

Cloud sessions can't reach the bucket (the network policy blocks it), but
`railway bucket info -b ready-check-backups` shows its object count, and the
boot log shows each upload.

To restore one, download it with any S3 client and the bucket's credentials
(Railway → the bucket → Credentials), for example
`aws s3 cp s3://<bucket>/prod/daily/tue.db prod-snapshot.db --endpoint-url <endpoint>`,
then [put it back](#put-one-back).

### By hand

These commands worked when production moved onto its volume (2026-10-10).
They run on your machine with `railway login`, an SSH key
registered with `railway ssh keys add`, and the folder linked with
`railway link` to the right environment; Claude cloud sessions can't use
`railway ssh`.

**Copy the database out.** In a shell in the container
(`railway ssh -s ready-check`):
```sh
cd /app
node -e 'const D=require("better-sqlite3");const db=new D("/data/prod.db",{readonly:true});db.backup("/tmp/snap.db").then(()=>db.close())'
sha256sum /tmp/snap.db
```
`backup` takes a consistent copy while the bot runs. Then, on your machine:
```bash
railway ssh -s ready-check -- base64 /tmp/snap.db > snap.b64
tr -d '\r' < snap.b64 | base64 -d > prod-snapshot.db
shasum -a 256 prod-snapshot.db   # must match
```

#### Put one back

Upload it next to the live file, swap it in, restart:
```bash
railway volume files -v <volume name> upload prod-snapshot.db /prod.db.restore
railway ssh -s ready-check     # then: sha256sum /data/prod.db.restore
                               #       mv /data/prod.db.restore /data/prod.db
railway restart -s ready-check
```
Volume paths are relative to the volume (`/prod.db.restore` lands at
`/data/prod.db.restore`). The bot keeps the old file open until the restart,
so anything written between the `mv` and the restart is lost.

## Servers the bot is in

Anyone with the production bot's invite link can add it to their server. The
bot logs its server list at boot and daily (`Servers (N):`, one line per
server with its member count and join date), and a line whenever it joins or
leaves one (`Joined server …`, `Left server …`). A weekly Claude Code routine
reads production's logs with `railway logs -s ready-check` and reports any
server that joined in the last week.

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
- **Railway → staging environment**: branch `main`, **Wait for CI** on, a volume
  at `/data`, and the dev app's `DISCORD_TOKEN` and `DISCORD_CLIENT_ID`,
  `DISCORD_GUILD_ID` = the test server, `DATABASE_URL=file:/data/staging.db`,
  `DEPLOY_LANES=1`. Create a project token for it and set it as `RAILWAY_STAGING_TOKEN` in your
  `.env` and in the Claude Code cloud environment.
