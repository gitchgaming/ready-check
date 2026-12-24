import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Security's D5 note: AccessOptions.withoutMapping is core's dry run for the
// unmap preview. It can only take access away, but no site code passes it:
// the site's options are only the allowlist it read at startup.

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));

describe("the site's access options", () => {
  const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts"));

  it.each(files)("%s never passes withoutMapping", (file) => {
    expect(readFileSync(join(SRC, file), "utf8")).not.toContain("withoutMapping");
  });
});
