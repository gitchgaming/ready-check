#!/bin/sh
# Container entry point (see Dockerfile). prepare-db picks the database: on
# staging, the lane's (apps/bot/src/lib/lanes.ts); elsewhere DATABASE_URL unchanged.
set -e
DATABASE_URL="$(node apps/bot/dist/prepare-db.js)"
export DATABASE_URL
# A failed backup only logs: a bucket outage shouldn't keep the bot down.
node apps/bot/dist/backup-before-deploy.js || true
npx prisma migrate deploy
node apps/bot/dist/deploy-commands.js
# Icons are cosmetic, so a failed emoji upload doesn't stop boot.
node apps/bot/dist/deploy-emojis.js || true
exec node apps/bot/dist/index.js
