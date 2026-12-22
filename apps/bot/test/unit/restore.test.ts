import { describe, expect, it } from "vitest";
import { backupConfig, downloadBackup } from "../../src/lib/backup.js";
import { restoreMarker, restoreRequest, scratchDatabaseUrl } from "../../src/lib/restore.js";

const identity = "AGE-SECRET-KEY-PQ-1EXAMPLE";

describe("restoreRequest", () => {
  it("is null on every normal boot", () => {
    expect(restoreRequest({})).toBeNull();
    expect(restoreRequest({ RESTORE_BACKUP: " ", RESTORE_AGE_IDENTITY: identity })).toBeNull();
  });

  it("reads where to restore and which backup", () => {
    expect(restoreRequest({ RESTORE_BACKUP: "scratch:prod/daily/tue.dump.age", RESTORE_AGE_IDENTITY: identity })).toEqual({
      target: "scratch",
      key: "prod/daily/tue.dump.age",
      identity,
    });
    expect(
      restoreRequest({ RESTORE_BACKUP: "live:prod/deploys/2026-12-22T23-00-00Z.dump.age", RESTORE_AGE_IDENTITY: ` ${identity}\n` }),
    ).toMatchObject({ target: "live", identity });
  });

  it("refuses anything else, rather than guess", () => {
    const env = { RESTORE_AGE_IDENTITY: identity };
    expect(() => restoreRequest({ ...env, RESTORE_BACKUP: "prod/daily/tue.dump.age" })).toThrow(/"scratch:<backup>"/);
    expect(() => restoreRequest({ ...env, RESTORE_BACKUP: "Live:prod/daily/tue.dump.age" })).toThrow(/"scratch:<backup>"/);
    expect(() => restoreRequest({ ...env, RESTORE_BACKUP: "live:prod/daily/tue.db" })).toThrow(/must name a backup/);
    expect(() => restoreRequest({ ...env, RESTORE_BACKUP: "live:../x.dump.age" })).toThrow(/must name a backup/);
    expect(() => restoreRequest({ RESTORE_BACKUP: "live:prod/daily/tue.dump.age" })).toThrow(/RESTORE_AGE_IDENTITY/);
  });
});

describe("scratchDatabaseUrl and restoreMarker", () => {
  it("restores beside the live database, and marks which deployment did it", () => {
    expect(scratchDatabaseUrl("postgresql://postgres:pw@host:5432/railway")).toBe(
      "postgresql://postgres:pw@host:5432/railway_restore",
    );
    expect(restoreMarker("prod/daily/tue.dump.age", "dep-1")).toBe("restored prod/daily/tue.dump.age by deployment dep-1");
    expect(restoreMarker("prod/daily/tue.dump.age", undefined)).toBe("restored prod/daily/tue.dump.age");
  });
});

describe("downloadBackup", () => {
  const config = backupConfig({
    BACKUP_BUCKET: "backups",
    BACKUP_ENDPOINT: "https://storage.example.com",
    BACKUP_ACCESS_KEY_ID: "key",
    BACKUP_SECRET_ACCESS_KEY: "secret",
  })!;

  it("fetches the backup, signed", async () => {
    const requests: Request[] = [];
    const fakeFetch = (async (request: Request) => {
      requests.push(request);
      return new Response(new Uint8Array([1, 2, 3]));
    }) as typeof fetch;

    expect(await downloadBackup(config, "prod/daily/tue.dump.age", fakeFetch)).toEqual(new Uint8Array([1, 2, 3]));
    expect(requests.map((r) => [r.method, r.url])).toEqual([
      ["GET", "https://backups.storage.example.com/prod/daily/tue.dump.age"],
    ]);
    expect(requests[0].headers.get("authorization")).toMatch(/^AWS4-HMAC-SHA256 Credential=key\//);
  });
});
