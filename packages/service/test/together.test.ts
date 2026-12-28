import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { Scores, ScoresOptions } from '../../scorecade/src/client.ts'
import { fakeStorage } from '../../scorecade/test/helpers/storage.ts'
import { config, setup, SITE } from './helpers/service.ts'

// The real libraries and the real service, with nothing in between but a stand-in for the network.
// The older library is the one in the first five games, built from shwimp-scores at a175521.
const ADDRESS = 'https://scores.example/api'
const GAME = 'midnight-zoomies'
const SHARED = 'shwimp-scores:v1'
const classic = { classic: { name: 'Classic', min: 50 }, 'cart-attack': { name: 'Cart Attack', min: 50 } }
const settings = { ...config, games: { [GAME]: { boards: classic, limits: { classic: { max: 300_000, minSeconds: 60 } } } } }

let pages = 0
function world(t: TestContext) {
  const { service, advance, db } = setup({ config: settings })
  const local = fakeStorage()
  const net = { down: false, answered: 0, before: null as null | ((path: string) => Promise<unknown>) }
  const send = async (url: string | URL, init?: RequestInit) => {
    const request = new Request(url, init)
    // Nothing else may be reached from here, least of all the live service.
    assert.ok(request.url.startsWith(`${ADDRESS}/v1/`), request.url)
    if (net.down) throw new TypeError('Failed to fetch')
    const path = `${request.method} ${request.url.slice(ADDRESS.length)}`
    await net.before?.(path)
    request.headers.set('origin', SITE)
    const response = await service.fetch(request, { address: '203.0.113.5' })
    if (path === 'POST /v1/runs') net.answered++
    return response
  }
  t.mock.method(globalThis, 'fetch', send)
  t.mock.method(console, 'warn', () => {})
  const use = (storage: Storage) => Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })

  return {
    local, net, advance, db,
    /** A new visit with the new library. */
    async visit(options: Partial<ScoresOptions> = {}, storage = local): Promise<Scores> {
      use(storage)
      const { createScores } = await import(`../../scorecade/src/registry.ts?together=${++pages}`)
      return createScores({ game: GAME, boards: classic, url: ADDRESS, ...options })
    },
    /** A new visit with the library that the live games have. */
    async oldVisit(storage = local): Promise<any> {
      const { create } = await import(`./fixtures/shwimp-scores.mjs?together=${++pages}`)
      return create({ game: GAME, url: ADDRESS, storage, fetch: send })
    }
  }
}
type World = ReturnType<typeof world>

const settle = async (done: () => boolean) => {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.ok(done(), String(done))
}
const pending = (storage: Storage) => Array.from({ length: storage.length }, (_, index) => storage.key(index)!).filter((name) => name.includes(':pending:'))
interface Game { start(): { finish(values: { classic: number }): Promise<any> } }
// A run that is long enough by the service's clock.
async function begin({ advance, net }: World, scores: Game) {
  const before = net.answered
  const run = scores.start()
  await settle(() => net.answered > before)
  advance(61_000)
  return run
}
const play = async (here: World, scores: Game, value: number) => (await begin(here, scores)).finish({ classic: value })
const FIRST = { today: 1, week: 1, all: 1, newBest: true }

// The new library

test('a whole visit: play, choose a name, see the board, remove it all', async (t) => {
  const here = world(t)
  const scores = await here.visit()
  assert.deepEqual(await play(here, scores, 500), { status: 'needs-name' })
  assert.deepEqual(await scores.setName('shit'), { ok: false, reason: 'refused' })
  assert.deepEqual(await scores.setName('Ann'), { ok: true })
  await settle(() => scores.latest?.status === 'saved')
  assert.deepEqual(scores.latest, { status: 'saved', boards: { classic: FIRST } })
  assert.deepEqual(await play(here, scores, 400), { status: 'saved', boards: { classic: { ...FIRST, newBest: false } } })
  const { rows, me, offline } = await scores.top('classic')
  assert.deepEqual([rows, me, offline], [[{ rank: 1, ...scores.player!, value: 500 }], { rank: 1, value: 500 }, false])
  assert.deepEqual(await play(here, scores, 999_999), { status: 'kept', reason: 'refused' })
  assert.deepEqual(await scores.forgetPlayer(), { ok: true })
  here.advance(15_000)
  assert.deepEqual((await scores.top('classic')).rows, [])
  assert.deepEqual(pending(here.local), [])
})

test('a run that couldn’t be sent goes out on the next visit', async (t) => {
  const here = world(t)
  const scores = await here.visit()
  await scores.setName('Ann')
  const run = await begin(here, scores)
  here.net.down = true
  assert.deepEqual(await run.finish({ classic: 700 }), { status: 'waiting', reason: 'offline' })
  assert.equal(pending(here.local).length, 1)
  here.net.down = false
  const next = await here.visit()
  await settle(() => pending(here.local).length === 0)
  assert.equal((await next.top('classic')).me?.value, 700)
})

test('a player who cleared their browser gets their scores back by name, and can only let go of them there', async (t) => {
  const here = world(t)
  const scores = await here.visit()
  await scores.setName('Ann')
  await play(here, scores, 500)
  const cleared = await here.visit({}, fakeStorage())
  await cleared.setName('ann')
  assert.deepEqual(cleared.player, scores.player)
  assert.equal((await cleared.top('classic')).me?.value, 500)
  assert.deepEqual(await cleared.forgetPlayer(), { ok: true, unlinked: true })
  assert.equal((await scores.top('classic')).rows.length, 1)
})

