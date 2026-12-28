import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { memoryCache } from '../src/cache.ts'
import { createService, LIMITS } from '../src/index.ts'
import { memoryLimiter } from '../src/limits.ts'
import type { Store } from '../src/store.ts'
import { config, key, NOON, SECRET, setup, SITE } from './helpers/service.ts'

type Answer = Awaited<ReturnType<ReturnType<typeof setup>['call']>>
const outcome = ({ status, body }: Answer) => [status, body?.error]
const DAY = 86_400_000

// What the service writes to the log during a test.
function listen(t: TestContext) {
  const lines: string[] = []
  t.mock.method(console, 'error', (...parts: unknown[]) => { lines.push(parts.map((part) => (part instanceof Error ? `${part.stack}` : String(part))).join(' ')) })
  return lines
}

// The same as the service the first five games use

test('a full run: ticket, handle, score, board, own row', async () => {
  const { call, ticket, name, advance } = setup()
  const started = await call('POST', '/v1/runs', { body: { game: 'night-shift' } })
  assert.equal(started.status, 201)
  assert.deepEqual(Object.keys(started.body), ['ticket'])

  const named = await name(1, '  Tuna  Queen ')
  assert.equal(named.status, 200)
  const { id, tag } = named.body
  assert.deepEqual(named.body, { id, handle: 'Tuna Queen', tag, joined: false })
  assert.match(id, /^[0-9a-f]{16}$/)
  assert.equal(tag, id.slice(-3).toUpperCase())

  advance(40_000)
  const posted = await call('POST', '/v1/scores', { player: 1, body: { ticket: started.body.ticket, scores: { rush: 18_450 } } })
  assert.equal(posted.status, 200)
  assert.deepEqual(posted.body, { boards: { rush: { today: 1, week: 1, all: 1, newBest: true } } })

  const board = await call('GET', '/v1/boards/night-shift/rush')
  assert.equal(board.status, 200)
  assert.deepEqual(board.body, {
    board: { name: 'Rush', format: 'points', better: 'high' },
    rows: [{ rank: 1, id, handle: 'Tuna Queen', tag, value: 18_450 }]
  })
  assert.deepEqual(['content-type', 'cache-control', 'x-content-type-options'].map((header) => board.headers.get(header)),
    ['application/json; charset=utf-8', 'no-store', 'nosniff'])

  const me = '/v1/boards/night-shift/rush/me?period=all'
  assert.deepEqual((await call('GET', me, { player: 1 })).body, { rank: 1, value: 18_450 })
  assert.deepEqual((await call('GET', me, { player: 2 })).body, { rank: null })
  assert.deepEqual(outcome(await call('GET', me)), [401, 'key_required'])
  assert.ok(await ticket())
})

test('board details include units and labels', async () => {
  const { call } = setup()
  assert.deepEqual((await call('GET', '/v1/boards/demo/count')).body.board, { name: 'Rounds', format: 'count', better: 'high', unit: 'cleared' })
  assert.equal((await call('GET', '/v1/boards/demo/stage')).body.board.labels[1], 'Mire')
})

test('a low time beats a high one', async () => {
  const { call, name, play } = setup()
  await name(1, 'Ann')
  await name(2, 'Bob')
  await play(1, { time: 50_000 })
  assert.deepEqual((await play(2, { time: 40_000 })).body.boards.time, { today: 1, week: 1, all: 1, newBest: true })
  assert.deepEqual((await call('GET', '/v1/boards/demo/time')).body.rows.map(({ handle, value }: { handle: string; value: number }) => [handle, value]), [['Bob', 40_000], ['Ann', 50_000]])
})

test('posting without a handle returns handle_required and leaves the ticket usable', async () => {
  const { call, ticket, name, advance } = setup()
  const issued = await ticket()
  advance(60_000)
  const post = () => call('POST', '/v1/scores', { player: 1, body: { ticket: issued, scores: { points: 500 } } })
  assert.deepEqual(outcome(await post()), [409, 'handle_required'])
  await name(1, 'Ann')
  assert.equal((await post()).status, 200)
})

