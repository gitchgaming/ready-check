import { existsSync } from "node:fs";

// The ghost switch alone (C6), with no imports from the rest of core, so
// accessControl.ts can read it (View as's Officer mark) without a cycle.
// ghosts.ts re-exports all of it.

export const GHOST_PREFIX = "ghost:";
export function isGhostId(discordId: string): boolean {
  return discordId.startsWith(GHOST_PREFIX);
}

export type Env = Record<string, string | undefined>;

/**
 * The lock baked into release images. The Dockerfile writes it when the
 * checkout has release.json, which only the Release workflow's commits on
 * `production` have, so production's image can never allow ghosts, whatever
 * its variables say.
 */
export const GHOST_LOCK_PATH = "deploy/no-ghosts";

/** Whether this image is a release build, locked against ghosts. */
export function ghostsLocked(lockPath: string = GHOST_LOCK_PATH): boolean {
  return existsSync(lockPath);
}

/**
 * Ghosts are allowed only in an image that isn't a release build, with both
 * an explicit switch and staging's environment name, so neither a copied
 * variable nor a renamed environment turns them on in production.
 */
export function ghostsAllowed(env: Env = process.env, lockPath: string = GHOST_LOCK_PATH): boolean {
  return env.GHOSTS_ENABLED === "1" && env.RAILWAY_ENVIRONMENT_NAME === "staging" && !ghostsLocked(lockPath);
}
