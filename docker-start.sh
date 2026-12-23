#!/bin/sh
# Container entry point (see Dockerfile). prepare-db picks the database: on
# staging, the lane's (apps/bot/src/lib/lanes.ts); elsewhere DATABASE_URL unchanged.
set -e
DATABASE_URL="$(node apps/bot/dist/prepare-db.js)"
export DATABASE_URL
# A failed backup only logs: a bucket outage shouldn't keep the bot down.
node apps/bot/dist/backup-before-deploy.js || true
# Only while the Restore workflow asks for one (apps/bot/src/lib/restore.ts). A
# failed restore changes nothing (it's one transaction) and only logs, so the
# bot still starts on the database it had.
node apps/bot/dist/restore-from-backup.js || true
# Nothing after the restore needs its key or request.
unset RESTORE_AGE_IDENTITY RESTORE_BACKUP
npx prisma migrate deploy
# As the owner: give the app user this database (apps/bot/src/grant-app-role.ts).
# It prints the app user's URL (nothing only with ALLOW_OWNER_DATABASE=1) and
# stops boot when APP_DATABASE_URL is missing.
APP_URL="$(node apps/bot/dist/grant-app-role.js)"
# Everything from here runs as the app user, which can't change or delete
# audit rows, and never sees the owner's address.
if [ -n "$APP_URL" ]; then
  DATABASE_URL="$APP_URL"
  export DATABASE_URL
fi
# Nor any other copy of the owner's credentials a Railway service may carry.
unset APP_URL APP_DATABASE_URL POSTGRES_URL DATABASE_PUBLIC_URL PGUSER PGPASSWORD
node apps/bot/dist/deploy-commands.js
# Icons are cosmetic, so a failed emoji upload doesn't stop boot.
node apps/bot/dist/deploy-emojis.js || true
exec node apps/bot/dist/index.js
