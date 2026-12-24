FROM node:26-alpine AS build
WORKDIR /app
# openssl: Prisma's migration engine.
RUN apk add --no-cache openssl
COPY package*.json prisma.config.ts ./
# npm ci needs every workspace's package.json (see "workspaces" in package.json).
COPY packages/core/package.json ./packages/core/
COPY apps/bot/package.json ./apps/bot/
COPY apps/web/package.json ./apps/web/
COPY packages/core/prisma ./packages/core/prisma
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
# A branch deploy (npm run deploy:branch) uploads deploy-info.json; keep it, if
# present, where the runtime stage copies it (apps/bot/src/lib/lanes.ts).
RUN mkdir -p deploy && if [ -f deploy-info.json ]; then mv deploy-info.json deploy/; fi
# Bake in the release version (release.json, added by the Release workflow)
# and the commit, for the bot's status (apps/bot/src/lib/release.ts). Railway passes
# the commit on GitHub deploys.
ARG RAILWAY_GIT_COMMIT_SHA
RUN node apps/bot/dist/write-release-info.js
# A release build (release.json, only on production's release commits) is
# locked against ghost test raiders, whatever its variables say
# (packages/core/src/ghosts.ts, GHOST_LOCK_PATH).
RUN if [ -f release.json ]; then touch deploy/no-ghosts; fi

# Runtime image: only production dependencies (already compiled for this
# platform in the build stage), the compiled core, site and bot (node_modules
# links each @ready-check/* package to its folder), and what migrations need.
FROM node:26-alpine
WORKDIR /app
# openssl: Prisma's migration engine. postgresql18-client: pg_dump, pg_restore
# and psql for backups and restores (apps/bot/src/lib/backup.ts, restore.ts);
# pg_dump must be at least the server's major version (Railway's Postgres 18).
RUN apk add --no-cache openssl postgresql18-client
ENV NODE_ENV=production
COPY --from=build /app/package*.json /app/prisma.config.ts ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/core/package.json ./packages/core/
COPY --from=build /app/packages/core/prisma ./packages/core/prisma
COPY --from=build /app/packages/core/dist ./packages/core/dist
COPY --from=build /app/apps/bot/package.json ./apps/bot/
COPY --from=build /app/apps/bot/dist ./apps/bot/dist
# The site's server and its built pages (dist/public), which the bot's process serves.
COPY --from=build /app/apps/web/package.json ./apps/web/
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/deploy ./deploy
COPY --from=build /app/docker-start.sh ./
COPY assets ./assets

# Railway: set DATABASE_URL to the environment's Postgres, over the private
# network (staging also sets DEPLOY_LANES=1).
CMD ["sh", "docker-start.sh"]
