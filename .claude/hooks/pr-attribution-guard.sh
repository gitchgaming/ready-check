#!/usr/bin/env bash
# PreToolUse guard for GitHub tools: refuse a PR, comment or review that
# credits someone by display name ("_Requested by **Name** · ..."), or that
# holds the owner's name at all (tools/name-guard, with the names from
# BLOCKED_OWNER_NAMES). The owner's name must never reach GitHub; the
# attribution line credits the login only. It sees only what the tool call
# itself carries, so text sent by `gh api` from a file isn't covered here
# (the Owner's name workflow is the net for that).
input=$(cat)
if grep -q 'Requested by \*\*' <<<"$input"; then
  echo 'Blocked: the attribution line names a person. Write "_Requested by @<github login> · [project thread](...)_" instead (keep the marker comment line), and never put the owner'"'"'s name in GitHub content.' >&2
  exit 2
fi
if ! node "$(dirname "$0")/../../tools/name-guard/name-guard.mjs" text <<<"$input"; then
  exit 2
fi
exit 0
