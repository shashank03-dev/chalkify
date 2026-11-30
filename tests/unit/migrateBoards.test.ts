// Migration 0001 (one board per talk) on a database holding data from before it: each person's one board goes to their
// most recent talk with its old file; someone with a board but no talk gets "Earlier board"; nothing is lost.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

const statements = (file: string) => readFileSync(`drizzle/${file}`, "utf8").split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);

describe("migration 0001: one board per talk", () => {
  it("gives each old board to its owner's most recent talk, keeps its file, and loses nothing", async () => {
    const pg = new PGlite();
    for (const s of statements("0000_init.sql")) await pg.exec(s);
    await pg.exec(`
      insert into "user" (id, name, email, email_verified) values ('ada', 'Ada', 'a@x.io', true), ('bo', 'Bo', 'b@x.io', true), ('cy', 'Cy', 'c@x.io', true);
      insert into talk (user_id, id, title, kind, data, updated_at) values
        ('ada', 'talk-old', 'Old', 'lesson', '{}', '2026-11-01'), ('ada', 'talk-new', 'New', 'lesson', '{}', '2026-11-20'),
        ('cy', 'talk-cy', 'Cy talk', 'board', '{}', '2026-11-05');
      insert into doc (user_id, version, bytes, device, updated_at) values ('ada', 7, 1200, 'd1', '2026-11-21'), ('bo', 3, 500, 'd2', '2026-11-10');
    `);
    for (const s of statements("0001_board_per_talk.sql")) await pg.exec(s);
    const docs = (await pg.query<{ user_id: string; talk: string; file: string; version: number; bytes: number }>(`select user_id, talk, file, version, bytes from doc order by user_id`)).rows;
    expect(docs).toEqual([
      { user_id: "ada", talk: "talk-new", file: "u/ada/board.json.gz", version: 7, bytes: 1200 },
      { user_id: "bo", talk: "earlier-board", file: "u/bo/board.json.gz", version: 3, bytes: 500 },
    ]);
    const bo = (await pg.query<{ id: string; title: string; kind: string }>(`select id, title, kind from talk where user_id = 'bo'`)).rows;
    expect(bo).toEqual([{ id: "earlier-board", title: "Earlier board", kind: "board" }]);
    // Cy had talks but no board: nothing made for them.
    expect((await pg.query(`select 1 from doc where user_id = 'cy'`)).rows).toHaveLength(0);
    // A second board for another of Ada's talks now fits beside the first.
    await pg.exec(`insert into doc (user_id, talk, file, version, bytes, device) values ('ada', 'talk-old', 'u/ada/board/talk-old.json.gz', 1, 10, 'd1')`);
    await expect(pg.exec(`insert into doc (user_id, talk, file, version, bytes, device) values ('ada', 'talk-old', 'x', 1, 10, 'd1')`)).rejects.toThrow();
  });
});
