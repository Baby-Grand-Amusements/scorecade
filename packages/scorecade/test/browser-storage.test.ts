import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readBoards } from '../src/boards.ts'
import { safeStorage } from '../src/device.ts'
import { browserStorage } from '../src/storages/browser.ts'
import type { Period } from '../src/types.ts'
import { fakeStorage, fullStorage } from './helpers/storage.ts'

const boards = readBoards({ score: { name: 'Score' }, lap: { name: 'Lap', format: 'time' } })
const HOUR = 3_600_000
const player = (name: string) => ({ id: `id-${name.toLowerCase()}`, name, key: 'k'.repeat(32) })

function setup(real: Storage = fakeStorage()) {
  const clock = { now: new Date(2026, 11, 30, 12).getTime() } // a Wednesday at noon
  const storage = browserStorage({ device: safeStorage(() => real), prefix: 'test', now: () => clock.now })
  let runs = 0
  const save = async (name: string, value: number, board = 'score', at = clock.now) => {
    const { boards: ranks } = await storage.save({ game: 'demo', run: { id: `run-${++runs}`, at }, player: player(name), scores: { [board]: value }, boards })
    return ranks[board]!
  }
  const top = async (period: Period = 'today', board = 'score', limit = 10) =>
    (await storage.top({ game: 'demo', board: boards[board]!, period, limit })).map(({ name, value }) => `${name} ${value}`)
  return { real, clock, storage, save, top }
}

test('each player has one row, their best, and the best rows come first', async () => {
  const { save, top } = setup()
  assert.deepEqual(await save('Ann', 500), { today: 1, week: 1, all: 1, newBest: true })
  assert.deepEqual(await save('Bob', 700), { today: 1, week: 1, all: 1, newBest: true })
  assert.deepEqual(await save('Ann', 400), { today: 2, week: 2, all: 2, newBest: false })
  assert.deepEqual(await top(), ['Bob 700', 'Ann 500'])
  assert.deepEqual(await save('Ann', 900), { today: 1, week: 1, all: 1, newBest: true })
  assert.deepEqual(await top(), ['Ann 900', 'Bob 700'])
  assert.deepEqual(await top('all', 'score', 1), ['Ann 900'])
})

test('lower is better on a time board, and the earlier of two equal scores ranks higher', async () => {
  const { clock, save, top } = setup()
  await save('Ann', 9_000, 'lap')
  clock.now += 1_000
  await save('Bob', 8_000, 'lap')
  clock.now += 1_000
  assert.equal((await save('Cat', 9_000, 'lap')).today, 3)
  assert.deepEqual(await top('today', 'lap'), ['Bob 8000', 'Ann 9000', 'Cat 9000'])
})

test('a new day empties Today, a new week empties Week, and nothing old is left behind', async () => {
  const { real, clock, save, top } = setup()
  await save('Ann', 500)
  clock.now += 24 * HOUR // Thursday
  assert.deepEqual([await top('today'), await top('week'), await top('all')], [[], ['Ann 500'], ['Ann 500']])
  assert.deepEqual(await save('Ann', 300), { today: 1, week: 1, all: 1, newBest: false })
  assert.deepEqual([await top('today'), await top('week')], [['Ann 300'], ['Ann 500']])
  clock.now += 5 * 24 * HOUR // the next Tuesday
  assert.deepEqual([await top('week'), await top('all')], [[], ['Ann 500']])
  await save('Bob', 100)
  const saved = Object.keys(JSON.parse(real.getItem('test:boards:demo/score@1')!))
  assert.deepEqual(saved.sort(), ['all', 'd:2027-01-05', 'w:2027-01-04'])
})

