import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { BoardView } from '../src/types.ts'
import { play, settle, setup } from './helpers/page.ts'

// A page that can be hidden and that notices input.
const web = globalThis as any

function fakeWindow(t: TestContext) {
  const page = new EventTarget() as EventTarget & { hidden: boolean }
  const view = new EventTarget()
  page.hidden = false
  const before = { document: web.document, add: web.addEventListener, remove: web.removeEventListener }
  web.document = page
  web.addEventListener = view.addEventListener.bind(view)
  web.removeEventListener = view.removeEventListener.bind(view)
  t.after(() => {
    web.document = before.document
    web.addEventListener = before.add
    web.removeEventListener = before.remove
  })
  return {
    show(visible: boolean) {
      page.hidden = !visible
      page.dispatchEvent(new Event('visibilitychange'))
    },
    touch: () => view.dispatchEvent(new Event('pointerdown'))
  }
}

async function watching(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const view = fakeWindow(t)
  const context = await setup()
  const drawn: BoardView[] = []
  const stop = context.scores.watch('points', { period: 'today' }, (board) => drawn.push(board))
  await settle()
  const pass = async (ms: number, step = 1_000) => {
    for (let waited = 0; waited < ms; waited += step) {
      t.mock.timers.tick(step)
      await settle()
    }
  }
  const polls = () => context.backend.asked('top').filter(({ board }) => board.id === 'points').length
  return { ...context, ...view, drawn, stop, pass, polls }
}

test('watch polls every 30 s while visible, and stops when asked', async (t) => {
  const { drawn, stop, pass, polls } = await watching(t)
  assert.equal(polls(), 1)
  assert.deepEqual(drawn, [{ rows: [], me: null, offline: false }])
  await pass(29_000)
  assert.equal(polls(), 1)
  await pass(1_000)
  assert.equal(polls(), 2)
  stop()
  await pass(120_000, 10_000)
  assert.equal(polls(), 2)
  assert.equal(drawn.length, 2)
})

test('watch does not poll while hidden, and catches up when shown', async (t) => {
  const { show, pass, polls } = await watching(t)
  show(false)
  await pass(120_000, 10_000)
  assert.equal(polls(), 1)
  show(true)
  await settle()
  assert.equal(polls(), 2)
  show(false)
  show(true) // flicking between tabs doesn't ask again
  await settle()
  assert.equal(polls(), 2)
  await pass(30_000)
  assert.equal(polls(), 3)
})

test('watch waits longer after errors, up to 5 minutes, and recovers', async (t) => {
  const { backend, touch, drawn, pass, polls } = await watching(t)
  backend.override = () => { throw new Error('down') }
  await pass(30_000)
  assert.equal(polls(), 2)
  assert.equal(drawn.at(-1)!.offline, true)
  const gaps: number[] = []
  for (let i = 0; i < 5; i++) {
    const before = polls()
    let waited = 0
    while (polls() === before) {
      touch()
      await pass(10_000, 10_000)
      waited += 10
    }
    gaps.push(waited)
  }
  assert.deepEqual(gaps, [60, 120, 240, 300, 300])
  backend.override = null
  touch()
  await pass(300_000, 10_000)
  assert.equal(drawn.at(-1)!.offline, false)
  const before = polls()
  touch()
  await pass(30_000)
  assert.equal(polls(), before + 1)
})

test('watch stops after 10 minutes without input and resumes on input', async (t) => {
  const { touch, pass, polls } = await watching(t)
  await pass(600_000, 10_000)
  const before = polls()
  assert.ok(before >= 20)
  await pass(600_000, 10_000)
  assert.equal(polls(), before)
  touch()
  await settle()
  assert.equal(polls(), before + 1)
  await pass(30_000)
  assert.equal(polls(), before + 2)
})

test('two watchers on one board share one request', async (t) => {
  const { scores, drawn, stop, pass, polls } = await watching(t)
  const second: BoardView[] = []
  const stopSecond = scores.watch('points', { period: 'today' }, (board) => second.push(board))
  await settle()
  assert.equal(polls(), 1)
  assert.deepEqual(second, drawn)
  await pass(30_000)
  assert.equal(polls(), 2)
  assert.equal(second.length, 2)
  stop()
  await pass(30_000)
  assert.deepEqual([polls(), drawn.length, second.length], [3, 2, 3])
  stopSecond()
})

test('watching a board again shows the last answer at once, and asks only when it is 30 s old', async (t) => {
  const { scores, stop, pass, polls } = await watching(t)
  stop()
  await pass(10_000)
  const again: BoardView[] = []
  const stopAgain = scores.watch('points', { period: 'today' }, (board) => again.push(board))
  await settle()
  assert.deepEqual([again.length, polls()], [1, 1])
  await pass(20_000)
  assert.deepEqual([again.length, polls()], [2, 2])
  stopAgain()
  await pass(40_000)
  scores.watch('points', { period: 'today' }, (board) => again.push(board))
  await settle()
  assert.equal(polls(), 3)
})

test('a new score or a change of player drops the answers kept from before', async (t) => {
  const { scores, stop, polls } = await watching(t)
  stop()
  await scores.setName('Ann')
  scores.watch('points', { period: 'today' }, () => {})()
  assert.equal(polls(), 2)
  await settle()
  await play(scores)
  const seen: BoardView[] = []
  scores.watch('points', { period: 'today' }, (board) => seen.push(board))
  await settle()
  assert.equal(polls(), 3)
  assert.equal(seen.length, 1)
})

test('an answer that never came is not kept', async (t) => {
  const { backend, scores, stop } = await watching(t)
  stop()
  const seen: boolean[] = []
  const look = async () => {
    const stopLooking = scores.watch('time', {}, (board) => seen.push(board.offline))
    await settle()
    stopLooking()
  }
  backend.override = () => { throw new TypeError('Failed to fetch') }
  await look()
  backend.override = null
  await look()
  assert.deepEqual(seen, [true, false])
})

test('watch reads the player’s own row when it opens and after they post, not on every poll', async (t) => {
  const { backend, scores, drawn, pass, polls } = await watching(t)
  const own = () => backend.asked('rank').length
  assert.equal(own(), 0)
  await scores.setName('Ann')
  await settle()
  assert.equal(own(), 1)
  assert.deepEqual(drawn.at(-1)!.me, { rank: 4, value: 70 })
  await pass(90_000, 10_000)
  assert.equal(own(), 1)
  assert.deepEqual(drawn.at(-1)!.me, { rank: 4, value: 70 })
  const before = polls()
  await play(scores)
  await settle()
  assert.deepEqual([own(), polls()], [2, before + 1])
})

test('a score posted while the board is still loading is not missed', async (t) => {
  const { backend, scores, drawn } = await watching(t)
  let answer: (value: unknown) => void
  backend.override = (name) => (name === 'rank' ? new Promise((resolve) => { answer = resolve }) : undefined)
  await scores.setName('Ann')
  await settle() // the board is now waiting for Ann's row, which is still empty
  const early = answer!
  backend.override = null
  await play(scores)
  early(null)
  await settle()
  assert.deepEqual(drawn.at(-1)!.me, { rank: 4, value: 70 })
})

test('a mistake in one callback does not stop the others', async (t) => {
  const { scores } = await watching(t)
  const errors = t.mock.method(console, 'error', () => {})
  const seen: BoardView[] = []
  scores.watch('time', {}, () => { throw new Error('oops') })
  scores.watch('time', {}, (board) => seen.push(board))
  await settle()
  assert.equal(seen.length, 1)
  assert.equal(errors.mock.callCount(), 1)
})
