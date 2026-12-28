import type { SqlStatement } from '@scorecade/service/sql'
import { MIGRATIONS } from '@scorecade/service/sqlite'

/** A D1 database from the outside: the live one through Cloudflare's API, or the one on this computer. */
export interface Tables {
  /** Runs these in order, and gives the rows of each. */
  query(statements: SqlStatement[]): Promise<Record<string, unknown>[][]>
  /** Runs SQL of our own that is separated by semicolons, all of it or none. */
  script(sql: string): Promise<unknown>
}

// Names and records them as Wrangler does, so a database that was made with it goes on from where it is.
const NAMES = ['0001_start.sql', '0002_earlier_bests.sql']
export const CHANGES = MIGRATIONS.map((sql, index) => ({ name: NAMES[index]!, sql }))

/** The changes that this database still needs, and those that a later version of this package made. */
export async function readTables({ query }: Tables): Promise<{ missing: string[]; later: string[] }> {
  const read = async (sql: string) => (await query([{ sql, values: [] }]))[0]!.map(({ name }) => name as string)
  const recorded = await read("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'")
  const done = recorded.length ? await read('SELECT name FROM d1_migrations ORDER BY id') : []
  const missing = NAMES.filter((name) => !done.includes(name))
  const later = done.filter((name) => !NAMES.includes(name))
  // Changes never take anything away, so an older version works with what a later one made. But those are
  // made in order, so with a gap they aren't ours.
  if (later.length > 0 && missing.length > 0)
    throw new Error(`Scorecade: this database has a change that this version doesn't know, "${later[0]}". Update @scorecade/cloudflare, and check that the database isn't used for anything else.`)
  return { missing, later }
}

/** Brings the tables up to date, and gives the changes that were made. */
export async function makeTables(database: Tables): Promise<string[]> {
  const { missing } = await readTables(database)
  if (missing.length)
    await database.script('CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);')
  for (const { name, sql } of CHANGES) if (missing.includes(name)) await database.script(`${sql.trim()}\nINSERT INTO d1_migrations (name) VALUES ('${name}');`)
  return missing
}
