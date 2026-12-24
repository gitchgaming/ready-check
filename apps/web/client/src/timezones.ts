import { text } from "./text.js";

export type Zone = { id: string; label: string; now: string; keywords: string };

/** The zone's generic name in the reader's language, such as "Central Time". */
function genericName(zone: string): string {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZone: zone, timeZoneName: "longGeneric" }).formatToParts();
    return parts.find((p) => p.type === "timeZoneName")?.value ?? zone;
  } catch {
    return zone;
  }
}

/** The zone's city, such as "Chicago" for America/Chicago. */
const city = (zone: string) => (zone.split("/").pop() ?? zone).replaceAll("_", " ");

let cached: Zone[] | undefined;

/** Every zone the browser knows, as "Central Time (Chicago)" with its current time, plus UTC. */
export function zones(): Zone[] {
  if (cached) return cached;
  const ids = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  const all = ["UTC", ...ids.filter((z) => z !== "UTC")];
  const now = new Date();
  cached = all.map((id) => ({
    id,
    label: id === "UTC" ? id : text.setup.timezoneLabel(genericName(id), city(id)),
    now: text.setup.timezoneNow(new Intl.DateTimeFormat(undefined, { timeZone: id, timeStyle: "short" }).format(now)),
    keywords: id.replaceAll("_", " "),
  }));
  return cached;
}

/** The label for a stored zone, or the zone itself when the browser doesn't know it. */
export function zoneLabel(id: string): string {
  return zones().find((z) => z.id === id)?.label ?? id;
}

/** The browser's own zone, the create form's default. */
export function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
