import { APP_ROLE, grantAppRole } from "@ready-check/core/appRole.js";
import { databaseName, withClient, withDatabaseName } from "./lib/postgres.js";

// Runs in the container after migrations (docker-start.sh), as the owner
// (DATABASE_URL, the database prepare-db chose). With APP_DATABASE_URL set it
// creates or updates the app user, grants it this database, and prints the
// app user's URL for that same database, which the bot then connects with.
// Without it, it only warns: the bot carries on as the owner until the
// variable is set. Logs go to stderr; stdout carries only the URL.

async function main() {
  const ownerUrl = process.env.DATABASE_URL;
  if (!ownerUrl) throw new Error("DATABASE_URL must be set.");
  const appUrl = process.env.APP_DATABASE_URL;
  if (!appUrl) {
    console.error(
      "APP_DATABASE_URL isn't set: the bot runs as the database owner, so audit rows aren't protected. See docs/releasing.md → Database users.",
    );
    return;
  }
  const app = new URL(appUrl);
  if (decodeURIComponent(app.username) !== APP_ROLE) {
    throw new Error(`APP_DATABASE_URL must name the ${APP_ROLE} user.`);
  }
  await withClient(ownerUrl, (owner) => grantAppRole(owner, decodeURIComponent(app.password)));
  const url = withDatabaseName(appUrl, databaseName(ownerUrl));
  console.error(`Granted ${APP_ROLE} on ${databaseName(ownerUrl)}.`);
  process.stdout.write(url);
}

await main();
