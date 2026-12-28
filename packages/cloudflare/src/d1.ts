import type { Store } from '@scorecade/service'
import { type SqlDatabase, sqlStore } from '@scorecade/service/sql'
import { SQLITE } from '@scorecade/service/sqlite'

interface Statement {
  bind(...values: unknown[]): Statement
}
/** What is used of a D1 binding. */
export interface D1 {
  prepare(sql: string): Statement
  batch(statements: Statement[]): Promise<{ results: unknown[] }[]>
}

/** D1 does the statements of a batch all or not at all. */
export const batchOn = (db: D1): SqlDatabase['batch'] => async (statements) => {
  const prepared = statements.map(({ sql, values }) => db.prepare(sql).bind(...values))
  const answers = await db.batch(prepared)
  // Uses them once more, so that they are kept until here. Miniflare forgets a statement when Node.js does,
  // and on a busy computer that could be before it got the batch.
  return prepared.map((_, index) => answers[index]!.results as Record<string, unknown>[])
}

/** A store in Cloudflare's database, for a Worker of your own: `d1Store(env.DB)`. */
export const d1Store = (db: D1): Store => sqlStore({ dialect: SQLITE, batch: batchOn(db) })