test('one ticket posts to two boards; if either value is refused, neither is stored', async () => {
  const { play, name, db } = setup()
  await name(1, 'Ann')
  assert.deepEqual(outcome(await play(1, { coins: 40, time: 5 }, { game: 'taxi' })), [422, 'score_refused'])
  assert.equal(db.prepare('SELECT count(*) AS n FROM bests').get()!.n, 0)
  const both = await play(1, { coins: 40, time: 55_000 }, { game: 'taxi' })
  assert.deepEqual(Object.keys(both.body.boards), ['coins', 'time'])
})

test('a run shorter than the game allows is refused', async () => {
  const { play, name } = setup()
  await name(1, 'Ann')
  assert.deepEqual(outcome(await play(1, { classic: 500 }, { game: 'night-shift', seconds: 54 })), [422, 'score_refused'])
  assert.equal((await play(1, { classic: 500 }, { game: 'night-shift', seconds: 55 })).status, 200)
})

test('refuses reused, expired, altered and wrong-game tickets', async () => {
  const { call, ticket, name, advance } = setup()
  await name(1, 'Ann')
  await name(2, 'Bob', { address: '203.0.113.6' })
  const issued = await ticket()
  advance(60_000)
  const post = (player: number, options = {}) => call('POST', '/v1/scores', { player, body: { ticket: issued, scores: { points: 500 }, ...options } })
  const first = await post(1)
  assert.equal(first.status, 200)
  assert.deepEqual((await post(1)).body, first.body) // a retry gets the original answer
  assert.deepEqual(outcome(await post(2)), [409, 'ticket_used'])
  const altered = (issued[0] === 'a' ? 'b' : 'a') + issued.slice(1)
  assert.deepEqual(outcome(await post(1, { ticket: altered })), [422, 'ticket_invalid'])
  assert.deepEqual(outcome(await post(1, { scores: { rush: 500 } })), [404, 'not_found'])
  advance(DAY)
  assert.deepEqual(outcome(await post(1)), [410, 'ticket_expired'])
})

test('refuses unknown boards, extra fields, non-JSON, arrays and bodies over 2,048 bytes', async () => {
  const { call, ticket } = setup()
  const issued = await ticket()
  const refused: [string, string, unknown, number, string][] = [
    ['POST', '/v1/runs', { game: 'nope' }, 404, 'not_found'],
    ['POST', '/v1/runs', { game: 'constructor' }, 404, 'not_found'],
    ['POST', '/v1/runs', { game: 'demo', extra: 1 }, 400, 'bad_request'],
    ['POST', '/v1/runs', { game: 7 }, 400, 'bad_request'],
    ['POST', '/v1/runs', {}, 400, 'bad_request'],
    ['POST', '/v1/runs', 'not json', 400, 'bad_request'],
    ['POST', '/v1/runs', '', 400, 'bad_request'],
    ['POST', '/v1/runs', undefined, 400, 'bad_request'],
    ['POST', '/v1/runs', 'null', 400, 'bad_request'],
    ['POST', '/v1/runs', ['demo'], 400, 'bad_request'],
    ['POST', '/v1/runs', { game: 'demo', pad: 'x'.repeat(2048) }, 413, 'too_large'],
    ['POST', '/v1/scores', { ticket: issued, scores: {} }, 400, 'bad_request'],
    ['POST', '/v1/scores', { ticket: issued, scores: [1] }, 400, 'bad_request'],
    ['POST', '/v1/scores', { ticket: issued, scores: { points: '500' } }, 422, 'score_refused'],
    ['POST', '/v1/scores', { ticket: issued, scores: { nope: 500 } }, 404, 'not_found'],
    ['POST', '/v1/scores', { ticket: issued, scores: { constructor: 500 } }, 404, 'not_found'],
    ['POST', '/v1/scores', { ticket: issued }, 400, 'bad_request'],
    ['PUT', '/v1/player', { handle: 'Ann', fresh: 'yes' }, 400, 'bad_request'],
    ['PUT', '/v1/player', { handle: 'shit' }, 422, 'handle_refused'],
    ['PUT', '/v1/player', { handle: 7 }, 422, 'handle_refused'],
    ['GET', '/v1/boards/demo/nope', undefined, 404, 'not_found'],
    ['GET', '/v1/boards/demo/points?period=year', undefined, 400, 'bad_request'],
    ['GET', '/v1/boards/demo/points?limit=0', undefined, 400, 'bad_request'],
    ['GET', '/v1/boards/demo/points?limit=51', undefined, 400, 'bad_request'],
    ['GET', '/v1/boards/demo/points?limit=1e1', undefined, 400, 'bad_request'],
    ['GET', '/v1/nope', undefined, 404, 'not_found'],
    ['GET', '/', undefined, 404, 'not_found'],
    ['PATCH', '/v1/player', {}, 404, 'not_found']
  ]
  let player = 100
  for (const [method, path, body, status, error] of refused) {
    const response = await call(method, path, { body, player: ++player })
    assert.deepEqual([...outcome(response), Object.keys(response.body)], [status, error, ['error']], `${method} ${path} ${JSON.stringify(body)?.slice(0, 60)}`)
  }
})

