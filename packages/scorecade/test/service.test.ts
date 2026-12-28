import { beforeEach, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { Scores } from '../src/client.ts'
import { openPage, play, playersIn, RANKS, savedNames, settle, waitingIn } from './helpers/page.ts'
import { fakeStorage } from './helpers/storage.ts'

const URL_ = 'https://scores.example'
const PAGE = 'https://me.github.io'
let warned: string[] = []

interface Asked { method: string; path: string; key: string | null; body: any; url: string; init: RequestInit }
type Reply = [status: number, body?: unknown] | Response

// A service that says what a test tells it to, by "METHOD /path". Everything else gets the usual answer.
function fakeService(t: TestContext, replies: Record<string, Reply | (() => Reply)> = {}) {
  const asked: Asked[] = []
  const usual: Record<string, Reply> = {
    'POST /v1/runs': [201, { ticket: 'a.ticket' }],
    'POST /v1/scores': [200, { boards: { points: RANKS } }],
    'PUT /v1/player': [200, { id: 'server-1', handle: 'Ann', tag: 'R-1', joined: false }],
    'DELETE /v1/player': [204],
    'GET /v1/boards/demo/points': [200, { board: { name: 'Points' }, rows: [{ rank: 1, id: 'zed', handle: 'Zed', tag: 'ZED', value: 900 }] }],
    'GET /v1/boards/demo/points/me': [200, { rank: 4, value: 70 }]
  }
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { pathname, search } = new URL(url)
    const path = pathname.replace(/^.*(?=\/v1\/)/, '')
    const headers = new Headers(init.headers)
    asked.push({ method: init.method!, path: path + search, key: headers.get('authorization'), body: init.body ? JSON.parse(init.body as string) : undefined, url, init })
    const given = replies[`${init.method} ${path}`] ?? usual[`${init.method} ${path}`] ?? [404, { error: 'not_found' }]
    const reply = typeof given === 'function' ? given() : given
    return reply instanceof Response ? reply : new Response(reply[1] === undefined ? null : JSON.stringify(reply[1]), { status: reply[0] })
  })
  return { asked, replies, to: (path: string) => asked.filter((request) => `${request.method} ${request.path}`.startsWith(path)) }
}

beforeEach((t) => {
  warned = []
  const context = t as TestContext
  context.mock.method(console, 'warn', (...parts: unknown[]) => void warned.push(parts.map(String).join(' ')))
  at(PAGE)
  context.after(() => { delete (globalThis as any).origin })
})
// What browsers call the page's own address, which is "null" for a file.
const at = (origin: string) => Object.defineProperty(globalThis, 'origin', { configurable: true, value: origin })
const open = (more = {}) => openPage({ local: fakeStorage(), url: URL_, ...more })
const named = async (scores: Scores) => { assert.deepEqual(await scores.setName('Ann'), { ok: true }); return scores }

test('one address is all it takes', async (t) => {
  const { asked, to } = fakeService(t)
  const local = fakeStorage()
  const scores = await named(await open({ local }))
  assert.deepEqual(await play(scores), { status: 'saved', boards: { points: RANKS } })
  assert.deepEqual(await scores.top('points', { period: 'week', limit: 5 }), {
    rows: [{ rank: 1, id: 'zed', name: 'Zed', value: 900, tag: 'ZED' }], me: { rank: 4, value: 70 }, offline: false
  })
  assert.deepEqual(await scores.forgetPlayer(), { ok: true })

  const { key } = playersInBefore(asked)
  assert.deepEqual(asked.map(({ method, path, body }) => [method, path, body]), [
    ['PUT', '/v1/player', { handle: 'Ann', fresh: false }],
    ['POST', '/v1/runs', { game: 'demo' }],
    ['POST', '/v1/scores', { ticket: 'a.ticket', scores: { points: 500 } }],
    ['GET', '/v1/boards/demo/points?period=week&limit=5', undefined],
    ['GET', '/v1/boards/demo/points/me?period=week', undefined],
    ['DELETE', '/v1/player', undefined]
  ])
  // The key proves who is playing, so it only goes in the header, and only where it is needed.
  assert.deepEqual(asked.map((request) => request.key), [key, null, key, null, key, key])
  const secret = key!.slice('Player '.length)
  assert.match(secret, /^[0-9a-f]{32}$/)
  for (const { url, init } of asked) {
    assert.ok(!url.includes(secret) && !String(init.body).includes(secret))
    assert.deepEqual([init.redirect, init.credentials, init.cache], ['error', 'omit', 'no-store'])
  }
  assert.equal(to('POST /v1/runs')[0]!.url, 'https://scores.example/v1/runs')
  assert.ok(savedNames(local).every((name) => name.startsWith('scorecade:v1:https://scores.example:')), savedNames(local).join())
  assert.deepEqual(warned, [])
})
const playersInBefore = (asked: Asked[]) => ({ key: asked[0]!.key })

