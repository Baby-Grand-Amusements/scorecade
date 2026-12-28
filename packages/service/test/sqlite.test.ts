import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { type SqlStatement, sqlStore } from '../src/sql.ts'
import { MIGRATIONS, SQLITE, sqliteStore } from '../src/sqlite.ts'
import type { Store } from '../src/store.ts'
import { storeTests } from '../src/testing.ts'

const NOON = Date.UTC(2026, 11, 23, 12)
const folder = await mkdtemp(join(tmpdir(), 'scorecade-sqlite-'))
after(() => rm(folder, { recursive: true }))

for (const { name, run } of storeTests) test(name, () => run(sqliteStore(new DatabaseSync(':memory:'))))

const name = (store: Store, key: string, called = `Player ${key}`) =>
  store.setName({ keyHash: key, name: called, fold: called.toLowerCase(), conn: key, now: NOON, newId: key, rejoinSince: null, flag: { since: NOON, from: 8 } })
const save = (store: Store, key: string, value: number, run = `run ${key} ${value}`) =>
  store.saveRun({ id: run, game: 'game', keyHash: key, conn: key, now: NOON, periods: { today: 'd', week: 'w', all: 'all' }, scores: [{ id: 'score', board: 'b', value, sort: -value }], keep: 10 })
const top = async (store: Store) => (await store.top({ board: 'b', period: 'all', limit: 10 })).map((row) => [row.name, row.value])

test('scores are still there after closing and opening the file', async () => {
  const file = join(folder, 'kept.db')
  const first = new DatabaseSync(file)
  await name(sqliteStore(first), 'a', 'Ann')
  await save(sqliteStore(first), 'a', 500)
  first.close()
  assert.deepEqual(await top(sqliteStore(new DatabaseSync(file))), [['Ann', 500]])
})

test('a file from an older version is brought up to date and keeps its rows', async () => {
  const db = new DatabaseSync(join(folder, 'old.db'))
  db.exec(MIGRATIONS[0]!)
  db.exec(`PRAGMA user_version = 1;
    INSERT INTO people (id, handle, fold, owner_key, created_at, blocked) VALUES ('a', 'Ann', 'ann', 'a', 0, 0), ('b', 'Bob', 'bob', 'b', 0, 1);
    INSERT INTO bests (board_key, period, person_id, value, sort_value, achieved_at, run_id) VALUES ('b', 'all', 'a', 500, -500, 0, 'r'), ('b', 'all', 'b', 900, -900, 0, 's')`)
  assert.deepEqual(await top(sqliteStore(db)), [['Ann', 500]])
  assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, MIGRATIONS.length)
})

// shwimp-scores is where this service comes from, and its database lives on.
test('a run that shwimp-scores saved gets the same answer when it is sent again', async () => {
  const db = new DatabaseSync(':memory:')
  const store = sqliteStore(db)
  await name(store, 'a')
  const first = await save(store, 'a', 500)
  assert.deepEqual(first, { boards: { score: { today: 1, week: 1, all: 1, newBest: true } } })
  db.prepare('UPDATE runs SET result = ?').run('{"boards":{"score":{"today":1,"week":1,"all":1,"newBest":true}}}')
  assert.deepEqual(await save(store, 'a', 500), first)
})

test('a file from a newer version is left alone', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`)
  assert.throws(() => sqliteStore(db), /made by a newer version of @scorecade\/service\. Update the package/)
})

test('when the disk is full, the error says that', async () => {
  const db = new DatabaseSync(':memory:')
  const store = sqliteStore(db)
  await name(store, 'a')
  db.exec(`PRAGMA max_page_count = ${db.prepare('PRAGMA page_count').get()!.page_count}`)
  await assert.rejects(async () => { for (let i = 0; i < 500; i++) await save(store, 'a', i) }, /full/)
})

test('a connection to another database can be a class', async () => {
  class Connection {
    db = new DatabaseSync(':memory:')
    dialect = SQLITE
    constructor() { for (const migration of MIGRATIONS) this.db.exec(migration) }
    async batch(statements: SqlStatement[]) { return statements.map(({ sql, values }) => this.db.prepare(sql).all(...values)) }
  }
  const store = sqlStore(new Connection())
  await name(store, 'a', 'Ann')
  await save(store, 'a', 500)
  assert.deepEqual(await top(store), [['Ann', 500]])
})

test('something that isn’t an open database says so', () => {
  for (const wrong of ['scores.db', undefined, {}]) assert.throws(() => sqliteStore(wrong as never), /sqliteStore needs an open database, such as new DatabaseSync\('scores\.db'\)/)
})

test('several programs can use one file at once, also a new one', async () => {
  const file = join(folder, 'shared.db')
  const script = `
    import { DatabaseSync } from 'node:sqlite'
    import { sqliteStore } from ${JSON.stringify(fileURLToPath(new URL('../src/sqlite.ts', import.meta.url)))}
    const store = sqliteStore(new DatabaseSync(process.argv[1]))
    const key = process.argv[2]
    await store.setName({ keyHash: key, name: key, fold: key, conn: key, now: 0, newId: key, rejoinSince: null, flag: { since: 0, from: 8 } })
    for (let i = 1; i <= 150; i++) await store.saveRun({ id: key + i, game: 'game', keyHash: key, conn: key, now: i, periods: { today: 'd', week: 'w', all: 'all' }, scores: [{ id: 'score', board: 'b', value: i, sort: -i }], keep: 10 })`
  await Promise.all(['one', 'two', 'three'].map((key) => new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, file, key], { stdio: ['ignore', 'ignore', 'pipe'] })
    let error = ''
    child.stderr.on('data', (chunk) => { error += chunk })
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(error))))
  })))
  const db = new DatabaseSync(file)
  assert.deepEqual((await top(sqliteStore(db))).sort(), [['one', 150], ['three', 150], ['two', 150]])
  assert.equal(db.prepare('SELECT count(*) AS n FROM runs').get()!.n, 450)
})

test('counting a rank stops at 1,000', async () => {
  const db = new DatabaseSync(':memory:')
  const store = sqliteStore(db)
  const many = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1005)'
  db.exec(`${many} INSERT INTO people (id, handle, fold, owner_key, created_at) SELECT 'p' || i, 'P' || i, 'p' || i, 'k' || i, 0 FROM n;
    ${many} INSERT INTO browsers (key_hash, person_id) SELECT 'k' || i, 'p' || i FROM n;
    ${many} INSERT INTO bests (board_key, period, person_id, value, sort_value, achieved_at, run_id) SELECT 'b', 'all', 'p' || i, 1000 + i, -1000 - i, 0, 's' || i FROM n`)
  await name(store, 'a')
  assert.deepEqual(await save(store, 'a', 60), { boards: { score: { today: 1, week: 1, all: 1001, newBest: true } } })
  const rank = async (keyHash: string) => (await store.standing({ board: 'b', period: 'all', keyHash }))!.rank
  assert.deepEqual([await rank('a'), await rank('k6')], [1001, 1000])
})
