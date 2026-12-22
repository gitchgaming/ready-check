// Prisma CLI config (migrate, generate). Prisma 7 no longer loads .env itself.
import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "packages/core/prisma/schema.prisma",
  migrations: {
    path: "packages/core/prisma/migrations",
  },
  datasource: {
    url: process.env["DATABASE_URL"],
  },
});
