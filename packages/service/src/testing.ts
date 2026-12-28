import { periodKeys } from '../../scorecade/src/rules.ts'
import type { Store } from './store.ts'

/** One thing every store must do. `run` rejects if it doesn't. */
export interface StoreTest {
  name: string
  /** Give each test an empty store of its own. */
  run(store: Store): Promise<void>
}

const DAY = 86_400_000
const NOON = Date.UTC(2026, 11, 23, 12) // a Wednesday
const SCORE = 'game/score@1'
const LAP = 'game/lap@1'

const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted)
    : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, inner]) => [key, sorted(inner)]))
      : value
function same(got: unknown, wanted: unknown, what = 'answer') {
  const [a, b] = [got, wanted].map((value) => JSON.stringify(sorted(value)))
  if (a !== b) throw new Error(`${what}\n  got:    ${a}\n  wanted: ${b}`)
}

// The rules as the service gives them, so that each test only names what it is about.
function visit(store: Store) {
  let made = 0
  const id = (length: number) => (++made).toString(16).padStart(length, '0')
  const join = (keyHash: string, name: string, { conn = `at ${keyHash}`, now = NOON, rejoin = true, from = 8 } = {}) =>
    store.setName({
      keyHash, name, fold: name.toLowerCase(), conn, now, newId: id(16),
      rejoinSince: rejoin ? now - 30 * DAY : null, flag: { since: now - DAY, from }
    })
  const save = (keyHash: string, values: Record<string, number>, { now = NOON, run = id(32), conn = `at ${keyHash}` } = {}) =>
    store.saveRun({
      id: run, game: 'game', keyHash, conn, now, periods: periodKeys(now, false), keep: 10,
      scores: Object.entries(values).map(([board, value]) => ({ id: board.slice(5, -2), board, value, sort: board === LAP ? value : -value }))
    })
  const post = (keyHash: string, value: number, options?: Parameters<typeof save>[2]) => save(keyHash, { [SCORE]: value }, options)
  const ranks = async (answer: ReturnType<typeof save>) => {
    const got = await answer
    if ('error' in got) throw new Error(`not saved: ${got.error}`)
    return Object.values(got.boards)[0]
  }
  const top = async ({ board = SCORE, period = 'today' as 'today' | 'week' | 'all', now = NOON, limit = 10 } = {}) =>
    (await store.top({ board, period: periodKeys(now, false)[period], limit })).map(({ name, value }) => [name, value])
  const own = (keyHash: string, period: 'today' | 'all' = 'today') => store.standing({ board: SCORE, period: periodKeys(NOON, false)[period], keyHash })
  const cleanup = (now: number) =>
    store.cleanup({
      runsBefore: now - 7 * DAY, connectionsBefore: now - 30 * DAY,
      firstDay: periodKeys(now - 14 * DAY, false).today, firstWeek: periodKeys(now - 56 * DAY, false).today.replace('d:', 'w:')
    })
  return { join, save, post, ranks, top, own, cleanup }
}