test('the service can be under a path, with or without a slash at the end', async (t) => {
  const { asked } = fakeService(t)
  for (const url of ['https://my-site.example/api/scores', 'https://my-site.example/api/scores/', 'http://localhost:8787', 'http://localhost:8787/']) {
    asked.length = 0
    await play(await open({ url }))
    assert.equal(asked[0]!.url, `${url.replace(/\/$/, '')}/v1/runs`)
  }
})

test('an address that isn’t one, or a storage as well, throws at once', async (t) => {
  fakeService(t)
  for (const url of ['', 'scores.example', '/api/scores', 'ftp://scores.example', 'https://', 'javascript:alert(1)', 5, null])
    await assert.rejects(open({ url }), /Scorecade: url needs the whole address of your service, such as 'https:\/\/scores\.example\.com'/, String(url))
  await assert.rejects(open({ storage: { save() {}, top: () => [] } }), /url and storage both say where scores go\. Use one of them/)
})

test('games on one service share their players, and games on two don’t', async (t) => {
  fakeService(t)
  const local = fakeStorage()
  await named(await open({ local }))
  assert.equal((await open({ local, game: 'other', url: `${URL_}/` })).player?.name, 'Ann')
  assert.equal((await open({ local, url: 'https://elsewhere.example' })).player, null)
  assert.equal(playersIn(local, `scorecade:v1:${URL_}`).list.length, 1)
  assert.equal((await open({ local, url: 'https://moved.example', savedAs: `scorecade:v1:${URL_}` })).player?.name, 'Ann')
})

test('what the service refuses becomes what the library knows', async (t) => {
  const { replies } = fakeService(t)
  const local = fakeStorage()
  const scores = await named(await open({ local }))
  const says = async (status: number, error: string) => {
    replies['POST /v1/scores'] = [status, { error }]
    return play(scores)
  }
  for (const [status, error] of [[409, 'ticket_used'], [410, 'ticket_expired'], [422, 'ticket_invalid'], [422, 'score_refused'], [400, 'bad_request'], [413, 'too_large']] as const)
    assert.deepEqual(await says(status, error), { status: 'kept', reason: 'refused' }, error)
  assert.deepEqual(waitingIn(local), [])
  assert.deepEqual(await says(429, 'slow_down'), { status: 'waiting', reason: 'slow-down' })
  assert.deepEqual(warned.filter((line) => !line.includes('bad_request')), [])
  warned = []
  assert.deepEqual(await says(503, 'unavailable'), { status: 'waiting', reason: 'offline' })
  assert.match(warned.join(), /https:\/\/scores\.example answered 503 unavailable/)
  assert.equal(waitingIn(local).length, 2)
  assert.deepEqual(await says(409, 'handle_required'), { status: 'needs-name' })
  assert.equal(scores.player, null)

  for (const [status, error, reason] of [[422, 'handle_refused', 'refused'], [400, 'bad_request', 'refused'], [413, 'too_large', 'refused'], [429, 'slow_down', 'slow-down'], [503, 'unavailable', 'offline']] as const) {
    replies['PUT /v1/player'] = [status, { error }]
    assert.deepEqual(await scores.setName('Bob'), { ok: false, reason }, error)
  }
})

test('a name that someone else here has is asked for afresh, and joining is passed on', async (t) => {
  const { to, replies } = fakeService(t)
  const scores = await named(await open())
  scores.newPlayer()
  replies['PUT /v1/player'] = [200, { id: 'server-2', handle: 'ANN', tag: 'R-2', joined: true }]
  await scores.setName('ann')
  assert.deepEqual(to('PUT').map(({ body }) => body), [{ handle: 'Ann', fresh: false }, { handle: 'ann', fresh: true }])
  assert.deepEqual(scores.player, { id: 'server-2', name: 'ANN', tag: 'R-2' })
  assert.deepEqual(await scores.forgetPlayer(), { ok: true, unlinked: true })
})

test('without a place on the board there is no own row', async (t) => {
  fakeService(t, { 'GET /v1/boards/demo/points/me': [200, { rank: null }] })
  const scores = await named(await open())
  assert.equal((await scores.top('points')).me, null)
  assert.deepEqual(warned, [])
})