test('a body is cut off by its real size, whatever Content-Length says', async () => {
  const { service } = setup()
  let sent = 0
  const body = new ReadableStream({ pull: (controller) => { controller.enqueue(new Uint8Array(1000).fill(120)); sent++ } })
  const request = new Request('https://scores.example/v1/runs', { method: 'POST', duplex: 'half', body, headers: { origin: SITE, 'content-length': '10' } } as RequestInit)
  assert.equal((await service.fetch(request, { address: '203.0.113.5' })).status, 413)
  assert.ok(sent < 10, `${sent} pieces read`)
})

test('writes need a valid player key, and it is only read from the header', async () => {
  const { call } = setup()
  const body = { handle: 'Ann' }
  for (const authorization of [undefined, 'Player short', `Bearer ${key(1)}`, `Player ${key(1).toUpperCase().replace('0', 'A')}`])
    assert.deepEqual(outcome(await call('PUT', '/v1/player', { body, headers: authorization ? { authorization } : {} })), [401, 'key_required'])
  assert.deepEqual(outcome(await call('PUT', `/v1/player?key=${key(1)}`, { body })), [401, 'key_required'])
  assert.deepEqual(outcome(await call('DELETE', '/v1/player')), [401, 'key_required'])
})

test('only pages on the sites in the settings are allowed', async () => {
  const { call } = setup()
  const board = '/v1/boards/demo/points'
  for (const origin of [SITE, 'https://games.example']) {
    const response = await call('GET', board, { origin })
    assert.equal(response.status, 200, origin)
    assert.equal(response.headers.get('access-control-allow-origin'), origin)
    assert.match(response.headers.get('vary')!, /origin/i)
    assert.equal(response.headers.get('access-control-allow-credentials'), null)
  }
  for (const origin of ['https://evil.test', `${SITE}.evil.test`, 'http://me.github.io', `${SITE}:444`, 'null', 'http://localhost:4000', 'http://127.0.0.1:4000']) {
    const response = await call('GET', board, { origin })
    assert.deepEqual(outcome(response), [403, 'origin_refused'], origin)
    assert.equal(response.headers.get('access-control-allow-origin'), null)
    assert.equal((await call('POST', '/v1/runs', { origin, body: { game: 'demo' } })).status, 403)
    assert.equal((await call('OPTIONS', '/v1/runs', { origin })).status, 403)
  }
  assert.equal((await call('GET', board, { origin: null })).status, 200)
  assert.deepEqual(outcome(await call('POST', '/v1/runs', { origin: null, body: { game: 'demo' } })), [403, 'origin_refused'])
})

test('preflight allows Authorization and Content-Type for 7200 seconds', async () => {
  const { call } = setup()
  const response = await call('OPTIONS', '/v1/player')
  assert.equal(response.status, 204)
  const header = (name: string) => response.headers.get(name)!
  assert.equal(header('access-control-allow-origin'), SITE)
  assert.match(header('access-control-allow-headers'), /authorization/i)
  assert.match(header('access-control-allow-headers'), /content-type/i)
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) assert.ok(header('access-control-allow-methods').includes(method))
  assert.equal(header('access-control-max-age'), '7200')
})

