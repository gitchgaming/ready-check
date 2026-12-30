# Future features

The Forever raiding rework has its own plan, and its "Possible later
additions" section is the list of ideas for the rework:
[Forever raiding: attendance and roster rework](https://claude.ai/artifact/M3sUFyTCVdNe8zHe7tWkrB).
Add new rework ideas there. The ideas below come from before the rework.
Some of them, such as officer-set role targets, are part of its plan now.

Ideas and open questions to pick up later. When one gets built, remove it from
here (git history keeps the record).

## Officer-set raid sizes and role targets

Teams pick a raid size (20 or 25) and get fixed role targets (`roleTargets` in
`packages/core/src/classes.ts`). Possible later: a `/raidlead` setting for custom role
targets per team, more sizes, and a size per night or per raid for a team
that runs several sizes from one roster.

## Officer-set Who's coming target

The Night page's Who's coming bar measures every raid night against 40 (green
at 40, yellow from 30, red below). The owner wants officers and guild leaders
to set that target and the yellow and red thresholds per guild in a later
release. They're named constants today (`FULL_RAID`, `NEAR_SHARE` in
`apps/web/client/src/schedule/NightPage.tsx`).

## Smaller production image

npm 11 counts TypeScript as a production dependency, because Prisma lists it as
an optional peer. That puts about 27 MB of TypeScript compiler binaries in the
production image, unused. Trim it, e.g. with an extra prune step, once Docker
builds can be tested (first Railway deploy).

## Database export and import

An officer-only `/raidlead export` that sends the team's data (or the whole
database) as a private file, and a matching import. It would give on-demand
backups without SSH and a way to move a team to another server. It can't
help a bot whose data is about to be lost to a redeploy: the command only
exists after a deploy.

## Registered characters

Per-team names (`/name`, `/raidlead name`) are the first step. The design
discussed (2026-10-24) keeps Discord roles as the default and lets a raider or
officer optionally override each field: class, role (Tank/Healer/Damage),
spec (which can imply the role) and off-specs, stored per person and falling
back to Discord where unset. Later, alts: several characters per person, a
main per team, and an optional "bringing" character per raid, with attendance
still per person. Open questions: whether a profile beats a Discord role when
they disagree, and whether the bot should also hand out matching roles.
