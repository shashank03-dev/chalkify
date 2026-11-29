// The database: Better Auth's four tables (names and columns as Better Auth expects; tests/unit/db.test.ts checks
// them against Better Auth's own schema) plus everything a person keeps in their account.
// Files (board snapshots, recording chunks) live in object storage (R2); these rows hold their sizes and versions.
import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

const now = () => timestamp({ withTimezone: true }).notNull().defaultNow();

// -- Better Auth --
export const user = pgTable("user", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  createdAt: now(),
  updatedAt: now(),
  /** Who they are: "teacher", "presenter" or "demo"; null until they pick. Picks their starter library. */
  kind: text(),
});

export const session = pgTable("session", {
  id: text().primaryKey(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  token: text().notNull().unique(),
  createdAt: now(),
  updatedAt: now(),
  ipAddress: text(),
  userAgent: text(),
  userId: text().notNull().references(() => user.id, { onDelete: "cascade" }),
}, (t) => [index("session_user_idx").on(t.userId)]);

export const account = pgTable("account", {
  id: text().primaryKey(),
  accountId: text().notNull(),
  providerId: text().notNull(),
  userId: text().notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text(),
  refreshToken: text(),
  idToken: text(),
  accessTokenExpiresAt: timestamp({ withTimezone: true }),
  refreshTokenExpiresAt: timestamp({ withTimezone: true }),
  scope: text(),
  password: text(),
  createdAt: now(),
  updatedAt: now(),
}, (t) => [index("account_user_idx").on(t.userId)]);

export const verification = pgTable("verification", {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  createdAt: now(),
  updatedAt: now(),
}, (t) => [index("verification_identifier_idx").on(t.identifier)]);

/** Better Auth's rate limit store (storage: "database"), so limits hold across serverless instances. */
export const rateLimit = pgTable("rate_limit", {
  id: text().primaryKey(),
  key: text().notNull().unique(),
  count: integer().notNull(),
  lastRequest: bigint({ mode: "number" }).notNull(),
});

// -- Chalkify --
const owner = () => text().notNull().references(() => user.id, { onDelete: "cascade" });

/** Calls a person made today, per kind ("decide", "asr", ...). Day is the UTC date. Caps cost per person. */
export const usage = pgTable("usage", {
  userId: owner(),
  day: text().notNull(),
  what: text().notNull(),
  n: integer().notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.day, t.what] })]);

/** A talk made in setup: its title, kind, roadmap, notes and demo pack. `id` is the board's session id (?s=). */
export const talk = pgTable("talk", {
  userId: owner(),
  id: text().notNull(),
  title: text().notNull(),
  kind: text().notNull(),
  data: jsonb().notNull(),
  createdAt: now(),
  updatedAt: now(),
}, (t) => [primaryKey({ columns: [t.userId, t.id] })]);

/** The board document (every board page). The snapshot is a gzip file in storage; `version` goes up on each save. */
export const doc = pgTable("doc", {
  userId: owner().primaryKey(),
  version: integer().notNull(),
  bytes: integer().notNull(),
  device: text().notNull(),
  updatedAt: now(),
});

/** A recorded talk. Its chunks are files in storage, listed in `recordingChunk`. */
export const recording = pgTable("recording", {
  userId: owner(),
  talk: text().notNull(),
  header: jsonb().notNull(),
  bytes: bigint({ mode: "number" }).notNull().default(0),
  createdAt: now(),
  updatedAt: now(),
}, (t) => [primaryKey({ columns: [t.userId, t.talk] })]);

export const recordingChunk = pgTable("recording_chunk", {
  userId: owner(),
  talk: text().notNull(),
  seg: integer().notNull(),
  seq: integer().notNull(),
  bytes: integer().notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.talk, t.seg, t.seq] })]);

/** A component a person made: a drawing they saved to reuse. `body` is the current version. */
export const component = pgTable("component", {
  userId: owner(),
  id: text().notNull(),
  name: text().notNull(),
  aliases: jsonb().$type<string[]>().notNull(),
  version: integer().notNull(),
  body: jsonb().notNull(),
  bytes: integer().notNull(),
  createdAt: now(),
  updatedAt: now(),
}, (t) => [primaryKey({ columns: [t.userId, t.id] })]);

/** Every earlier version of a component, so a change can be taken back. */
export const componentVersion = pgTable("component_version", {
  userId: owner(),
  id: text().notNull(),
  version: integer().notNull(),
  name: text().notNull(),
  body: jsonb().notNull(),
  createdAt: now(),
}, (t) => [primaryKey({ columns: [t.userId, t.id, t.version] })]);
