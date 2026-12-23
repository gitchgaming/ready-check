import { describe, expect, it } from "vitest";
import { backupConfig, deleteBackup, downloadBackup } from "../../src/lib/backup.js";
import { isBackupKey, restoreMarker, restoreRequest, restoredRuns, scratchDatabaseUrl } from "../../src/lib/restore.js";
import { stagedKey } from "../../src/lib/stageRestore.js";

const identity = "AGE-SECRET-KEY-PQ-1EXAMPLE";

const now = new Date("2026-12-23T02:00:00Z");
const at = (offsetMinutes: number) => String(now.getTime() / 1000 + offsetMinutes * 60);
const env = (value: string) => ({ RESTORE_BACKUP: value, RESTORE_AGE_IDENTITY: identity });

describe("restoreRequest", () => {
  it("is null on every normal boot", () => {
    expect(restoreRequest({}, "prod", now)).toBeNull();
    expect(restoreRequest({ RESTORE_BACKUP: " ", RESTORE_AGE_IDENTITY: identity }, "prod", now)).toBeNull();
  });

  it("reads the target, the backup, the run and when it asked", () => {
    expect(restoreRequest(env(`scratch:prod/restore/123.dump.age:123:${at(-5)}`), "prod", now)).toEqual({
      target: "scratch",
      key: "prod/restore/123.dump.age",
      runId: "123",
      issuedAt: new Date("2026-12-23T01:55:00Z"),
      identity,
    });
    expect(
      restoreRequest(
        { RESTORE_BACKUP: `live:prod/restore/9.dump.age:9:${at(0)}`, RESTORE_AGE_IDENTITY: ` ${identity}\n` },
        "prod",
        now,
      ),
    ).toMatchObject({ target: "live", identity });
  });

  it("refuses a request over an hour old, so a later redeploy can't act on it", () => {
    expect(() => restoreRequest(env(`live:prod/restore/1.dump.age:1:${at(-61)}`), "prod", now)).toThrow(/too long ago/);
    expect(() => restoreRequest(env(`live:prod/restore/1.dump.age:1:${at(30)}`), "prod", now)).toThrow(/too long ago/);
    expect(restoreRequest(env(`live:prod/restore/1.dump.age:1:${at(-59)}`), "prod", now)).not.toBeNull();
  });

  it("refuses anything else, rather than guess", () => {
    const t = at(0);
    expect(() => restoreRequest(env("live:prod/daily/tue.dump.age"), "prod", now)).toThrow(/<scratch\|live>/);
    expect(() => restoreRequest(env(`Live:prod/daily/tue.dump.age:1:${t}`), "prod", now)).toThrow(/<scratch\|live>/);
    expect(() => restoreRequest(env(`live:prod/daily/tue.dump.age:abc:${t}`), "prod", now)).toThrow(/<scratch\|live>/);
    expect(() => restoreRequest(env(`live:prod/daily/tue.db:1:${t}`), "prod", now)).toThrow(/under prod\//);
    expect(() => restoreRequest(env(`live:prod/../x.dump.age:1:${t}`), "prod", now)).toThrow(/under prod\//);
    // Another environment's backup, by a typo.
    expect(() => restoreRequest(env(`live:staging/daily/tue.dump.age:1:${t}`), "prod", now)).toThrow(/under prod\//);
    expect(() => restoreRequest({ RESTORE_BACKUP: `live:prod/daily/tue.dump.age:1:${t}` }, "prod", now)).toThrow(
      /RESTORE_AGE_IDENTITY/,
    );
  });
});

describe("isBackupKey", () => {
  it("accepts only this environment's backups", () => {
    expect(isBackupKey("prod/daily/tue.dump.age", "prod")).toBe(true);
    expect(isBackupKey("prod/deploys/2026-12-22T23-00-00Z.dump.age", "prod")).toBe(true);
    expect(isBackupKey("production/daily/tue.dump.age", "prod")).toBe(false);
    expect(isBackupKey("prod/daily/tue dump.age", "prod")).toBe(false);
  });
});

describe("restore markers", () => {
  it("remember every run that restored (the last 20), so none restores twice", () => {
    expect(scratchDatabaseUrl("postgresql://postgres:pw@host:5432/railway")).toBe(
      "postgresql://postgres:pw@host:5432/railway_restore",
    );
    expect(restoredRuns(null)).toEqual([]);
    expect(restoredRuns("some other comment")).toEqual([]);
    expect(restoreMarker("5")).toBe("Restore runs: 5");
    expect(restoredRuns(restoreMarker("7", ["5", "6"]))).toEqual(["5", "6", "7"]);
    const many = Array.from({ length: 25 }, (_, n) => String(n));
    expect(restoredRuns(restoreMarker("99", many))).toHaveLength(20);
    expect(restoredRuns(restoreMarker("99", many)).at(-1)).toBe("99");
  });
});

describe("stagedKey", () => {
  it("puts a run's copy in this environment's restore folder", () => {
    expect(stagedKey("prod", "123")).toBe("prod/restore/123.dump.age");
    expect(isBackupKey(stagedKey("prod", "123"), "prod")).toBe(true);
    expect(() => stagedKey("prod", "../1")).toThrow(/number/);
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

  it("deletes a staged copy, and treats one already gone as deleted", async () => {
    const methods: string[] = [];
    const statuses = [204, 404, 403];
    const fakeFetch = (async (request: Request) => {
      methods.push(`${request.method} ${request.url}`);
      return new Response(null, { status: statuses.shift() });
    }) as typeof fetch;
    await deleteBackup(config, "prod/restore/1.dump.age", fakeFetch);
    await deleteBackup(config, "prod/restore/1.dump.age", fakeFetch);
    await expect(deleteBackup(config, "prod/restore/1.dump.age", fakeFetch)).rejects.toThrow(/403/);
    expect(methods[0]).toBe("DELETE https://backups.storage.example.com/prod/restore/1.dump.age");
  });
});