const tests: Record<string, (store: Store, on: ReturnType<typeof visit>) => Promise<void>> = {
  // Runs and boards

  'keeps each player’s best, and ranks equal scores by who got there first': async (_, { join, post, ranks, top }) => {
    await join('a', 'Ann')
    await join('b', 'Bob')
    await post('a', 500, { now: NOON + 1 })
    await post('b', 500, { now: NOON + 2 })
    same(await ranks(post('a', 300, { now: NOON + 3 })), { today: 1, week: 1, all: 1, newBest: false })
    same(await top(), [['Ann', 500], ['Bob', 500]])
    same(await top({ limit: 1 }), [['Ann', 500]], 'limit')
  },
  'top rows hold a public id, a name and a value, and nothing else': async (store, { join, post }) => {
    const { id } = await join('a', 'Ann')
    await post('a', 500)
    same(await store.top({ board: SCORE, period: 'all', limit: 10 }), [{ id, name: 'Ann', value: 500 }])
  },
  'a lower sort is better': async (_, { join, save, top }) => {
    await join('a', 'Ann')
    await join('b', 'Bob')
    await save('a', { [LAP]: 90_000 })
    await save('b', { [LAP]: 60_000 })
    same(await top({ board: LAP }), [['Bob', 60_000], ['Ann', 90_000]])
  },
  'one run can go to several boards': async (_, { join, save, top }) => {
    await join('a', 'Ann')
    const first = { today: 1, week: 1, all: 1, newBest: true }
    same(await save('a', { [SCORE]: 40, [LAP]: 80_000 }), { boards: { score: first, lap: first } })
    same([await top(), await top({ board: LAP })], [[['Ann', 40]], [['Ann', 80_000]]])
  },
  'days and weeks are kept apart, and all time goes on': async (_, { join, post, ranks, top }) => {
    await join('a', 'Ann')
    const sunday = Date.UTC(2026, 11, 27, 23, 59)
    const monday = Date.UTC(2026, 11, 28, 0, 0, 10)
    await post('a', 900, { now: sunday })
    same(await ranks(post('a', 400, { now: monday })), { today: 1, week: 1, all: 1, newBest: false })
    same(await Promise.all([top({ now: monday }), top({ now: monday, period: 'week' }), top({ now: monday, period: 'all' }), top({ now: sunday })]),
      [[['Ann', 400]], [['Ann', 400]], [['Ann', 900]], [['Ann', 900]]])
  },
  'negative scores count like any other': async (_, { join, post, top }) => {
    await join('a', 'Ann')
    await join('b', 'Bob')
    await post('a', -845)
    await post('b', -20)
    same(await top(), [['Bob', -20], ['Ann', -845]])
  },
  'boards with other names are empty': async (_, { join, post, top }) => {
    await join('a', 'Ann')
    await post('a', 500)
    same(await top({ board: 'game/score@2' }), [])
  },
  'the same run again gets the first answer and changes nothing': async (store, { join, post, top }) => {
    await join('a', 'Ann')
    await join('b', 'Bob')
    const first = await post('a', 500, { run: 'same' })
    await post('b', 700)
    same(await post('a', 9_000, { run: 'same', now: NOON + 5 }), first)
    same(await top(), [['Bob', 700], ['Ann', 500]])
    same((await store.mod.runs({ flagged: false, limit: 30 })).length, 2, 'runs')
  },
  'two saves of one run at once get the same answer': async (_, { join, post, top }) => {
    await join('a', 'Ann')
    const [one, two] = await Promise.all([post('a', 500, { run: 'same' }), post('a', 500, { run: 'same' })])
    same(one, two)
    same(one, { boards: { score: { today: 1, week: 1, all: 1, newBest: true } } })
    same(await top(), [['Ann', 500]])
  },
  'another player can’t use a run again': async (_, { join, post, top }) => {
    await join('a', 'Ann')
    await join('b', 'Bob')
    await post('a', 500, { run: 'same' })
    same(await post('b', 700, { run: 'same' }), { error: 'used' })
    same(await top(), [['Ann', 500]])
  },
  'a run by nobody is refused, and stores nothing': async (store, { join, post, top }) => {
    same(await post('a', 500, { run: 'same' }), { error: 'unknown-player' })
    same([await top(), await store.mod.runs({ flagged: false, limit: 30 })], [[], []])
    await join('a', 'Ann')
    same(await post('a', 500, { run: 'same' }), { boards: { score: { today: 1, week: 1, all: 1, newBest: true } } }, 'the same run, once there is a name')
  },
  'a player who is removed while a run is saved leaves nothing behind': async (store, { join, post, top }) => {
    await join('a', 'Ann')
    const [saved] = await Promise.all([post('a', 500), store.forget({ keyHash: 'a' })])
    if (!('error' in saved)) same(Object.keys(saved.boards), ['score'])
    else same(saved, { error: 'unknown-player' })
    same([await top(), await store.mod.players({ text: 'ann' }), await store.mod.runs({ flagged: false, limit: 30 })], [[], [], []])
  },
  'a player’s own place, or null without a score': async (_, { join, post, own }) => {
    await join('a', 'Ann')
    await join('b', 'Bob')
    same([await own('a'), await own('nobody')], [null, null])
    await post('b', 700)
    await post('a', 500)
    same([await own('a'), await own('b', 'all')], [{ rank: 2, value: 500 }, { rank: 1, value: 700 }])
  },

  // Players

  'a new browser with the same name on the same connection joins the player': async (_, { join, post, top }) => {
    const old = await join('a', 'Ann', { conn: 'home' })
    same(old, { id: old.id, name: 'Ann', joined: false, boards: [] })
    await post('a', 500, { conn: 'home' })
    same(await join('b', 'ANN', { conn: 'home', now: NOON + DAY }), { id: old.id, name: 'Ann', joined: true, boards: [] })
    await post('b', 700)
    same(await top(), [['Ann', 700]])
  },
  'a connection counts too if the player only posted from it': async (_, { join, post }) => {
    const old = await join('a', 'Ann', { conn: 'home' })
    await post('a', 500, { conn: 'cafe' })
    same((await join('b', 'Ann', { conn: 'cafe' })).id, old.id)
  },
  'another connection, another name, or a connection from long ago makes a new player': async (_, { join }) => {
    const ids = [
      await join('a', 'Ann', { conn: 'home' }), await join('b', 'Ann', { conn: 'school' }), await join('c', 'Bob', { conn: 'home' }),
      await join('d', 'Ann', { conn: 'home', now: NOON + 31 * DAY }), await join('e', 'Ann', { conn: 'home', rejoin: false })
    ]
    same([new Set(ids.map(({ id }) => id)).size, ids.map(({ joined }) => joined)], [5, Array(5).fill(false)])
  },
  'a browser that joined can’t rename the player: another name makes a new one': async (_, { join, post, top }) => {
    const old = await join('a', 'Ann', { conn: 'home' })
    await post('a', 500)
    await join('b', 'Ann', { conn: 'home' })
    same(await join('b', 'ann', { conn: 'home' }), { id: old.id, name: 'Ann', joined: true, boards: [] }, 'the same name again')
    const own = await join('b', 'Zed', { conn: 'home' })
    same([own.joined, own.id !== old.id], [false, true])
    await post('b', 700)
    same(await top(), [['Zed', 700], ['Ann', 500]])
    same((await join('b', 'Zoe')).id, own.id, 'now it can rename')
  },
  'a new name shows on scores from before': async (_, { join, post, top }) => {
    const { id } = await join('a', 'Ann')
    await post('a', 500)
    same(await join('a', 'Annie'), { id, name: 'Annie', joined: false, boards: [SCORE] })
    same(await top(), [['Annie', 500]])
  },
  'two first names at once from one browser make one player': async (store, { join }) => {
    const [one, two] = await Promise.all([join('a', 'Ann'), join('a', 'Ann')])
    same(one.id, two.id)
    same((await store.mod.players({ text: 'ann' })).length, 1)
  },
  'many new players from one connection are flagged, and still listed': async (store, { join, post, top }) => {
    for (let i = 1; i <= 9; i++) {
      await join(`k${i}`, `Cat ${i}`, { conn: 'school', now: NOON + i })
      await post(`k${i}`, i, { now: NOON + i })
    }
    const flagged = async () => (await store.mod.runs({ flagged: true, limit: 30 })).map(({ name }) => name)
    same(await flagged(), ['Cat 9'])
    same((await top()).length, 9)
    await join('k10', 'Cat 10', { conn: 'school', now: NOON + 2 * DAY })
    await post('k10', 10)
    same(await flagged(), ['Cat 9'], 'two days later')
  },
  'forgetting removes the player everywhere, and their runs stay used': async (store, { join, post, top }) => {
    await join('a', 'Ann', { conn: 'home' })
    await join('b', 'Ann', { conn: 'home' })
    await join('z', 'Zed')
    await post('a', 500, { run: 'same' })
    await post('z', 300)
    await store.forget({ keyHash: 'a' })
    same([await top(), await store.mod.players({ text: 'ann' })], [[['Zed', 300]], []])
    same(await post('b', 100), { error: 'unknown-player' }, 'a browser that had joined them')
    same((await store.mod.runs({ flagged: false, limit: 30 })).map(({ name }) => name), ['Zed'], 'runs')
    same((await join('a', 'Ann', { conn: 'home' })).joined, false)
    same(await post('a', 500, { run: 'same' }), { error: 'used' })
  },
  'a new name and leaving say which boards the player is on': async (store, { join, save, post }) => {
    same((await join('a', 'Ann')).boards, [])
    await save('a', { [SCORE]: 500, [LAP]: 90 })
    await join('b', 'Bob')
    await post('b', 100)
    same([...(await join('a', 'Zed')).boards].sort(), [LAP, SCORE])
    same((await join('c', 'Cat')).boards, [])
    same([...(await store.forget({ keyHash: 'a' })).boards].sort(), [LAP, SCORE])
    same((await store.forget({ keyHash: 'a' })).boards, [])
  },
  'forgetting from a browser that joined only lets go': async (store, { join, post, top }) => {
    await join('a', 'Ann', { conn: 'home' })
    await post('a', 500)
    await join('b', 'Ann', { conn: 'home' })
    same((await store.forget({ keyHash: 'b' })).boards, [], 'nothing changes on them')
    await store.forget({ keyHash: 'nobody' })
    same([await top(), await post('b', 100)], [[['Ann', 500]], { error: 'unknown-player' }])
    await post('a', 600)
    same(await top(), [['Ann', 600]])
  },
  'cleanup removes old runs, days, weeks and connections, and keeps all time': async (store, { join, post, top, cleanup }) => {
    await join('a', 'Ann', { conn: 'home' })
    await post('a', 500, { conn: 'home' })
    const runs = async () => (await store.mod.runs({ flagged: false, limit: 30 })).length
    const periods = async () => (await Promise.all([top(), top({ period: 'week' }), top({ period: 'all' })])).map((rows) => rows.length)
    await cleanup(NOON + 7 * DAY - 1)
    same(await runs(), 1, 'runs just before')
    await cleanup(NOON + 7 * DAY + 1)
    same(await runs(), 0, 'runs just after')
    await cleanup(NOON + 14 * DAY)
    same(await periods(), [1, 1, 1], 'after 14 days')
    await cleanup(NOON + 15 * DAY)
    same(await periods(), [0, 1, 1], 'after 15 days')
    await cleanup(NOON + 30 * DAY - 1)
    same((await join('b', 'Ann', { conn: 'home' })).joined, true, 'the connection just before')
    await cleanup(NOON + 30 * DAY + 1)
    same((await join('c', 'Ann', { conn: 'home' })).joined, false, 'the connection just after')
    await cleanup(Date.UTC(2027, 1, 15)) // eight weeks after that Monday
    same(await periods(), [0, 1, 1], 'after eight weeks')
    await cleanup(Date.UTC(2027, 1, 22))
    same(await periods(), [0, 0, 1], 'after nine weeks')
  },
  'cleanup also forgets which connection a player came from': async (store, { join, post, cleanup }) => {
    await join('a', 'Ann', { conn: 'home' })
    await cleanup(NOON + 30 * DAY + 1)
    await store.setName({ keyHash: 'b', name: 'Bob', fold: 'bob', conn: 'home', now: NOON, newId: 'b'.repeat(16), rejoinSince: null, flag: { since: 0, from: 1 } })
    await post('b', 100)
    same(await store.mod.runs({ flagged: true, limit: 30 }), [], 'flagged by a connection that should be gone')
  },

  // Moderation

  'moderators see what players see, with the ids to act on, however old the scores are': async (store, { join, post, cleanup }) => {
    const ann = await join('a', 'Ann')
    const bob = await join('b', 'Bob', { from: 0 })
    await post('a', 900, { run: 'one' })
    await post('b', 500, { run: 'two', now: NOON + 1 })
    same(await store.mod.runs({ flagged: false, limit: 30 }), [
      { id: 'two', at: NOON + 1, game: 'game', player: bob.id, name: 'Bob', scores: { score: 500 }, flagged: true, blocked: false },
      { id: 'one', at: NOON, game: 'game', player: ann.id, name: 'Ann', scores: { score: 900 }, flagged: false, blocked: false }
    ])
    same((await store.mod.runs({ flagged: false, limit: 1 })).length, 1, 'limit')
    await cleanup(NOON + 8 * DAY)
    same(await store.mod.top({ board: SCORE, period: 'all', limit: 50 }), [
      { value: 900, name: 'Ann', at: NOON, flagged: false, player: ann.id, run: 'one' },
      { value: 500, name: 'Bob', at: NOON + 1, flagged: true, player: bob.id, run: 'two' }
    ])
  },
  'players are found by any part of their name, or by id': async (store, { join, save }) => {
    const ann = await join('a', 'Ann_1')
    await join('b', 'Annx1')
    await save('a', { [SCORE]: 900, [LAP]: 80_000 }, { run: 'one' })
    const found = [{ id: ann.id, name: 'Ann_1', flagged: false, blocked: false, bests: [{ board: LAP, value: 80_000, run: 'one' }, { board: SCORE, value: 900, run: 'one' }] }]
    same(await store.mod.players({ text: 'nn_' }), found, '_ is only itself')
    same(await store.mod.players({ id: ann.id }), found)
    same((await store.mod.players({ text: 'nn' })).map(({ name, bests }) => [name, bests.length]), [['Ann_1', 2], ['Annx1', 0]])
    same([await store.mod.players({ text: '%' }), await store.mod.players({ id: 'nobody' })], [[], []])
  },
  'hiding a run brings back the best before it, on every board and period': async (store, { join, post, top, own }) => {
    await join('a', 'Ann')
    await join('b', 'Bob')
    await post('a', 199_999, { run: 'fake' })
    await post('b', 500, { now: NOON + 1 })
    await post('b', 199_998, { run: 'fake 2', now: NOON + 2 })
    const change = { board: SCORE, name: 'Bob', now: 199_998, after: 500 }
    const changes = ['all', 'd:2026-12-23', 'w:2026-12-21'].map((period) => ({ ...change, period }))
    const byPeriod = <T extends { period: string }>(list: T[]) => list.sort((a, b) => (a.period < b.period ? -1 : 1))
    same(byPeriod(await store.mod.hide({ run: 'fake 2', dry: true })), changes, 'dry')
    same(await top(), [['Ann', 199_999], ['Bob', 199_998]], 'dry changes nothing')
    same(byPeriod(await store.mod.hide({ run: 'fake 2', dry: false })), changes)
    same((await store.mod.hide({ run: 'fake', dry: false })).map(({ now, after }) => [now, after]), Array(3).fill([199_999, null]))
    same([await top(), await top({ period: 'all' })], [[['Bob', 500]], [['Bob', 500]]])
    same(await own('a'), { rank: 1, value: 199_999 }, 'nothing tells them')
    same([await store.mod.hide({ run: 'nothing', dry: false }), await store.mod.hide({ run: 'fake 2', dry: true })], [[], []])
  },
  'several fakes can be hidden in any order, also once a better score has replaced them': async (store, { join, post, top }) => {
    for (const [key, name, order] of [['a', 'Ann', ['1', '2']], ['b', 'Bob', ['2', '1']]] as const) {
      await join(key, name)
      await post(key, 500, { now: NOON + 1 })
      await post(key, 150_000, { run: `${key}1`, now: NOON + 2 })
      await post(key, 160_000, { run: `${key}2`, now: NOON + 3 })
      for (const n of order) await store.mod.hide({ run: key + n, dry: false })
    }
    same(await top(), [['Ann', 500], ['Bob', 500]])
  },
  'after a hidden run any score counts as a new best, and the hidden one never comes back': async (store, { join, post, ranks, top, own }) => {
    await join('a', 'Ann')
    await join('b', 'Bob')
    await post('a', 199_999, { run: 'fake' })
    await post('b', 700)
    await store.mod.hide({ run: 'fake', dry: false })
    same(await ranks(post('a', 300, { run: 'real' })), { today: 2, week: 2, all: 2, newBest: true })
    same([await top(), await own('a')], [[['Bob', 700], ['Ann', 300]], { rank: 2, value: 300 }])
    await store.mod.hide({ run: 'real', dry: false })
    same(await top(), [['Bob', 700]])
  },
  'the last few bests are remembered, and no more': async (store, { join, post, top }) => {
    await join('a', 'Ann')
    for (let i = 1; i <= 15; i++) await post('a', 500 + i, { run: `run ${i}`, now: NOON + i })
    for (let i = 15; i > 5; i--) await store.mod.hide({ run: `run ${i}`, dry: false })
    same(await top(), [['Ann', 505]])
    await store.mod.hide({ run: 'run 5', dry: false })
    same(await top(), [])
  },
  'a blocked player vanishes, still gets answers, and can come back': async (store, { join, post, ranks, top, own }) => {
    const { id } = await join('a', 'Ann')
    await join('b', 'Bob')
    await post('a', 900)
    same(await store.mod.block({ player: id, blocked: true }), true)
    same(await ranks(post('b', 700)), { today: 1, week: 1, all: 1, newBest: true }, 'they no longer count')
    same(await ranks(post('a', 1_000)), { today: 1, week: 1, all: 1, newBest: true })
    await post('a', 1_100, { now: NOON + DAY }) // a row that didn't exist when they were blocked
    same([await top(), await top({ now: NOON + DAY }), await own('a')], [[['Bob', 700]], [], { rank: 1, value: 1_000 }])
    same((await store.mod.players({ id })).map(({ blocked }) => blocked), [true])
    await store.mod.block({ player: id, blocked: false })
    same([await top(), await top({ now: NOON + DAY })], [[['Ann', 1_000], ['Bob', 700]], [['Ann', 1_100]]])
    same(await store.mod.block({ player: 'nobody', blocked: true }), false)
  },
  'moderators can rename a player': async (store, { join, post, top }) => {
    const { id } = await join('a', 'Ann')
    await post('a', 900)
    same(await store.mod.rename({ player: id, name: 'Cat Fan', fold: 'cat fan' }), true)
    same([await top(), (await store.mod.players({ text: 'cat f' })).length], [[['Cat Fan', 900]], 1])
    same(await store.mod.rename({ player: 'nobody', name: 'Cat', fold: 'cat' }), false)
  },
  'moderators can delete a player and everything about them': async (store, { join, post, ranks, top }) => {
    const { id } = await join('a', 'Ann', { conn: 'home' })
    await join('b', 'ann', { conn: 'home' }) // another browser of theirs
    await join('c', 'Cat')
    await post('a', 900, { run: 'one' })
    await post('b', 950, { run: 'two' })
    await post('c', 100)
    same(await store.mod.forget({ player: id }), true)
    same([await top(), await top({ period: 'all' }), await store.mod.players({ id })], [[['Cat', 100]], [['Cat', 100]], []])
    same((await store.mod.runs({ flagged: false, limit: 30 })).map(({ name }) => name), ['Cat'])
    same([await post('a', 1), await post('b', 1)], Array(2).fill({ error: 'unknown-player' }), 'their browsers')
    same(await post('c', 5_000, { run: 'one' }), { error: 'used' }, 'their run')
    const again = await join('d', 'Ann', { conn: 'home' })
    same([again.joined, again.id === id], [false, false], 'the same name on the same connection')
    same(await ranks(post('d', 200)), { today: 1, week: 1, all: 1, newBest: true })
    same(await store.mod.forget({ player: id }), false)
  }
}

/**
 * What every store must do, for any test runner:
 *
 * ```js
 * for (const { name, run } of storeTests) test(name, () => run(anEmptyStore()))
 * ```
 */
export const storeTests: StoreTest[] = Object.entries(tests).map(([name, run]) => ({ name, run: (store) => run(store, visit(store)) }))
