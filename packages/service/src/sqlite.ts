import { type Dialect, sqlStore } from './sql.ts'
import type { Store } from './store.ts'

export const SQLITE: Dialect = {
  object: (pairs) => `json_object(${pairs.flat().join(', ')})`,
  truth: (condition) => `json(iif(${condition}, 'true', 'false'))`,
  append: (list, object, keep) => `json_insert(iif(json_array_length(${list}) < ${keep}, ${list}, json_remove(${list}, '$[0]')), '$[#]', ${object})`
}

/** The tables, and every change to them since. Each runs once, in this order. */
export const MIGRATIONS = [
  `
-- One row per player. conn is the keyed connection hash they first arrived from, cleared after 30 days.
CREATE TABLE people (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL,
  fold TEXT NOT NULL,
  owner_key TEXT NOT NULL,
  conn TEXT,
  created_at INTEGER NOT NULL,
  flagged INTEGER NOT NULL DEFAULT 0,
  blocked INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE INDEX people_fold ON people (fold);
CREATE INDEX people_conn ON people (conn, created_at);

-- Which player each browser plays as. Only a hash of the browser's key is kept.
CREATE TABLE browsers (
  key_hash TEXT PRIMARY KEY,
  person_id TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX browsers_person ON browsers (person_id);

CREATE TABLE connections (
  conn TEXT NOT NULL,
  person_id TEXT NOT NULL,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (conn, person_id)
) WITHOUT ROWID;
CREATE INDEX connections_person ON connections (person_id);

-- Each player's best per board and period. A lower sort_value is always better.
CREATE TABLE bests (
  board_key TEXT NOT NULL,
  period TEXT NOT NULL,
  person_id TEXT NOT NULL,
  value INTEGER NOT NULL,
  sort_value INTEGER NOT NULL,
  achieved_at INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (board_key, period, person_id)
) WITHOUT ROWID;
CREATE INDEX bests_rank ON bests (board_key, period, sort_value, achieved_at);
CREATE INDEX bests_person ON bests (person_id);

-- Recent runs, so a ticket works once and a retry gets its first answer.
-- person_id, scores and result are cleared when a player asks to be forgotten.
CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  person_id TEXT,
  game TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  scores TEXT,
  result TEXT
) WITHOUT ROWID;
CREATE INDEX runs_created ON runs (created_at);
CREATE INDEX runs_person ON runs (person_id);
  `,
  `
-- The bests this one replaced, oldest first, so that hiding a fake score can bring the real one back.
ALTER TABLE bests ADD COLUMN earlier TEXT NOT NULL DEFAULT '[]';

-- A copy of people.blocked, so that ranks can be counted from one index.
ALTER TABLE bests ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
UPDATE bests SET blocked = 1 WHERE person_id IN (SELECT id FROM people WHERE blocked = 1);
DROP INDEX bests_rank;
CREATE INDEX bests_rank ON bests (board_key, period, sort_value, achieved_at) WHERE hidden = 0 AND blocked = 0;
  `
]

/** An open database of Node.js (`node:sqlite`) or Bun (`bun:sqlite`). */
export interface OpenDatabase {
  exec(sql: string): unknown
  prepare(sql: string): { all(...values: never[]): unknown[] }
}

/** A store in a SQLite file, such as `sqliteStore(new DatabaseSync('scores.db'))`. It makes its tables itself. */
export function sqliteStore(db: OpenDatabase): Store {
  if (typeof db?.exec !== 'function' || typeof db.prepare !== 'function')
    throw new TypeError("Scorecade: sqliteStore needs an open database, such as new DatabaseSync('scores.db') from node:sqlite.")
  // Other programs may use the same file, such as the moderation commands.
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec('PRAGMA journal_mode = WAL')
  const all = (sql: string, values: unknown[] = []) => db.prepare(sql).all(...(values as never[])) as Record<string, unknown>[]
  // Takes the file for itself from the start, so that nobody else can write halfway.
  function together<T>(work: () => T): T {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      db.exec('COMMIT')
      return result
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // SQLite did it already, as it does when the disk is full.
      }
      throw error
    }
  }

  together(() => {
    const done = all('PRAGMA user_version')[0]!.user_version as number
    if (done > MIGRATIONS.length) throw new Error('Scorecade: this database was made by a newer version of @scorecade/service. Update the package.')
    MIGRATIONS.slice(done).forEach((migration) => db.exec(migration))
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`)
  })
  return sqlStore({ dialect: SQLITE, batch: async (statements) => together(() => statements.map(({ sql, values }) => all(sql, values))) })
}
