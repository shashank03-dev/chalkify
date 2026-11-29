// Applies drizzle/*.sql to DATABASE_URL (each migration once, in order, recorded in drizzle.__drizzle_migrations).
// Local: pnpm db:migrate (uses the docker Postgres when DATABASE_URL is unset). Vercel: runs before next build.
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "postgres://chalkify:chalkify@127.0.0.1:54329/chalkify";
const client = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
try {
  await migrate(drizzle({ client }), { migrationsFolder: "drizzle" });
  console.warn(`migrations applied to ${new URL(url).host}`);
} finally {
  await client.end();
}
