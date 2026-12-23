import { describe, expect, it } from "vitest";
import { backupConfig, uploadBackup } from "../../src/lib/backup.js";

const config = backupConfig({
  BACKUP_BUCKET: "backups",
  BACKUP_ENDPOINT: "https://storage.example.com",
  BACKUP_ACCESS_KEY_ID: "key",
  BACKUP_SECRET_ACCESS_KEY: "secret",
})!;

describe("uploadBackup", () => {
  it("uploads the backup, signed, to each key", async () => {
    const requests: Request[] = [];
    const fakeFetch = (async (request: Request) => {
      requests.push(request.clone());
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    const body = new TextEncoder().encode("backup bytes");

    await uploadBackup(config, body, ["prod/daily/tue.dump.age", "prod/monthly/10.dump.age"], "application/octet-stream", fakeFetch);

    expect(requests.map((r) => [r.method, r.url])).toEqual([
      ["PUT", "https://backups.storage.example.com/prod/daily/tue.dump.age"],
      ["PUT", "https://backups.storage.example.com/prod/monthly/10.dump.age"],
    ]);
    expect(requests[0].headers.get("authorization")).toMatch(/^AWS4-HMAC-SHA256 Credential=key\//);
    expect(requests[0].headers.get("content-type")).toBe("application/octet-stream");
    expect(new TextDecoder().decode(await requests[0].arrayBuffer())).toBe("backup bytes");
  });

  it("fails loudly when the bucket rejects an upload", async () => {
    const rejecting = (async () => new Response("AccessDenied", { status: 403 })) as typeof fetch;
    await expect(
      uploadBackup(config, new Uint8Array(1), ["prod/daily/tue.dump.age"], "application/octet-stream", rejecting),
    ).rejects.toThrow(/failed: 403 AccessDenied/);
  });
});
