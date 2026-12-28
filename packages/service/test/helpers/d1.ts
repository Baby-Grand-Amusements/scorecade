import { Miniflare } from 'miniflare'
import type { SqlDatabase } from '../../src/sql.ts'
import { MIGRATIONS, SQLITE } from '../../src/sqlite.ts'

type D1 = Awaited<ReturnType<Miniflare['getD1Database']>>

/** One worker, in the way Miniflare 5 wants its options. */
export const workerOptions = (script: string, env: object) => ({
  telemetry: { enabled: false },
  logRequests: false,
  workers: [{
    config: {
      name: 'scorecade', compatibilityDate: '2026-12-01', env,
      manifest: { mainModule: 'worker.mjs', modules: { 'worker.mjs': { type: 'esm', contents: script } } }
    }
  }]
}) as unknown as ConstructorParameters<typeof Miniflare>[0]

/** Keeps the statements until there is an answer. Miniflare forgets a statement when Node.js does, and on a busy computer that could be before it got the batch. */
export async function batch(db: D1, statements: ReturnType<D1['prepare']>[]) {
  const answers = await db.batch<Record<string, unknown>>(statements)
  return statements.map((_, index) => answers[index]!)
}

/** Cloudflare's database, joined to the base store. onRead hears how many rows were read, because D1 bills by those. */
export const connect = (db: D1, onRead = (_rows: number) => {}): SqlDatabase => ({
  dialect: SQLITE,
  batch: async (statements) =>
    (await batch(db, statements.map(({ sql, values }) => db.prepare(sql).bind(...values))))
      .map(({ results, meta }) => { onRead(meta.rows_read); return results })
})

export async function migrate(db: D1) {
  for (const migration of MIGRATIONS) {
    const statements = migration.replace(/--.*$/gm, '').split(';').map((statement) => statement.trim()).filter(Boolean)
    await batch(db, statements.map((statement) => db.prepare(statement)))
  }
  return db
}

/** A local copy of D1. empty() clears it, which is much quicker than starting another. */
export async function startD1() {
  const miniflare = new Miniflare(workerOptions('export default {}', { DB: { type: 'd1', id: 'test' } }))
  const db = await migrate(await miniflare.getD1Database('DB'))
  return {
    db,
    empty: () => batch(db, ['people', 'browsers', 'connections', 'bests', 'runs'].map((table) => db.prepare(`DELETE FROM ${table}`))),
    close: () => miniflare.dispose()
  }
}
