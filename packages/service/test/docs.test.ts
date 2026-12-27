import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STATUS } from '../src/service.ts'
import { api } from './helpers/docs.ts'
import { config, key, setup, SITE } from './helpers/service.ts'

const GAME = { boards: { score: { name: 'High score' } } }

test('every request in the API page gets the answer it shows', async () => {
  const { service, advance } = setup({ config: { ...config, games: { 'ann-space-race': GAME } } })
  let ticket = ''
  let asked = 0
  for (const [index, { language, code }] of api.blocks.entries()) {
    if (language !== 'http') continue
    asked++
    const [first, ...lines] = code.trim().split('\n')
    const [method, path] = first!.split(' ')
    const body = lines.find((line) => line.startsWith('{'))?.replace('<ticket>', ticket)
    const headers = lines.filter((line) => /^[A-Z][\w-]+: /.test(line)).map((line) => line.replace('<key>', key(1)).split(': ') as [string, string])
    if (path === '/v1/scores') advance(60_000)
    const response = await service.fetch(new Request(`https://my-site.example/scores${path}`, { method, headers: [...headers, ['Origin', SITE]], body }), { address: '203.0.113.5' })
    const text = await response.text()
    const next = api.blocks[index + 1]
    if (next?.language !== 'json') {
      assert.deepEqual([response.status, text], [204, ''], first)
      continue
    }
    const [got, shown] = [JSON.parse(text), JSON.parse(next.code)]
    if (got.ticket) ticket = got.ticket
    // Everything as shown, except what is made up each time.
    const steady = (value: any) => JSON.parse(JSON.stringify(value), (name, inner) => (['ticket', 'id', 'tag'].includes(name) ? typeof inner : inner))
    assert.deepEqual(steady(got), steady(shown), first)
  }
  assert.equal(asked, 6)
})

test('its table lists every code, with the right status', () => {
  const rows = [...api.text.matchAll(/^\| `(\w+)` \| (\d+) \|/gm)].map(([, code, status]) => [code, Number(status)])
  assert.deepEqual(Object.fromEntries(rows), STATUS)
})
