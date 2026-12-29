// The first release's three switches (the plan's "Starting small"):
// Freelancers, several guilds in a server, several teams in a guild, and
// alts (a person's characters past their one main).
// Each is a deployment variable, read once when the process starts; a
// missing or unreadable one counts as off, so a deploy that forgets one
// starts small. While a switch is off, core refuses what would make a new
// one (FeatureOff, the `feature_off` code); what already exists keeps
// working and keeps showing.

export const FEATURES = ["freelancers", "multipleGuilds", "multipleTeams", "alts"] as const;
export type Feature = (typeof FEATURES)[number];

/** Each switch's deployment variable: "1" or "true" turns it on. */
export const FEATURE_VARIABLES: Record<Feature, string> = {
  freelancers: "FEATURE_FREELANCERS",
  multipleGuilds: "FEATURE_MULTIPLE_GUILDS",
  multipleTeams: "FEATURE_MULTIPLE_TEAMS",
  alts: "FEATURE_ALTS",
};

export type Features = Record<Feature, boolean>;

const on = (value: string | undefined) => value === "1" || value?.toLowerCase() === "true";

/** The switches as the environment sets them. */
export function readFeatures(env: NodeJS.ProcessEnv = process.env): Features {
  return Object.fromEntries(FEATURES.map((f) => [f, on(env[FEATURE_VARIABLES[f]])])) as Features;
}

let current: Features | undefined;

/** The switches, read once (at the first call, which boot makes). */
export function features(): Features {
  current ??= readFeatures();
  return current;
}

export const featureOn = (feature: Feature): boolean => features()[feature];

/** Tests only: set some switches, or (with none) read the environment again. */
export function setFeatures(over?: Partial<Features>): void {
  current = over ? { ...features(), ...over } : readFeatures();
}

/** A change refused because its switch is off. */
export class FeatureOff extends Error {
  constructor(readonly feature: Feature) {
    super(`That's switched off (${feature}).`);
    this.name = "FeatureOff";
  }
}

export function requireFeature(feature: Feature): void {
  if (!featureOn(feature)) throw new FeatureOff(feature);
}
