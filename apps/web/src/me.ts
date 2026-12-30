import type { Context, Hono } from "hono";
import { z } from "zod";
import { AccessDenied } from "@ready-check/core/accessControl.js";
import { CharacterNameTaken, CharacterRemoved, editCharacter, InvalidCharacterName, InvalidCharacterSpecs } from "@ready-check/core/characters.js";
import { mePage } from "@ready-check/core/mePage.js";
import { actorFor, guardedRoute, signedIn, siteContext, siteReason } from "./access.js";

// The My character page: the person's own characters and nights (core's
// mePage), and fixing a character's name or specs (core's editCharacter, the
// same rules as /profile). Only ever the signed-in person's own.

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const uuid = z.uuid();
const idParam = (c: Context, name: string) => {
  const parsed = uuid.safeParse(c.req.param(name));
  return parsed.success ? parsed.data : NIL_UUID;
};

export type MePageResponse = Awaited<ReturnType<typeof mePage>>;

export function meRoutes(app: Hono): void {
  guardedRoute(app, "GET", "/api/me", async (c) => {
    const { directory, allowedServerIds } = siteContext(c);
    return c.json(await mePage(directory, actorFor(signedIn(c)), { allowedServerIds }));
  }, {
    target: (c) => ({ personId: signedIn(c).person.id }),
  });

  guardedRoute(
    app,
    "PATCH",
    "/api/characters/:characterId",
    async (c) => {
      const body: unknown = await c.req.json().catch(() => undefined);
      if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ error: "bad_request" }, 400);
      const b = body as Record<string, unknown>;
      const edit: { firstName?: unknown; lastName?: unknown; main?: unknown; off?: unknown } = {};
      for (const k of ["firstName", "lastName", "main", "off"] as const) if (Object.hasOwn(b, k)) edit[k] = b[k];
      if (Object.keys(edit).length === 0) return c.json({ error: "bad_request" }, 400);
      if ((edit.firstName !== undefined && typeof edit.firstName !== "string") || (edit.lastName !== undefined && typeof edit.lastName !== "string")) return c.json({ error: "bad_request" }, 400);
      if ((edit.main !== undefined && typeof edit.main !== "string") || (edit.off !== undefined && edit.off !== null && typeof edit.off !== "string")) return c.json({ error: "bad_request" }, 400);
      try {
        const saved = await editCharacter(siteContext(c).directory, actorFor(signedIn(c)), idParam(c, "characterId"), edit as never);
        return c.json({ id: saved.id });
      } catch (err) {
        if (err instanceof AccessDenied) return c.json({ error: "not_allowed", reason: siteReason(err.rule) }, 403);
        if (err instanceof InvalidCharacterName) return c.json({ error: "bad_name", field: err.field, rule: err.rule }, 400);
        if (err instanceof InvalidCharacterSpecs) return c.json({ error: "bad_specs" }, 400);
        if (err instanceof CharacterNameTaken) return c.json({ error: "name_taken" }, 409);
        if (err instanceof CharacterRemoved) return c.json({ error: "not_found" }, 404);
        throw err;
      }
    },
    { target: (c) => ({ characterId: idParam(c, "characterId") }) },
  );
}
