// Migrations: `pnpm db:generate` writes SQL to drizzle/ from src/server/db/schema.ts; `pnpm db:migrate` applies it.
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  casing: "snake_case",
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://chalkify:chalkify@127.0.0.1:54329/chalkify" },
});
