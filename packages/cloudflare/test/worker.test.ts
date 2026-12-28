import { test } from 'node:test'
import assert from 'node:assert/strict'
import { periodKeys } from '../../scorecade/src/rules.ts'
import { createWorker, type Env } from '../src/index.ts'
import { bundle, config, SITE, start } from './helpers/runtime.ts'

const board = '/v1/boards/demo/points'

test('every store test passes on D1, in Cloudflare’s runtime', async (t) => {
  const { miniflare } = await start(t, {
    script: await bundle(`
      import { d1Store } from '@scorecade/cloudflare'
      import { storeTests } from '@scorecade/service/testing'
      const TABLES = ['people', 'browsers', 'connections', 'bests', 'runs']
      export default {
        async fetch(request, { DB }) {
          const failed = []
          for (const { name, run } of storeTests) {
            await DB.batch(TABLES.map((table) => DB.prepare('DELETE FROM ' + table)))
            await run(d1Store(DB)).catch((error) => failed.push(name + ': ' + error.message))
          }
          return Response.json({ ran: storeTests.length, failed })
        }
      }`)
  })
  const { ran, failed } = await (await miniflare.dispatchFetch('https://scores.example/')).json() as { ran: number; failed: string[] }
  assert.deepEqual(failed, [])
  assert.ok(ran > 25, `${ran} tests`)
})

test('a visit, from the first run to a place on the board', async (t) => {
  const { call, name, play } = await start(t)
  assert.equal((await call('OPTIONS', '/v1/runs')).status, 204)
  assert.equal((await play(1, { points: 500 })).status, 409, 'no name yet')
  const { id, tag } = (await name(1, 'Ann')).body
  const saved = await play(1, { points: 500 })
  assert.deepEqual([saved.status, saved.headers.get('access-control-allow-origin')], [200, SITE])
  assert.deepEqual(saved.body.boards.points, { today: 1, week: 1, all: 1, newBest: true })
  assert.deepEqual((await call('GET', board)).body.rows, [{ rank: 1, id, handle: 'Ann', tag, value: 500 }])
  assert.equal((await play(1, { points: 2_000_000 })).status, 422)
  assert.equal((await call('POST', '/v1/runs', { body: { game: 'demo' }, origin: 'https://evil.test' })).status, 403)
  assert.equal((await call('DELETE', '/v1/player', { player: 1 })).status, 204)
  assert.deepEqual((await call('GET', board)).body.rows, [])
})

test('visitors are told apart by the address that Cloudflare gives', async (t) => {
  const { name } = await start(t)
  const { id } = (await name(1, 'Ann')).body
  assert.equal((await name(2, 'Ann', { address: '198.51.100.7' })).body.joined, false)
  assert.deepEqual([(await name(3, 'Ann')).body.id, (await name(4, 'Ann')).body.joined], [id, true])
})

test('Cloudflare’s limiter slows down a player who sends too much', async (t) => {
  const { name } = await start(t)
  // It counts by the minute, so this must not start just before a new one.
  while (Date.now() % 60_000 > 50_000) await new Promise((resolve) => setTimeout(resolve, 250))
  const answers: number[] = []
  for (let i = 0; i < 14; i++) answers.push((await name(1, 'Ann')).status)
  assert.deepEqual(answers, [...Array(12).fill(200), 429, 429])
  assert.equal((await name(2, 'Bob')).status, 200, 'someone else')
})

const slot = () => Math.floor(Date.now() / 15_000)
// Top rows are kept until the next quarter of a minute, so this must not start just before it.
const early = async () => { while (Date.now() % 15_000 > 9_000) await new Promise((resolve) => setTimeout(resolve, 250)) }

test('top rows are kept in Cloudflare’s cache, and a new score shows at once', async (t) => {
  const { miniflare, db, call, name, play } = await start(t)
  await name(1, 'Ann')
  await early()
  const kept = async () =>
    (await (await miniflare.getCaches() as unknown as { default: Cache }).default.match(`https://scores.example/cache/rows/demo/points@1/${periodKeys(Date.now(), false).today}/${slot()}`))?.text()
  const shown = async () => (await call('GET', board)).body.rows.map(({ value }: { value: number }) => value)
  assert.deepEqual([await kept(), await shown()], [undefined, []])
  assert.equal(await kept(), '[]')
  await play(1, { points: 500 })
  assert.deepEqual(await shown(), [500])
  await db.prepare('UPDATE bests SET value = 501').run()
  assert.deepEqual(await shown(), [500], 'from the cache')
  await play(1, { points: 600 })
  assert.deepEqual(await shown(), [600])
})

