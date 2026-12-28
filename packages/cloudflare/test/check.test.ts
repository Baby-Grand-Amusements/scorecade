import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Miniflare } from 'miniflare'
import { checkLive } from '../src/check.ts'
import { bindings, localTables, workerOptions } from '../src/runtime.ts'
import { makeTables } from '../src/tables.ts'
import { bundle, config, SECRET } from './helpers/runtime.ts'
import { freePort } from './helpers/port.ts'

async function live(t: TestContext, env: Record<string, unknown> = {}, script?: string) {
  const port = await freePort()
  const miniflare = new Miniflare(workerOptions({ script: script ?? await bundle(), port, env: { ...bindings({ secret: SECRET, dev: true }), ...env } }))
  t.after(() => miniflare.dispose())
  await miniflare.ready
  await makeTables(localTables(await miniflare.getD1Database('DB')))
  return `http://127.0.0.1:${port}`
}
const failed = (results: Awaited<ReturnType<typeof checkLive>>) => results.filter(({ ok }) => !ok).map(({ name }) => name)

test('all is well', async (t) => {
  const url = await live(t)
  const results = await checkLive({ url, config, patience: 0 })
  assert.deepEqual(failed(results), [], JSON.stringify(results))
  assert.deepEqual(results.map(({ name }) => name), ['a board loads', 'other websites are refused', 'the rate limiter works'])
})

test('it notices a limiter that lets everything through', async (t) => {
  const loose = { type: 'rate-limit', namespace: '9', simple: { limit: 100_000, period: 60 } }
  const results = await checkLive({ url: await live(t, { CONN_LIMIT: loose, NET_LIMIT: loose }), config, patience: 0 })
  assert.deepEqual(failed(results), ['the rate limiter works'])
  assert.match(results.at(-1)!.detail, /one person could fill your boards/)
})

test('it notices another service at the address, and one that lets anyone in', async (t) => {
  const open = await live(t, {}, 'export default { fetch: () => Response.json({ rows: [] }, { headers: { "Access-Control-Allow-Origin": "*" } }) }')
  assert.deepEqual(failed(await checkLive({ url: open, config, patience: 0 })), ['a board loads', 'other websites are refused', 'the rate limiter works'])
})

test('it notices a workers.dev address that should be off', async (t) => {
  const url = await live(t)
  const results = await checkLive({ url, config, patience: 0, off: url })
  assert.deepEqual(failed(results), ['the workers.dev address is off'])
  assert.deepEqual(failed(await checkLive({ url, config, patience: 0, off: `http://127.0.0.1:${await freePort()}` })), [])
})

test('an address that isn’t known yet is only a matter of waiting', async () => {
  const [only, ...others] = await checkLive({ url: 'https://scores.scorecade.invalid', config, patience: 0 })
  assert.deepEqual([only!.name, only!.ok, others], ['this computer can find the address', false, []])
  assert.match(only!.detail, /for about half an hour.*npm run check/)
})
