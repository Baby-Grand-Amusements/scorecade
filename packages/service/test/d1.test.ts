import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { sqlStore } from '../src/sql.ts'
import type { Store } from '../src/store.ts'
import { storeTests } from '../src/testing.ts'
import { batch, connect, startD1 } from './helpers/d1.ts'

// The same base store on Cloudflare's database. Only the connection differs from SQLite.
const { db, empty, close } = await startD1()
after(close)
beforeEach(empty)

for (const { name, run } of storeTests) test(name, () => run(sqlStore(connect(db))))

const NOON = Date.UTC(2026, 11, 23, 12)
const name = (store: Store, keyHash: string, fold: string) =>
  store.setName({ keyHash, name: fold, fold, conn: 'home', now: NOON, newId: `id ${keyHash}`, rejoinSince: NOON - 1, flag: { since: NOON - 1, from: 8 } })

test('counting a rank reads one row for each player ahead, because D1 bills by rows read', async () => {
  const many = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1005)'
  await batch(db, [
    db.prepare(`${many} INSERT INTO people (id, handle, fold, owner_key, created_at) SELECT 'p' || i, 'P' || i, 'p' || i, 'k' || i, 0 FROM n`),
    db.prepare(`${many} INSERT INTO bests (board_key, period, person_id, value, sort_value, achieved_at, run_id)
      SELECT 'b', 'all', 'p' || i, 1000 + i, -1000 - i, 0, 's' || i FROM n`)
  ])
  let read = 0
  const store = sqlStore(connect(db, (rows) => { read += rows }))
  await name(store, 'a', 'ann')
  read = 0
  await store.saveRun({ id: 'r', game: 'g', keyHash: 'a', conn: 'c', now: NOON, periods: { today: 'd', week: 'w', all: 'all' }, scores: [{ id: 's', board: 'b', value: 60, sort: -60 }], keep: 10 })
  assert.ok(read > 1000 && read < 1100, `${read} rows read to save`)
  read = 0
  assert.deepEqual(await store.standing({ board: 'b', period: 'all', keyHash: 'a' }), { rank: 1001, value: 60 })
  assert.ok(read < 1100, `${read} rows read for a place`)
  read = 0
  await store.top({ board: 'b', period: 'all', limit: 50 })
  assert.ok(read <= 110, `${read} rows read for the top 50`)
})

test('a new player costs few rows, however many came before them', async () => {
  const many = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1500)'
  const people = 'INSERT INTO people (id, handle, fold, owner_key, conn, created_at)'
  await batch(db, [
    db.prepare(`${many} ${people} SELECT 'p' || i, 'P', 'p' || i, 'k' || i, 'home', ?1 FROM n`).bind(NOON),
    db.prepare(`${many} INSERT INTO connections (conn, person_id, seen_at) SELECT 'home', 'p' || i, ?1 FROM n`).bind(NOON),
    db.prepare(`${many} ${people} SELECT 'c' || i, 'Cat', 'cat', 'd' || i, 'x' || i, ?1 FROM n`).bind(NOON) // a popular name, used elsewhere
  ])
  let read = 0
  const store = sqlStore(connect(db, (rows) => { read += rows }))
  for (const [key, fold] of [['a', 'ann'], ['b', 'cat']] as const) {
    read = 0
    await name(store, key, fold)
    assert.ok(read < 500, `${fold}: ${read} rows read`)
  }
  const { results } = await db.prepare("SELECT sum(flagged) AS n FROM people WHERE owner_key IN ('a', 'b')").all()
  assert.equal(results[0]!.n, 2) // far more than eight that day
  assert.equal((await name(store, 'e', 'p7')).id, 'p7')
})