test('a visitor without https doesn’t give this copy of the Worker a cache of its own', async (t) => {
  const { miniflare } = await start(t)
  await early()
  const visit = await miniflare.dispatchFetch(`http://scores.example${board}`, { headers: { origin: SITE, 'cf-connecting-ip': '203.0.113.5' } })
  assert.equal(visit.status, 200)
  const caches = await miniflare.getCaches() as unknown as { default: Cache }
  const kept = await caches.default.match(`https://scores.example/cache/rows/demo/points@1/${periodKeys(Date.now(), false).today}/${slot()}`)
  assert.equal(await kept?.text(), '[]')
})

test('on workers.dev, where that cache isn’t promised, they are kept in memory', async (t) => {
  const { miniflare, db, call, name, play } = await start(t)
  const options = { host: 'scorecade.me.workers.dev' }
  await name(1, 'Ann', options)
  await play(1, { points: 500 }, options)
  await early()
  const shown = async () => (await call('GET', board, options)).body.rows.map(({ value }: { value: number }) => value)
  assert.deepEqual(await shown(), [500])
  await db.prepare('UPDATE bests SET value = 501').run()
  assert.deepEqual(await shown(), [500], 'from memory')
  const caches = await miniflare.getCaches() as unknown as { default: Cache }
  assert.equal(await caches.default.match(`https://${options.host}/cache/rows/demo/points@1/${periodKeys(Date.now(), false).today}/${slot()}`), undefined)
})

test('the daily cleanup deletes what is old', async (t) => {
  const { miniflare, db } = await start(t)
  const run = (id: string, daysAgo: number) =>
    db.prepare("INSERT INTO runs (id, game, created_at) VALUES (?1, 'demo', ?2)").bind(id, Date.now() - daysAgo * 86_400_000).run()
  await Promise.all([run('old', 8), run('new', 1)])
  await (await miniflare.getWorker() as unknown as { scheduled(event: object): Promise<unknown> }).scheduled({ cron: '17 4 * * *' })
  assert.deepEqual((await db.prepare('SELECT id FROM runs').all()).results, [{ id: 'new' }])
})

test('only a developer’s own computer lets localhost in', async (t) => {
  const [live, dev] = [await start(t), await start(t, { env: { DEV: { type: 'text', value: '1' } } })]
  const local = { origin: 'http://localhost:5173', address: '127.0.0.1', body: { game: 'demo' } }
  assert.deepEqual([(await live.call('POST', '/v1/runs', local)).status, (await dev.call('POST', '/v1/runs', local)).status], [403, 201])
  assert.equal((await live.call('POST', '/v1/runs', { ...local, origin: SITE })).status, 503, 'not a visitor’s address')
})

test('a Worker that wasn’t set up right says what it is missing', async () => {
  const all = Object.fromEntries(['DB', 'SIGNING_SECRET', 'PLAYER_LIMIT', 'CONN_LIMIT', 'NET_LIMIT', 'RUN_LIMIT'].map((name) => [name, {}])) as unknown as Env
  for (const name of Object.keys(all)) {
    const { fetch, scheduled } = createWorker(config)
    const env = { ...all, [name]: undefined } as unknown as Env
    const says = new RegExp(`the Worker needs ${name}, as in infra/main\\.tf`)
    await assert.rejects(async () => fetch(new Request('https://scores.example/'), env, { waitUntil() {} }), says)
    await assert.rejects(async () => scheduled({}, env), says)
  }
})

test('wrong settings stop it from starting', () => {
  assert.throws(() => createWorker({ ...config, sites: ['me.github.io'] }), /isn't a full address\. Use "https:\/\/me\.github\.io"/)
  // @ts-expect-error: a config is needed
  assert.throws(() => createWorker(), /the service needs its settings/)
})