test('errors can be read by an allowed page', async () => {
  const { call } = setup()
  assert.equal((await call('GET', '/v1/boards/demo/nope')).headers.get('access-control-allow-origin'), SITE)
})

test('a cached board carries the caller’s own CORS header, not the first caller’s', async () => {
  const { call } = setup()
  for (const origin of [SITE, 'https://games.example'])
    assert.equal((await call('GET', '/v1/boards/demo/points', { origin })).headers.get('access-control-allow-origin'), origin)
})

test('a board response is reused for 15 seconds and never includes keys, hashes or connection data', async () => {
  const { call, name, play, db, advance } = setup()
  const { id } = (await name(1, 'Ann')).body
  await play(1, { points: 500 })
  const board = async (query = '') => call('GET', `/v1/boards/demo/points${query}`)
  const first = await board()
  assert.equal(first.body.rows[0].handle, 'Ann')
  db.exec("UPDATE people SET handle = 'Changed'")
  advance(5_000)
  assert.equal((await board()).body.rows[0].handle, 'Ann')
  assert.equal((await board('?limit=5')).body.rows[0].handle, 'Ann')
  advance(15_000)
  assert.equal((await board()).body.rows[0].handle, 'Changed')

  const person = db.prepare('SELECT owner_key, conn FROM people').get() as Record<string, string>
  for (const secret of [key(1), person.owner_key!, person.conn!, '203.0.113.5']) assert.ok(!first.text.includes(secret))
  assert.deepEqual(Object.keys(first.body.rows[0]), ['rank', 'id', 'handle', 'tag', 'value'])
  assert.equal(first.body.rows[0].id, id)
})

test('a new name shows on the board straight away, and so does leaving', async () => {
  const { call, name, play } = setup()
  await name(1, 'Ann')
  await play(1, { points: 500, count: 3 })
  const names = async () => {
    const seen = []
    for (const board of ['points', 'count'])
      for (const period of ['today', 'week', 'all']) seen.push(...(await call('GET', `/v1/boards/demo/${board}?period=${period}`)).body.rows.map(({ handle }: { handle: string }) => handle))
    return seen
  }
  assert.deepEqual(await names(), Array(6).fill('Ann'))
  await name(1, 'Zed')
  assert.deepEqual(await names(), Array(6).fill('Zed'))
  await call('DELETE', '/v1/player', { player: 1 })
  assert.deepEqual(await names(), [])
})

test('a posted score shows on the board straight away', async () => {
  const { call, name, play } = setup()
  await name(1, 'Ann')
  await play(1, { points: 500 })
  const rows = async (period: string) => (await call('GET', `/v1/boards/demo/points?period=${period}`)).body.rows
  for (const period of ['today', 'week', 'all']) assert.equal((await rows(period))[0].value, 500)
  await play(1, { points: 900 }, { seconds: 1 })
  for (const period of ['today', 'week', 'all']) assert.equal((await rows(period))[0].value, 900)
})