test('a run from an earlier day, such as one that waited for a name, only counts for the days it was played on', async () => {
  const { clock, save, top } = setup()
  const now = clock.now // a Wednesday
  await save('Bob', 100)
  assert.deepEqual(await save('Ann', 900, 'score', now - 24 * HOUR), { week: 1, all: 1, newBest: true })
  assert.deepEqual([await top('today'), await top('week'), await top('all')], [['Bob 100'], ['Ann 900', 'Bob 100'], ['Ann 900', 'Bob 100']])
  assert.deepEqual(await save('Cat', 800, 'score', now - 24 * 24 * HOUR), { all: 2, newBest: true })
  assert.deepEqual([await top('today'), await top('week'), await top('all')], [['Bob 100'], ['Ann 900', 'Bob 100'], ['Ann 900', 'Cat 800', 'Bob 100']])
  // The device's clock was ahead when it was played, or it was never written down.
  assert.equal((await save('Dee', 50, 'score', now + 48 * HOUR)).today, 2)
  assert.equal((await save('Eve', 40, 'score', undefined as never)).today, 3)
})

test('a board keeps its best 100 players', async () => {
  const { real, save, top } = setup()
  for (let i = 1; i <= 120; i++) await save(`P${i}`, i)
  assert.equal(JSON.parse(real.getItem('test:boards:demo/score@1')!).all.length, 100)
  assert.deepEqual(await top('all', 'score', 2), ['P120 120', 'P119 119'])
  const ranks = await save('Last', 1)
  assert.deepEqual(ranks, { today: 101, week: 101, all: 101, newBest: true })
  assert.equal(Object.keys(JSON.parse(real.getItem('test:names')!)).length, 100) // no names without a row
})

test('rank gives a player’s own place, or null', async () => {
  const { storage, save } = setup()
  await save('Ann', 500)
  await save('Bob', 700)
  const ask = (name: string) => storage.rank({ game: 'demo', board: boards.score!, period: 'today', player: player(name) })
  assert.deepEqual(await ask('Ann'), { rank: 2, value: 500 })
  assert.equal(await ask('Cat'), null)
})

test('a new name shows on the rows a player already has', async () => {
  const { storage, save, top } = setup()
  await save('Ann', 500)
  await storage.rename({ game: 'demo', player: player('Ann'), name: 'Annie', separate: false })
  assert.deepEqual(await top(), ['Annie 500'])
})

test('forgetting a player removes them from every board and leaves the others', async () => {
  const { real, storage, save, top } = setup()
  await save('Ann', 500)
  await save('Ann', 5_000, 'lap')
  await save('Bob', 300)
  await storage.forget({ game: 'demo', player: player('Ann') })
  assert.deepEqual([await top(), await top('all', 'lap')], [['Bob 300'], []])
  assert.ok(!real.getItem('test:names')!.includes('ann'))
})

test('two games that share a player keep their boards apart', async () => {
  const { storage, save, top } = setup()
  await save('Ann', 500)
  await storage.save({ game: 'other', run: { id: 'x', at: 0 }, player: player('Ann'), scores: { score: 9 }, boards })
  assert.deepEqual(await top('all'), ['Ann 500'])
  assert.deepEqual((await storage.top({ game: 'other', board: boards.score!, period: 'all', limit: 5 })).map(({ value }) => value), [9])
})

test('a new season starts afresh', async () => {
  const { storage, save } = setup()
  await save('Ann', 500)
  assert.deepEqual(await storage.top({ game: 'demo', board: { ...boards.score!, season: 2 }, period: 'all', limit: 10 }), [])
})

test('damaged saved scores are ignored and replaced', async () => {
  for (const damaged of ['{', 'null', '[]', '"x"', '{"all":5}', '{"all":[1,null,["id-x"],["id-y","9",1],[7,8,9]]}']) {
    const { save, top } = setup(fakeStorage({ 'test:boards:demo/score@1': damaged, 'test:names': damaged }))
    assert.deepEqual(await top('all'), [], damaged)
    await save('Ann', 500)
    assert.deepEqual(await top('all'), ['Ann 500'], damaged)
  }
})

test('a full or blocked browser keeps scores until the page closes', async () => {
  for (const real of [fullStorage(), undefined]) {
    const { save, top } = real ? setup(real) : setup(null as unknown as Storage)
    await save('Ann', 500)
    await save('Bob', 700)
    assert.deepEqual(await top('all'), ['Bob 700', 'Ann 500'])
  }
})
