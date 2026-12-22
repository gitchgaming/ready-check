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
none, so it makes no backups.

Cloud sessions can't reach the bucket (the network policy blocks it), but
`railway bucket info -b ready-check-backups` shows its object count, and the
boot log shows each upload.

### Restoring a backup

Run the **Restore** workflow (GitHub → Actions → Restore → Run workflow):

- **environment**: production or staging.
- **backup**: the backup's name in the bucket, e.g. `prod/daily/tue.dump.age`
  (boot logs name each upload).
- **target**: `scratch` (the default) restores into `<database>_restore`
  beside the live database and leaves the live one alone: the way to check
  that a backup opens and holds what it should, or to look at old data.
  `live` replaces the live database, and only runs with **confirm** set to
  `replace live database`.

The database is private, so the workflow can't reach it. Instead it hands the
service two temporary variables, `RESTORE_BACKUP` (`<target>:<backup>`) and
`RESTORE_AGE_IDENTITY` (the private key, from the secret), which starts a
deployment. That boot (`docker-start.sh`) first backs the live database up as
usual, then restores (`apps/bot/src/restore-from-backup.ts`, `lib/restore.ts`)
before migrations: it downloads and decrypts the backup, then loads it in
**one transaction** (the public schema dropped and recreated, then the dump),
so a restore that fails partway leaves the database exactly as it was. It logs
`Restore finished: … (rows: <table> <count>, …)` or `Restore failed: …`; the
workflow waits for that line, then deletes both variables and redeploys, so
the key never stays on the service. A failed restore doesn't stop the bot.

After a live restore, `prisma migrate deploy` brings the restored copy up to
the current schema, as on any boot. Anything written after the backup was
taken is lost, though the pre-restore backup (`prod/deploys/…`) still has it.
A restart of the deployment that restored doesn't restore again (the database
is marked with the deployment's id). A scratch database stays until the next
scratch restore replaces it; nothing reads it.

It needs these GitHub Actions secrets: `BACKUP_AGE_PRIVATE_KEY`, and a Railway
project token for each environment it restores into, `RAILWAY_PRODUCTION_TOKEN`
and `RAILWAY_STAGING_TOKEN` (Railway → project settings → Tokens, one per
environment).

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
