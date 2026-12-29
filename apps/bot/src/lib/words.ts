/** "A", "A and B", "A, B and C": lists of names, as the site's listNames in text.ts. */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