test('two players on one browser with one name stay apart', async (t) => {
  const here = world(t)
  const scores = await here.visit()
  await scores.setName('Ann')
  await play(here, scores, 500)
  const { id } = scores.player!
  scores.newPlayer()
  await play(here, scores, 900)
  await scores.setName('Ann')
  await settle(() => scores.latest?.status === 'saved')
  assert.notEqual(scores.player!.id, id)
  assert.deepEqual((await scores.top('classic')).rows.map(({ value }) => value), [900, 500])
})

test('removing a player while their run is on its way saves it for nobody, and a name is asked for', async (t) => {
  const here = world(t)
  const [one, two] = [await here.visit(), await here.visit()] // two tabs
  await one.setName('Ann')
  here.net.before = async (path) => {
    if (!path.startsWith('POST /v1/scores')) return
    here.net.before = null
    assert.deepEqual(await two.forgetPlayer(), { ok: true })
  }
  await play(here, one, 500)
  assert.deepEqual((await one.top('classic')).rows, [])
  assert.deepEqual([one.player, one.latest?.status], [null, 'needs-name'])
  assert.equal(here.db.prepare('SELECT count(*) AS n FROM bests').get()!.n, 0)

  // The form asked whether they want it on the board, so choosing a name has to put it there.
  await one.setName('Zed')
  await settle(() => one.latest?.status === 'saved')
  assert.deepEqual((await one.top('classic')).rows.map(({ name, value }) => [name, value]), [['Zed', 500]])
  assert.deepEqual(pending(here.local), [])
})

// The library that five games already use

test('the live games’ library: a whole visit', async (t) => {
  const here = world(t)
  const scores = await here.oldVisit()
  assert.deepEqual(await play(here, scores, 500), { status: 'needs-handle' })
  assert.deepEqual(await scores.setHandle('shit'), { ok: false, reason: 'refused' })
  assert.deepEqual(await scores.setHandle('Ann'), { ok: true })
  await settle(() => scores.latest?.status === 'posted')
  assert.deepEqual(scores.latest, { status: 'posted', boards: { classic: FIRST } })
  assert.deepEqual(await play(here, scores, 400), { status: 'posted', boards: { classic: { ...FIRST, newBest: false } } })
  assert.deepEqual(await scores.board('classic'), { rows: [{ rank: 1, ...scores.player, value: 500 }], me: { rank: 1, value: 500 }, offline: false })
  assert.deepEqual(await play(here, scores, 999_999), { status: 'refused', reason: 'score_refused' })
  scores.newPlayer()
  await scores.setHandle('ann')
  assert.equal(scores.players.length, 2)
  assert.deepEqual(await scores.forgetMe(), { ok: true })
  scores.switchPlayer(0)
  assert.deepEqual(await scores.forgetMe(), { ok: true })
  here.advance(15_000)
  assert.deepEqual((await scores.board('classic')).rows, [])
})

test('the live games’ library: offline, a later visit, and a cleared browser', async (t) => {
  const here = world(t)
  const scores = await here.oldVisit()
  await scores.setHandle('Ann')
  const run = await begin(here, scores)
  here.net.down = true
  assert.deepEqual(await run.finish({ classic: 700 }), { status: 'local', reason: 'offline' })
  here.net.down = false
  await here.oldVisit()
  await settle(() => pending(here.local).length === 0)
  const cleared = await here.oldVisit(fakeStorage())
  await cleared.setHandle('Ann')
  assert.deepEqual([cleared.player, (await cleared.board('classic')).me], [scores.player, { rank: 1, value: 700 }])
  assert.deepEqual(await cleared.forgetMe(), { ok: true, detached: true })
})

// Both on one browser, as when some of a site's games have moved to the new one and some haven't

test('both libraries share names, added players, waiting runs and removals', async (t) => {
  const here = world(t)
  const old = await here.oldVisit()
  const scores = await here.visit({ savedAs: SHARED })
  const names = () => [old.players.map(({ handle, active }: any) => [handle, active]), scores.players.map(({ name, active }) => [name, active])]

  await old.setHandle('Ann')
  assert.deepEqual(scores.player, { id: old.player.id, name: 'Ann', tag: old.player.tag })
  await scores.setName('Annie')
  assert.equal(old.player.handle, 'Annie')
  scores.newPlayer()
  await scores.setName('Bob')
  assert.deepEqual(names(), Array(2).fill([['Annie', false], ['Bob', true]]))
  old.switchPlayer(0)
  assert.deepEqual(names(), Array(2).fill([['Annie', true], ['Bob', false]]))
  await play(here, old, 500)
  assert.deepEqual([scores.best('classic'), old.best('classic')], [500, 500])

  // Each sends what the other left behind.
  for (const [first, second, value] of [[old, () => here.visit({ savedAs: SHARED }), 600], [scores, () => here.oldVisit(), 700]] as const) {
    const run = await begin(here, first)
    here.net.down = true
    await run.finish({ classic: value })
    assert.equal(pending(here.local).length, 1)
    here.net.down = false
    await second()
    await settle(() => pending(here.local).length === 0)
    assert.equal((await scores.top('classic')).me?.value, value)
  }

  assert.deepEqual(await scores.forgetPlayer(), { ok: true })
  assert.deepEqual([old.player, names()], [null, Array(2).fill([['Bob', false]])])
  old.switchPlayer(0)
  assert.deepEqual(await old.forgetMe(), { ok: true })
  assert.deepEqual([scores.player, scores.players], [null, []])
})