test('limit picks how many rows come back, ten by default', async () => {
  const { call, name, play } = setup({ limiter: () => true })
  for (let i = 1; i <= 12; i++) {
    await name(i, `P ${i}`)
    await play(i, { points: 100 - i })
  }
  const ranks = async (query: string) => (await call('GET', `/v1/boards/demo/points?period=all${query}`)).body.rows.map(({ rank }: { rank: number }) => rank)
  assert.deepEqual(await ranks(''), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  assert.deepEqual(await ranks('&limit=3'), [1, 2, 3])
  assert.equal((await ranks('&limit=50')).length, 12)
})

test('the 13th write in a minute from one player gets slow_down', async () => {
  const { name, call, advance } = setup()
  for (let i = 1; i <= 12; i++) assert.equal((await name(1, 'Ann')).status, 200, `write ${i}`)
  assert.deepEqual(outcome(await name(1, 'Ann')), [429, 'slow_down'])
  assert.equal((await name(2, 'Bob')).status, 200)
  assert.equal((await call('GET', '/v1/boards/demo/points', { player: 1 })).status, 200)
  advance(60_000)
  assert.equal((await name(1, 'Ann')).status, 200)
})

test('the 121st write in a minute from one connection gets slow_down, and others carry on', async () => {
  const { call } = setup()
  // Refused for having no key, but still counted.
  const write = (address: string) => call('POST', '/v1/scores', { address, body: {} })
  for (let i = 1; i <= 120; i++) assert.equal((await write('203.0.113.5')).status, 401, `write ${i}`)
  assert.deepEqual(outcome(await write('203.0.113.5')), [429, 'slow_down'])
  assert.equal((await write('203.0.113.9')).status, 401)
})

test('a class of 35 on one connection can choose names, post and start again within a minute', async () => {
  const { call, ticket, name, advance } = setup()
  const pupils = Array.from({ length: 35 }, (_, index) => index + 1)
  const tickets: string[] = []
  for (const pupil of pupils) tickets[pupil] = await ticket()
  advance(40_000)
  for (const pupil of pupils) {
    assert.equal((await name(pupil, `Pupil ${pupil}`)).status, 200, `name ${pupil}`)
    const posted = await call('POST', '/v1/scores', { player: pupil, body: { ticket: tickets[pupil], scores: { points: 100 + pupil } } })
    assert.equal(posted.status, 200, `post ${pupil}`)
    assert.equal((await call('GET', '/v1/boards/demo/points/me', { player: pupil })).status, 200, `own row ${pupil}`)
    assert.ok(await ticket(), `next run ${pupil}`)
  }
})

test('one network can’t get around the limits by changing its browser name', async () => {
  const { call } = setup()
  const agents = ['Edg/1', 'OPR/1', 'Firefox/1', 'Chrome/1', 'Safari/1'].map((browser) => ({ 'user-agent': `(Windows) ${browser}` }))
  const own = (i: number, address?: string) => call('GET', '/v1/boards/demo/points/me', { player: 1, headers: agents[i % agents.length]!, ...(address && { address }) })
  for (let i = 1; i <= 300; i++) assert.equal((await own(i)).status, 200, `read ${i}`)
  assert.deepEqual(outcome(await own(0)), [429, 'slow_down'])
  assert.deepEqual(outcome(await call('POST', '/v1/scores', { body: {}, headers: agents[1]! })), [429, 'slow_down'])
  assert.equal((await own(0, '203.0.113.9')).status, 200)
  assert.equal((await call('GET', '/v1/boards/demo/points')).status, 200) // cached, so not counted
})

test('starting runs has its own limit of 600 a minute for each network', async () => {
  const { call } = setup()
  const start = (address = '203.0.113.5') => call('POST', '/v1/runs', { address, body: { game: 'demo' } })
  for (let i = 1; i <= 600; i++) assert.equal((await start()).status, 201, `run ${i}`)
  assert.deepEqual(outcome(await start()), [429, 'slow_down'])
  assert.equal((await start('203.0.113.9')).status, 201)
  assert.equal((await call('POST', '/v1/scores', { body: {} })).status, 401)
})

test('clearing browser data and typing the same handle rejoins the player, unless fresh is set', async () => {
  const { name, call } = setup()
  const first = (await name(1, 'Ann')).body
  const again = (await name(2, 'ann')).body
  assert.deepEqual([again.id, again.joined], [first.id, true])
  const sibling = (await call('PUT', '/v1/player', { player: 3, body: { handle: 'Ann', fresh: true } })).body
  assert.equal(sibling.joined, false)
  assert.notEqual(sibling.id, first.id)
})

test('a player is recognized for 30 days', async () => {
  const { name, advance } = setup()
  const first = (await name(1, 'Ann')).body
  advance(30 * DAY)
  assert.equal((await name(2, 'Ann')).body.id, first.id)
  advance(30 * DAY + 1)
  assert.equal((await name(3, 'Ann')).body.joined, false)
})

test('the ninth new player from a connection in a day is flagged', async () => {
  const { name, db, advance } = setup()
  const flagged = () => (db.prepare('SELECT handle FROM people WHERE flagged = 1').all() as { handle: string }[]).map(({ handle }) => handle)
  for (let i = 1; i <= 8; i++) await name(i, `Cat ${i}`)
  assert.deepEqual(flagged(), [])
  await name(9, 'Cat 9')
  advance(DAY + 1)
  await name(10, 'Cat 10')
  assert.deepEqual(flagged(), ['Cat 9'])
})

test('forget me removes the player from the board', async () => {
  const { name, play, call } = setup()
  await name(1, 'Ann')
  await play(1, { points: 500 })
  const gone = await call('DELETE', '/v1/player', { player: 1 })
  assert.deepEqual([gone.status, gone.text], [204, ''])
  assert.deepEqual((await call('GET', '/v1/boards/demo/points')).body.rows, [])
  assert.equal((await call('DELETE', '/v1/player', { player: 1 })).status, 204) // asking twice is fine
})

test('a failing store returns 503 unavailable, and only the kind of error is logged', async (t) => {
  const logged = listen(t)
  const { call, db } = setup()
  db.exec('DROP TABLE people')
  const responses = [
    await call('GET', '/v1/boards/demo/points'),
    await call('PUT', '/v1/player', { player: 1, body: { handle: 'Ann' } })
  ]
  for (const response of responses) {
    assert.equal(response.status, 503)
    assert.equal(response.text, '{"error":"unavailable"}')
    assert.equal(response.headers.get('access-control-allow-origin'), SITE)
  }
  assert.equal(logged.length, 2)
  for (const line of logged) assert.match(line, /^Scorecade: .*\bError\b.*dev: true/)
  for (const secret of [key(1), '203.0.113.5', 'Ann', 'no such table']) assert.ok(!logged.join().includes(secret), secret)
})

// New here

test('while developing, the whole error is logged, and still not sent', async (t) => {
  const logged = listen(t)
  const { call, db } = setup({ dev: true })
  db.exec('DROP TABLE people')
  assert.equal((await call('GET', '/v1/boards/demo/points')).text, '{"error":"unavailable"}')
  assert.match(logged.join(), /no such table: people[^]*at /)
})

test('pages on this computer are only allowed while developing', async () => {
  const { call } = setup({ dev: true })
  for (const origin of ['http://localhost:4000', 'http://127.0.0.1:4000', 'http://localhost', SITE])
    assert.equal((await call('GET', '/v1/boards/demo/points', { origin })).headers.get('access-control-allow-origin'), origin)
  for (const origin of ['http://localhost.evil.test', 'http://evil.test/localhost', 'null'])
    assert.equal((await call('GET', '/v1/boards/demo/points', { origin })).status, 403, origin)
})

test('copies opened from a file are only allowed if the settings say so, and can’t rejoin a player, because any website can pretend to be one', async () => {
  const { name, call } = setup({ offlineCopies: true })
  const first = (await name(1, 'Ann')).body
  const other = (await name(2, 'Ann', { origin: 'null' })).body
  assert.equal(other.joined, false)
  assert.notEqual(other.id, first.id)
  assert.equal((await call('GET', '/v1/boards/demo/points', { origin: 'null' })).headers.get('access-control-allow-origin'), 'null')
})

test('it works under any path', async () => {
  const { call } = setup()
  const at = '/api/scores/v1'
  const { ticket } = (await call('POST', `${at}/runs`, { body: { game: 'demo' } })).body
  assert.equal((await call('PUT', `${at}/player`, { player: 1, body: { handle: 'Ann' } })).status, 200)
  assert.equal((await call('POST', `${at}/scores`, { player: 1, body: { ticket, scores: { points: 5 } } })).status, 200)
  assert.equal((await call('GET', `${at}/boards/demo/points`)).body.rows[0].value, 5)
  assert.equal((await call('GET', `${at}/boards/demo/points/me`, { player: 1 })).body.rank, 1)
  assert.equal((await call('DELETE', `${at}/player`, { player: 1 })).status, 204)
  assert.deepEqual(outcome(await call('GET', '/apiv1/boards/demo/points')), [404, 'not_found'])
})

test('without the visitor’s address boards can be read, everything that is counted is refused, and the log says why, once', async (t) => {
  const logged = listen(t)
  for (const address of [undefined, null, '', '203.0.113.5, 10.0.0.1', '203.0.113.5:4711', { hostname: '203.0.113.5' }] as (string | null)[]) {
    const { service } = setup()
    const ask = async (method: string, path: string, body?: object) => {
      const request = new Request(`https://scores.example${path}`, { method, headers: { origin: SITE, authorization: `Player ${key(1)}` }, body: body && JSON.stringify(body) })
      return (await service.fetch(request, address === undefined ? undefined : { address })).status
    }
    logged.length = 0
    assert.deepEqual([
      await ask('GET', '/v1/boards/demo/points'), await ask('POST', '/v1/runs', { game: 'demo' }), await ask('PUT', '/v1/player', { handle: 'Ann' }),
      await ask('POST', '/v1/scores', {}), await ask('GET', '/v1/boards/demo/points/me'), await ask('DELETE', '/v1/player')
    ], [200, 503, 503, 503, 503, 503], String(address))
    assert.equal(logged.length, 1)
    assert.match(logged[0]!, /needs each visitor's IP address, .*service\.fetch\(request, \{ address \}\)/)
    assert.ok(!logged[0]!.includes('4711'))
  }
})

test('IPv6 addresses count as an address', async () => {
  const { ticket } = setup()
  for (const address of ['2001:db8::1', '::ffff:203.0.113.5', 'fe80::1%en0']) assert.ok(await ticket('demo', { address }), address)
})

test('this computer’s own address is a proxy’s, unless you are developing', async (t) => {
  const logged = listen(t)
  for (const address of ['127.0.0.1', '127.0.1.1', '::1', '::ffff:127.0.0.1', '::FFFF:127.0.0.1']) {
    logged.length = 0
    const { name, call } = setup()
    assert.equal((await name(1, 'Ann', { address })).status, 503, address)
    assert.equal((await call('GET', '/v1/boards/demo/points', { address })).status, 200)
    assert.equal(logged.length, 1)
    assert.match(logged[0]!, /this computer's own address.*dev: true/)
    assert.equal((await setup({ dev: true }).name(1, 'Ann', { address })).status, 200, address)
  }
})

test('setup mistakes say what to change', () => {
  const store = {} as Store
  const wrong: [object | undefined, RegExp][] = [
    [undefined, /createService needs its options, such as createService\(\{ config, secret, store \}\)/],
    [{ config, store, secret: undefined }, /secret needs at least 32 characters that nobody can guess.*openssl rand -hex 32/],
    [{ config, store, secret: 'x'.repeat(31) }, /secret needs at least 32/],
    [{ config, secret: SECRET }, /needs a store, such as sqliteStore\(new DatabaseSync\('scores\.db'\)\)/],
    [{ config, secret: SECRET, store }, /needs a store/],
    [{ config: {}, secret: SECRET, store }, /sites needs a list/],
    [{ config, secret: SECRET, store: { saveRun() {} }, dev: 'false' }, /dev needs to be true or false/],
    [{ config, secret: SECRET, store, databse: 1 }, /has no option called "databse"\. Choose from: config, secret, store/]
  ]
  for (const [options, message] of wrong) assert.throws(() => createService(options as never), message)
  assert.throws(() => createService({ config, store, secret: 'short and private' }), (error: Error) => !error.message.includes('short and private'))
})

test('limits and the cache can be handed to the platform', async () => {
  const asked: object[] = []
  const kept = new Map<string, string>()
  const { call, name } = setup({
    limiter: (request) => { asked.push(request); return request.name !== 'connection' },
    cache: {
      get: async (id) => kept.get(id) ?? null,
      set: async (id, value, seconds) => { kept.set(id, value); asked.push({ seconds }) },
      delete: async (id) => { kept.delete(id) }
    }
  })
  assert.deepEqual(outcome(await name(1, 'Ann')), [429, 'slow_down'])
  const [network, connection] = asked as { key: string }[]
  assert.deepEqual(asked, [{ name: 'network', key: network!.key, limit: 300, seconds: 60 }, { name: 'connection', key: connection!.key, limit: 120, seconds: 60 }])
  for (const { key } of [network!, connection!]) assert.match(key, /^[0-9a-f]{64}$/)

  asked.length = 0
  await call('GET', '/v1/boards/demo/points')
  assert.deepEqual([[...kept.values()], asked], [['[]'], [{ seconds: 15 }]])
  kept.forEach((_, id) => kept.set(id, '[{"id":"a1b2","name":"Kept","value":7}]'))
  assert.deepEqual((await call('GET', '/v1/boards/demo/points')).body.rows, [{ rank: 1, id: 'a1b2', handle: 'Kept', tag: '1B2', value: 7 }])
  assert.deepEqual(LIMITS, {
    player: { limit: 12, seconds: 60 }, connection: { limit: 120, seconds: 60 },
    network: { limit: 300, seconds: 60 }, runs: { limit: 600, seconds: 60 }
  })
})

test('top rows that shwimp-scores kept in a shared cache are left alone', async () => {
  const kept = new Map<string, string>()
  const { name, play, call } = setup({
    cache: {
      get: async (key) => kept.get(key) ?? null,
      set: async (key, value) => { kept.set(key, value) },
      delete: async (key) => { kept.delete(key) }
    }
  })
  await name(1, 'Ann')
  await play(1, { points: 500 })
  const theirs = `demo/points@1/all/${Math.floor((NOON + 60_000) / 15_000)}`
  const rows = '[{"rank":1,"id":"a","handle":"Old","tag":"A","value":1}]'
  kept.set(theirs, rows)
  assert.deepEqual((await call('GET', '/v1/boards/demo/points?period=all')).body.rows.map((row: { handle: string }) => row.handle), ['Ann'])
  assert.equal(kept.get(theirs), rows)
  assert.equal(kept.size, 2)
})

test('a failing cache doesn’t matter, and work after the answer is handed to the platform', async (t) => {
  listen(t)
  const broken = async () => { throw new Error('no cache today') }
  const { service, name, play } = setup({ cache: { get: broken, set: broken, delete: broken } })
  await name(1, 'Ann')
  assert.equal((await play(1, { points: 500 })).status, 200)
  const waiting: Promise<unknown>[] = []
  const response = await service.fetch(new Request('https://scores.example/v1/boards/demo/points'), { waitUntil: (work) => { waiting.push(work) } })
  assert.equal((await response.json()).rows[0].value, 500)
  assert.equal(waiting.length, 1)
  await Promise.all(waiting)
})

test('the built-in limiter and cache only remember the last minute', async () => {
  let time = NOON
  const counts = new Map<string, number>()
  const allow = memoryLimiter(() => time, counts)
  const ask = (key: string) => allow({ name: 'runs', key, limit: 2, seconds: 60 })
  assert.deepEqual([ask('a'), ask('a'), ask('a'), ask('b')], [true, true, false, true])
  assert.equal(allow({ name: 'network', key: 'a', limit: 2, seconds: 60 }), true)
  assert.equal(counts.size, 3)
  time += 60_000
  assert.equal(ask('a'), true)
  assert.equal(counts.size, 1)
  time -= 3_600_000 // a clock that is set back doesn't lock anyone out
  assert.deepEqual([ask('a'), ask('a')], [true, true])

  const kept = new Map<string, { value: string; until: number }>()
  const cache = memoryCache(() => time, kept)
  await cache.set('a', 'one', 15)
  await cache.set('b', 'two', 15)
  assert.deepEqual([await cache.get('a'), await cache.get('c')], ['one', null])
  await cache.delete('b')
  assert.equal(await cache.get('b'), null)
  time += 15_000
  assert.equal(await cache.get('a'), null)
  await cache.set('c', 'three', 15)
  assert.deepEqual([...kept.keys()], ['c'])
})

test('cleanup deletes runs after 7 days, connections after 30, days after 14 and weeks after 56', async () => {
  const asked: object[] = []
  const store = { saveRun() {}, cleanup: async (request: object) => { asked.push(request) } } as unknown as Store
  await createService({ config, secret: SECRET, store, now: () => NOON }).cleanup()
  assert.deepEqual(asked, [{ runsBefore: NOON - 7 * DAY, connectionsBefore: NOON - 30 * DAY, firstDay: 'd:2026-12-09', firstWeek: 'w:2026-10-28' }])
})
