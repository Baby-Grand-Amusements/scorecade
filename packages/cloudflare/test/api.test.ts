import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { sqlStore } from '@scorecade/service/sql'
import { SQLITE } from '@scorecade/service/sqlite'
import { storeTests } from '@scorecade/service/testing'
import { cloudflare } from '../src/api.ts'
import { makeTables, readTables } from '../src/tables.ts'
import { ACCOUNT, DATABASE, pretendApi, TOKEN } from './helpers/api.ts'
import { freePort } from './helpers/port.ts'

async function world(t: TestContext) {
  const pretend = await pretendApi(t)
  const { address } = pretend
  const api = cloudflare({ token: TOKEN, accountId: ACCOUNT, address })
  return { ...pretend, api, tables: api.tables(DATABASE) }
}

test('every store test passes through the API, where each value is text', async (t) => {
  const { db, tables, asked } = await world(t)
  await makeTables(tables)
  const store = sqlStore({ dialect: SQLITE, batch: tables.query })
  for (const { name, run } of storeTests)
    await t.test(name, () => {
      for (const table of ['people', 'browsers', 'connections', 'bests', 'runs']) db.exec(`DELETE FROM ${table}`)
      return run(store)
    })
  assert.ok(asked.length > 100)
  // Numbers are still numbers in the database.
  await store.setName({ keyHash: 'k', name: 'Ann', fold: 'ann', conn: 'c', now: 5, newId: 'a', rejoinSince: null, flag: { since: 0, from: 8 } })
  assert.deepEqual({ ...db.prepare('SELECT typeof(created_at) AS made, typeof(flagged) AS flagged, typeof(id) AS id FROM people').get() }, { made: 'integer', flagged: 'integer', id: 'text' })
})

test('values travel apart from the SQL, also nothing and awkward text', async (t) => {
  const { tables, asked } = await world(t)
  const values = ["it's; DROP TABLE people; --?1", null, 5, -1.5, '']
  const [rows] = await tables.query([{ sql: 'SELECT ?1 AS a, ?2 AS b, ?3 AS c, ?4 AS d, ?5 AS e, ?1 AS again', values }])
  assert.deepEqual({ ...rows![0] }, { a: values[0], b: null, c: 5, d: -1.5, e: '', again: values[0] })
  assert.ok(!asked[0]!.body.batch[0].sql.includes('DROP'))
})

test('the tables are made through it, and a failed change is undone', async (t) => {
  const { db, tables } = await world(t)
  assert.equal((await readTables(tables)).missing.length, 2)
  db.exec('CREATE TABLE runs (id TEXT)')
  await assert.rejects(makeTables(tables), /Cloudflare: table runs already exists: SQLITE_ERROR/)
  assert.equal((await readTables(tables)).missing.length, 2)
  db.exec('DROP TABLE runs')
  assert.deepEqual(await makeTables(tables), ['0001_start.sql', '0002_earlier_bests.sql'])
  assert.deepEqual(await readTables(tables), { missing: [], later: [] })
})

test('it knows the account’s Workers and its workers.dev name', async (t) => {
  const { api, state } = await world(t)
  assert.deepEqual([await api.workers(), await api.subdomain()], [[], 'me'])
  state.workers = ['blog', 'scorecade']
  state.subdomain = null
  assert.deepEqual([await api.workers(), await api.subdomain()], [['blog', 'scorecade'], null])
})

test('it knows which database a Worker has, and doesn’t guess when nobody answers', async (t) => {
  const { api, state } = await world(t)
  assert.equal(await api.databaseOf('scorecade'), null, 'no such Worker')
  state.workers = ['scorecade']
  assert.equal(await api.databaseOf('scorecade'), null, 'no database')
  state.database = DATABASE
  assert.equal(await api.databaseOf('scorecade'), DATABASE)
  state.instead = { status: 502, text: '<html>Bad gateway</html>' }
  await assert.rejects(api.databaseOf('scorecade'), /status 502/)
})

test('what goes wrong is said in one sentence, without the token', async (t) => {
  const { address, state, api } = await world(t)
  const wrong = async (token: string, to = address) => {
    const error = await cloudflare({ token, accountId: ACCOUNT, address: to }).workers().then(() => assert.fail('no error'), (error: Error) => error)
    assert.ok(!`${error.stack}${String(error.cause)}`.includes(token), error.stack)
    return error.message
  }
  assert.match(await wrong('someone-elses'), /^Cloudflare refused the token: Authentication error\. Check CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in \.env, and the token's permissions in the README\.$/)
  assert.match(await wrong('two\nlines'), /^Cloudflare couldn't be reached \(TypeError\)\.$/)
  assert.match(await wrong(TOKEN, `http://127.0.0.1:${await freePort()}`), /^Cloudflare couldn't be reached \(ECONNREFUSED\)\.$/)
  state.instead = { status: 502, text: '<html>Bad gateway</html>' }
  await assert.rejects(api.subdomain(), /^Error: Cloudflare answered with status 502\. Try again in a while\.$/)
  state.instead = { status: 200, text: 'null' }
  await assert.rejects(api.workers(), /^Error: Cloudflare answered with status 200\. Try again in a while\.$/)
})
