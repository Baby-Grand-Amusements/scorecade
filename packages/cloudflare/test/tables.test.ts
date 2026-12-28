import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { MIGRATIONS } from '@scorecade/service/sqlite'
import { Miniflare } from 'miniflare'
import { localTables, workerOptions } from '../src/runtime.ts'
import { CHANGES, makeTables, readTables } from '../src/tables.ts'

async function empty(t: TestContext) {
  const miniflare = new Miniflare(workerOptions({ script: 'export default {}', env: { DB: { type: 'd1', id: 'test' } } }))
  t.after(() => miniflare.dispose())
  const db = await miniflare.getD1Database('DB')
  const list = async (sql: string) => (await db.prepare(sql).all<{ name: string }>()).results.map(({ name }) => name)
  return { db, tables: localTables(db), list }
}
const NAMES = ['0001_start.sql', '0002_earlier_bests.sql']

test('there is a name for every change to the tables', () => {
  assert.deepEqual(CHANGES.map(({ name }) => name), NAMES)
  assert.deepEqual(CHANGES.map(({ sql }) => sql), MIGRATIONS)
})

test('each change is made once, and looking changes nothing', async (t) => {
  const { tables, list } = await empty(t)
  assert.deepEqual(await readTables(tables), { missing: NAMES, later: [] })
  assert.deepEqual(await list("SELECT name FROM sqlite_master WHERE name NOT LIKE '\\_%' ESCAPE '\\'"), [])
  assert.deepEqual(await makeTables(tables), NAMES)
  assert.deepEqual(await list('SELECT name FROM d1_migrations ORDER BY id'), NAMES)
  assert.deepEqual([await readTables(tables), await makeTables(tables)], [{ missing: [], later: [] }, []])
  assert.ok((await list("SELECT name FROM pragma_table_info('bests')")).includes('earlier'))
})

test('a database that Wrangler made goes on from where it is', async (t) => {
  const { db, tables, list } = await empty(t)
  // What Wrangler runs for its first migration.
  const first = [
    db.prepare('CREATE TABLE IF NOT EXISTS "d1_migrations"(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)'),
    ...MIGRATIONS[0]!.replace(/--.*$/gm, '').split(';').filter((sql) => sql.trim()).map((sql) => db.prepare(sql)),
    db.prepare("INSERT INTO d1_migrations (name) VALUES ('0001_start.sql')")
  ]
  assert.equal((await db.batch(first)).length, first.length)
  assert.deepEqual(await makeTables(tables), ['0002_earlier_bests.sql'])
  assert.deepEqual(await list('SELECT name FROM d1_migrations ORDER BY id'), NAMES)
})

test('a change that fails is undone and not written down', async (t) => {
  const { db, tables, list } = await empty(t)
  await db.exec('CREATE TABLE runs (id TEXT)') // in the way of the last table
  await assert.rejects(makeTables(tables), /runs already exists/)
  assert.deepEqual(await list("SELECT name FROM sqlite_master WHERE name IN ('people', 'runs')"), ['runs'])
  assert.deepEqual((await readTables(tables)).missing, NAMES)
})

test('a database from a newer version works as it is, and one with gaps is left alone', async (t) => {
  const { db, tables } = await empty(t)
  await makeTables(tables)
  await db.exec("INSERT INTO d1_migrations (name) VALUES ('0009_later.sql')")
  assert.deepEqual([await readTables(tables), await makeTables(tables)], [{ missing: [], later: ['0009_later.sql'] }, []])
  await db.exec("DELETE FROM d1_migrations WHERE name = '0002_earlier_bests.sql'")
  for (const look of [readTables, makeTables]) await assert.rejects(look(tables), /this database has a change that this version doesn't know, "0009_later\.sql"\. Update @scorecade\/cloudflare/)
})