test('when the page isn’t in the service’s sites, the console says what to add, and the game goes on', async (t) => {
  fakeService(t)
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch') }) // all that a browser says
  const scores = await open()
  assert.deepEqual(await play(scores), { status: 'kept', reason: 'offline' })
  assert.equal((await scores.top('points')).offline, true)
  assert.match(warned[0]!, /Scorecade: storage\.start failed, so scores stay on this device for now\. Error: https:\/\/scores\.example can't be used from here\. If it is running, and has https if this page does, add "https:\/\/me\.github\.io" to sites in its settings\./)
  await play(scores)
  assert.equal(warned.length, 2, 'once for start and once for top')
})

test('the console says the same on the service’s own site, and what browsers call a page opened from a file', async (t) => {
  const { replies } = fakeService(t)
  const says = async (message: RegExp) => {
    warned = []
    const scores = await open()
    assert.equal((await scores.top('points')).offline, true)
    assert.match(warned.join(), message)
  }
  // Here the page can read the answer.
  replies['GET /v1/boards/demo/points'] = [403, { error: 'origin_refused' }]
  await says(/https:\/\/scores\.example can't be used from here\. .* add "https:\/\/me\.github\.io" to sites in its settings\./)
  // The service's own settings say what to do about "null".
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch') })
  at('null')
  await says(/can't be used from here\. .* add "null" to sites in its settings\./)
})

test('a request that the service can’t make sense of is pointed out', async (t) => {
  fakeService(t, { 'POST /v1/runs': [400, { error: 'bad_request' }] })
  await play(await open())
  assert.match(warned.join(), /https:\/\/scores\.example answered 400 bad_request/)
})

test('a run that has to wait for its board doesn’t hold up the others', async (t) => {
  const { replies, to } = fakeService(t)
  const local = fakeStorage()
  const scores = await named(await open({ local }))
  replies['POST /v1/scores'] = [503, { error: 'unavailable' }]
  const runs: Record<string, number>[] = [{ points: 1, time: 9_000 }, { points: 2 }, { points: 3 }, { count: 4 }]
  for (const values of runs) await play(scores, values)
  assert.equal(waitingIn(local).length, 4)

  // Out of reach: each kind of run is tried once, and no more.
  const before = to('POST /v1/scores').length
  await open({ local })
  await settle()
  assert.deepEqual(to('POST /v1/scores').slice(before).map(({ body }) => body.scores), [{ points: 1, time: 9_000 }, { points: 2 }, { count: 4 }])

  let asked = {}
  replies['POST /v1/scores'] = () => {
    asked = to('POST /v1/scores').at(-1)!.body.scores
    return 'time' in asked ? [404, { error: 'not_found' }] : [200, { boards: {} }]
  }
  await open({ local })
  await settle()
  assert.deepEqual(waitingIn(local).map((name) => JSON.parse(local.getItem(name)!).scores), [{ points: 1, time: 9_000 }])
})

test('an address that answers with something else counts as offline, and says so', async (t) => {
  const page = (status: number) => () => new Response('<!doctype html><title>Not found</title>', { status, headers: { 'content-type': 'text/html' } })
  for (const status of [200, 404, 500]) {
    warned = []
    const { replies } = fakeService(t)
    const local = fakeStorage()
    const scores = await named(await open({ local }))
    replies['POST /v1/scores'] = replies['GET /v1/boards/demo/points'] = replies['DELETE /v1/player'] = page(status)
    assert.deepEqual(await play(scores), { status: 'waiting', reason: 'offline' })
    assert.equal(waitingIn(local).length, 1)
    assert.deepEqual(await scores.top('points'), { rows: [], me: null, offline: true })
    assert.deepEqual(await scores.forgetPlayer(), { ok: false, reason: 'offline' })
    for (const line of warned) assert.ok(line.includes(`https://scores.example answered ${status}, but not like the scoring service. Check url.`), line)
    assert.equal(warned.length, 3)

    // Sent on the next visit.
    delete replies['POST /v1/scores']
    await open({ local })
    await settle()
    assert.deepEqual(waitingIn(local), [])
  }
})

test('answers without what they should have don’t break anything', async (t) => {
  const { replies } = fakeService(t)
  const scores = await named(await open())
  for (const body of [{}, [], { rows: null, boards: null }, 'text', 7, null]) {
    replies['GET /v1/boards/demo/points'] = replies['GET /v1/boards/demo/points/me'] = replies['POST /v1/scores'] = replies['POST /v1/runs'] = [200, body]
    await play(scores)
    assert.deepEqual(await scores.top('points'), { rows: [], me: null, offline: true }, JSON.stringify(body))
  }
})

test('a game or board that the service’s settings lack is named in the console', async (t) => {
  const { replies } = fakeService(t)
  const local = fakeStorage()
  const scores = await named(await open({ local }))
  replies['POST /v1/scores'] = [404, { error: 'not_found' }]
  assert.deepEqual(await play(scores, { points: 5, time: 9_000 }), { status: 'waiting', reason: 'offline' })
  assert.match(warned[0]!, /https:\/\/scores\.example has no board "points" or "time" for the game "demo"\. Add it to games in its settings\./)
  assert.equal(waitingIn(local).length, 1, 'the settings may be a step behind')
  await scores.top('time')
  assert.match(warned[1]!, /has no board "time" for the game "demo"\. Add it/)
  replies['POST /v1/runs'] = [404, { error: 'not_found' }]
  await play(scores)
  assert.match(warned.at(-1)!, /storage\.start failed.*has no game "demo"\. Add it to games in its settings\./)
})
