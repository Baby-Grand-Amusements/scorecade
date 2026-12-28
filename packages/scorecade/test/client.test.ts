import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { inside } from '../src/client.ts'
import { ScoreError } from '../src/errors.ts'
import { fakeStorage, fullStorage } from './helpers/storage.ts'
import { BOARDS, fakeBackend, openPage, play, playersIn, RANKS, savedNames, settle, setup, waitingIn } from './helpers/page.ts'

const offline = () => { throw new TypeError('Failed to fetch') }

let warned: string[] = []
beforeEach((t) => {
  warned = []
  const note = (...parts: unknown[]) => void warned.push(parts.map(String).join(' '))
  ;(t as any).mock.method(console, 'warn', note)
})

// Setting up

test('with only a game and its boards, scores are kept in this browser', async () => {
  const scores = await openPage({ local: fakeStorage() })
  assert.deepEqual(await play(scores), { status: 'needs-name' })
  assert.deepEqual(await scores.setName('Ann'), { ok: true })
  await settle()
  assert.deepEqual(scores.latest, { status: 'saved', boards: { points: { today: 1, week: 1, all: 1, newBest: true } } })
  const { rows, me, offline: down } = await scores.top('points')
  assert.deepEqual(rows.map(({ rank, name, value }) => [rank, name, value]), [[1, 'Ann', 500]])
  assert.deepEqual([me, down], [{ rank: 1, value: 500 }, false])
})

test('one object per game and page; different options the second time are pointed out', async () => {
  const { createScores } = await import('../src/registry.ts?page=same' as string)
  const options = { game: 'demo', boards: BOARDS }
  const scores = createScores(options)
  assert.equal(createScores({ ...options }), scores)
  assert.deepEqual(warned, [])
  assert.equal(createScores({ game: 'demo', boards: { points: { name: 'Changed' } } }), scores)
  assert.match(warned[0]!, /"demo".*already/)
  assert.notEqual(createScores({ ...options, game: 'other' }), scores)
})

test('mistakes in the setup throw at once and say what to change', async () => {
  const wrong: [unknown, RegExp][] = [
    [undefined, /game/],
    [{ boards: BOARDS }, /game/],
    [{ game: 'My Game', boards: BOARDS }, /"My Game".*lowercase letters, numbers and dashes/],
    [{ game: 'demo' }, /boards/],
    [{ game: 'demo', boards: BOARDS, board: 'x' }, /"board".*game, boards, url, storage, savedAs, text/],
    [{ game: 'demo', boards: BOARDS, storage: {} }, /storage\.save.*function/],
    [{ game: 'demo', boards: BOARDS, storage: { save() {} } }, /storage\.top.*function/],
    [{ game: 'demo', boards: BOARDS, storage: { save() {}, top() {}, rank: 5 } }, /storage.*rank/],
    [{ game: 'demo', boards: BOARDS, savedAs: '' }, /savedAs/]
  ]
  const { createScores } = await import('../src/registry.ts?page=wrong' as string)
  for (const [options, message] of wrong) assert.throws(() => createScores(options), (error: any) => error instanceof TypeError && message.test(error.message), String(message))
})

// Runs

test('a known player’s run is saved and reports its ranks', async () => {
  const { backend, local, scores } = await setup()
  await scores.setName('Ann')
  const seen: unknown[] = []
  scores.addEventListener('change', () => seen.push(scores.latest?.status))
  const result = await play(scores)
  assert.deepEqual(result, { status: 'saved', boards: { points: RANKS } })
  assert.deepEqual(scores.latest, result)
  assert.deepEqual(seen, ['waiting', 'saved'])
  const [{ game, run, player, scores: values, boards }] = backend.asked('save')
  assert.deepEqual([game, run.ticket, player.name, values, Object.keys(boards)], ['demo', 'ticket-2', 'Ann', { points: 500 }, ['points']])
  assert.ok(Math.abs(run.at - Date.now()) < 5_000)
  assert.deepEqual(waitingIn(local), [])
})

test('a storage with only save and top works, and ranks come from the top rows', async () => {
  const kept: any[] = []
  const storage = {
    save({ player, scores }: any) { kept.push({ id: player.id, name: player.name, value: scores.points }) },
    top: ({ limit }: any) => [{ id: 'zed', name: 'Zed', value: 900 }, ...kept].sort((a, b) => b.value - a.value).slice(0, limit)
  }
  const { scores } = await setup({ storage })
  await scores.setName('Ann')
  assert.deepEqual(await play(scores), { status: 'saved', boards: { points: { today: 2, newBest: true } } })
  assert.deepEqual((await scores.top('points')).me, { rank: 2, value: 500 })
  assert.equal(inside(scores).canForget, false)
})

test('nothing that a storage does makes finish throw, or wait longer than 0.8 seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const [name, act] of Object.entries({ throwing: offline, rejecting: () => Promise.reject(new Error('no')), hanging: () => new Promise(() => {}) })) {
    const { backend, scores } = await setup()
    await scores.setName('Ann')
    const run = scores.start()
    await settle()
    backend.override = act
    const finished = run.finish({ points: 500 })
    await settle()
    t.mock.timers.tick(800)
    assert.deepEqual(await finished, { status: 'waiting', reason: name === 'hanging' ? 'sending' : 'offline' }, name)
    await settle()
    t.mock.timers.tick(8_000)
    await settle()
    assert.deepEqual(scores.latest, { status: 'waiting', reason: 'offline' }, name)
    const [naming, board] = [scores.setName('Bob'), scores.top('points')]
    await settle()
    t.mock.timers.tick(8_000)
    assert.deepEqual(await naming, { ok: false, reason: 'offline' }, name)
    assert.deepEqual(await board, { rows: [], me: null, offline: true }, name)
  }
})

test('a storage that is slow at first still gets its say: latest moves on after finish', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { backend, scores } = await setup()
  await scores.setName('Ann')
  let answer: (value: unknown) => void
  backend.override = (name) => (name === 'save' ? new Promise((resolve) => { answer = resolve }) : undefined)
  const finished = play(scores)
  await settle()
  t.mock.timers.tick(800)
  assert.deepEqual(await finished, { status: 'waiting', reason: 'sending' })
  answer!({ boards: { points: RANKS } })
  await settle()
  assert.deepEqual(scores.latest, { status: 'saved', boards: { points: RANKS } })
})

test('a storage that keeps failing is mentioned once in the console, with its error', async () => {
  const { backend, scores } = await setup()
  await scores.setName('Ann')
  backend.override = (name) => (name === 'save' ? offline() : undefined)
  await play(scores)
  await play(scores)
  assert.equal(warned.length, 1)
  assert.match(warned[0]!, /storage\.save.*Failed to fetch/s)
  backend.override = null
  await play(scores)
  backend.override = (name) => (name === 'save' ? offline() : undefined)
  await play(scores)
  assert.equal(warned.length, 2)
  assert.ok(!warned.join().includes(playersIn({ getItem: () => localStorage.getItem('scorecade:v1:demo/storage:players') } as any).list[0].key))
})

test('finish waits for whatever is about to show the results, and lets go after 0.8 seconds', async (t) => {
  const { scores } = await setup()
  await scores.setName('Ann')
  const seen: string[] = []
  let ready: () => void
  inside(scores).views.add({
    finishing: () => seen.push('finishing'),
    ready: (boards) => new Promise((resolve) => { seen.push(`ready ${boards} ${scores.latest?.status}`); ready = resolve }),
    finished: () => seen.push('finished')
  })
  let done = false
  const finished = play(scores).then((result) => { done = true; return result })
  assert.deepEqual(seen, ['finishing'])
  await settle()
  assert.deepEqual([seen.at(-1), done], ['ready points saved', false])
  ready!()
  assert.equal((await finished).status, 'saved')
  assert.equal(seen.at(-1), 'finished')

  t.mock.timers.enable({ apis: ['setTimeout'] })
  const late = play(scores)
  await settle()
  t.mock.timers.tick(800)
  assert.equal((await late).status, 'saved') // it is saved, only the drawing was slow
  assert.equal(seen.at(-1), 'finished')
})

test('scores that make no sense are pointed out and never thrown back', async () => {
  const { backend, scores } = await setup()
  await scores.setName('Ann')
  for (const values of [undefined, null, 500, { nope: 5 }, { points: NaN }, { points: 1.5 }, { points: '500' }, { constructor: 5 }]) {
    const before = warned.length
    assert.deepEqual(await scores.start().finish(values as any), { status: 'kept', reason: 'no-score' })
    assert.equal(warned.length, before + 1, String(JSON.stringify(values)))
  }
  assert.match(warned[3]!, /"nope".*points, time, count/)
  assert.match(warned[5]!, /1\.5.*whole number/)
  assert.deepEqual(backend.asked('save'), [])
  assert.equal(scores.best('nope'), null)
  assert.equal(scores.format('nope', 5), '5')
  assert.deepEqual(await scores.top('nope'), { rows: [], me: null, offline: true })
})

test('finishing a run twice saves it once', async () => {
  const { backend, scores } = await setup()
  await scores.setName('Ann')
  const run = scores.start()
  const [one, two] = await Promise.all([run.finish({ points: 500 }), run.finish({ points: 900 })])
  assert.deepEqual(one, two)
  assert.equal(backend.asked('save').length, 1)
})

test('a new run says it is being sent even while the last one still is, and an older answer never replaces it', async () => {
  const { backend, scores } = await setup()
  await scores.setName('Ann')
  const answers: ((value: unknown) => void)[] = []
  backend.override = (name) => (name === 'save' ? new Promise((resolve) => answers.push(resolve)) : undefined)
  play(scores, { points: 100 })
  await settle()
  const seen: unknown[] = []
  scores.addEventListener('change', () => seen.push(scores.latest))
  play(scores, { points: 900 })
  assert.deepEqual(seen, [{ status: 'waiting', reason: 'sending' }])
  await settle()
  answers[1]!({ boards: { points: { today: 1 } } })
  await settle()
  answers[0]!({ boards: { points: { today: 50 } } })
  await settle()
  assert.deepEqual(scores.latest, { status: 'saved', boards: { points: { today: 1 } } })
})

test('a run that began while the storage was out of reach stays on this device', async (t) => {
  const { backend, local, scores } = await setup()
  await scores.setName('Ann')
  backend.override = (name) => (name === 'start' ? offline() : undefined)
  assert.deepEqual(await play(scores), { status: 'kept', reason: 'offline' })

  t.mock.timers.enable({ apis: ['setTimeout'] })
  backend.override = (name) => (name === 'start' ? new Promise(() => {}) : undefined)
  const run = scores.start()
  await settle()
  t.mock.timers.tick(5_000)
  assert.deepEqual(await run.finish({ points: 500 }), { status: 'kept', reason: 'offline' })
  assert.deepEqual([backend.asked('save').length, waitingIn(local)], [0, []])
})

test('personal bests are kept at once, whatever the storage does, for high and low boards', async () => {
  const { backend, scores, page } = await setup()
  backend.override = () => new Promise(() => {})
  assert.equal(scores.best('points'), null)
  scores.start().finish({ points: 500, time: 90_000 })
  assert.deepEqual([scores.best('points'), scores.best('time')], [500, 90_000])
  scores.start().finish({ points: 300, time: 60_000 })
  assert.deepEqual([scores.best('points'), scores.best('time')], [500, 60_000])
  assert.equal((await page()).best('points'), 500)
})

test('scores under a board’s min are left out; with none left the run only counts here', async () => {
  const { backend, scores } = await setup()
  await scores.setName('Ann')
  await play(scores, { points: 0, time: 5_000 })
  assert.deepEqual(backend.asked('save')[0].scores, { time: 5_000 })
  assert.deepEqual(await play(scores, { points: 0 }), { status: 'kept', reason: 'below-min' })
  const loss = await openPage({ local: fakeStorage(), boards: { tips: { name: 'Tips', format: 'cash' } } })
  assert.deepEqual(await play(loss, { tips: -300 }), { status: 'needs-name' }) // cash has no minimum
})

// Names

test('a first run waits for a name, then is saved once with it', async () => {
  const { backend, local, scores } = await setup()
  assert.equal(scores.player, null)
  assert.deepEqual(await play(scores), { status: 'needs-name' })
  assert.deepEqual([backend.asked('save').length, waitingIn(local).length], [0, 1])
  assert.deepEqual(await scores.setName('Ann'), { ok: true })
  await settle()
  assert.equal(scores.latest?.status, 'saved')
  assert.deepEqual(scores.player, { id: 'server-2', name: 'Ann', tag: 'R-2' })
  assert.equal(backend.asked('save').length, 1)
  assert.deepEqual(waitingIn(local), [])
})

test('every run that waited for a name is saved with it', async () => {
  const { backend, scores } = await setup()
  await play(scores, { points: 900 })
  await play(scores, { points: 100 })
  await scores.setName('Ann')
  await settle()
  assert.deepEqual(backend.asked('save').map(({ scores: { points } }) => points).sort(), [100, 900])
})

test('skipping drops the waiting run and leaves the personal best', async () => {
  const { backend, local, scores } = await setup()
  await play(scores)
  scores.skip()
  assert.deepEqual(scores.latest, { status: 'kept', reason: 'skipped' })
  assert.deepEqual(waitingIn(local), [])
  await scores.setName('Ann')
  await settle()
  assert.deepEqual([backend.asked('save').length, scores.best('points')], [0, 500])
})

test('a name that is refused, too soon or badly formed says so and changes nothing', async () => {
  const { backend, scores } = await setup()
  await play(scores)
  for (const name of ['José', 'x', '12345', 'cat1234567', '', '   ', 'x'.repeat(17), null, undefined])
    assert.deepEqual(await scores.setName(name as string), { ok: false, reason: 'format' }, String(name))
  assert.deepEqual(backend.asked('rename'), [])
  assert.deepEqual(await scores.setName('rude'), { ok: false, reason: 'refused' })
  backend.override = () => { throw { code: 'slow-down' } } // not even a real ScoreError
  assert.deepEqual(await scores.setName('Ann'), { ok: false, reason: 'slow-down' })
  assert.deepEqual([scores.player, scores.latest?.status], [null, 'needs-name'])
  backend.override = null
  assert.deepEqual(await scores.setName('  Tuna   Queen '), { ok: true })
  assert.equal(scores.player?.name, 'Tuna Queen')
})

test('one name chosen twice at once asks once; two names go one after the other', async () => {
  const { backend, scores } = await setup()
  await play(scores)
  assert.deepEqual(await Promise.all([scores.setName('Ann'), scores.setName('Ann')]), [{ ok: true }, { ok: true }])
  await settle()
  assert.deepEqual([backend.asked('rename').length, backend.asked('save').length], [1, 1])
  await Promise.all([scores.setName('Annie'), scores.setName('Anna')])
  assert.deepEqual(backend.asked('rename').map(({ name }) => name), ['Ann', 'Annie', 'Anna'])
  assert.equal(scores.player?.name, 'Anna')
})

test('a storage without rename gets the new name with the next score, under the same id', async () => {
  const { storage: { save, top }, asked } = fakeBackend()
  const { scores } = await setup({ storage: { save: async (request) => { try { return await save(request) } catch { return undefined } }, top } })
  await scores.setName('Ann')
  await play(scores)
  await scores.setName('Annie')
  await play(scores)
  const players = asked('save').map(({ player }) => player)
  assert.deepEqual(players.map(({ name }) => name), ['Ann', 'Annie'])
  assert.match(players[0].id, /^[0-9a-f]{16}$/)
  assert.deepEqual([players[0].id, players[0].key], [players[1].id, players[1].key])
})

// Runs that wait

// Leaves one run saved on the device, as if the connection dropped at the end of it.
async function strand({ backend, scores }: Awaited<ReturnType<typeof setup>>) {
  await scores.setName('Ann')
  backend.override = (name) => (name === 'save' ? offline() : undefined)
  assert.deepEqual(await play(scores), { status: 'waiting', reason: 'offline' })
  backend.override = null
}

test('a saved run is tried again on the next page, with the same id, until the storage takes it or says never', async () => {
  for (const code of ['offline', 'slow-down', 'refused']) {
    const context = await setup()
    await strand(context)
    const { backend, local, page } = context
    backend.override = (name) => { if (name === 'save') throw new ScoreError(code as any) }
    await page()
    await settle()
    assert.equal(waitingIn(local).length, code === 'refused' ? 0 : 1, code)
    backend.override = null
    await page()
    await settle()
    assert.deepEqual(waitingIn(local), [], code)
    const [first, second] = backend.asked('save')
    assert.deepEqual([second.run, second.scores, second.player], [first.run, first.scores, first.player])
  }
})

test('two tabs trying one saved run again: both use its id, and it is gone afterwards', async () => {
  const context = await setup()
  await strand(context)
  await Promise.all([context.page(), context.page()])
  await settle()
  const ids = context.backend.asked('save').map(({ run }) => run.id)
  assert.deepEqual([ids.length, new Set(ids).size, waitingIn(context.local)], [3, 1, []])
})

test('a refused run says so and is not kept', async () => {
  const { backend, local, scores } = await setup()
  await scores.setName('Ann')
  backend.override = (name) => { if (name === 'save') throw new ScoreError('refused') }
  assert.deepEqual(await play(scores), { status: 'kept', reason: 'refused' })
  assert.deepEqual([waitingIn(local), warned], [[], []])
})

test('a run that has waited longer than a day is dropped, but only after one more try', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const context = await setup()
  await strand(context)
  const { backend, local, page } = context
  const down = (name: string) => (name === 'save' ? offline() : undefined)
  backend.override = down
  t.mock.timers.tick(23 * 3_600_000)
  await page()
  await settle()
  assert.equal(waitingIn(local).length, 1)
  t.mock.timers.tick(2 * 3_600_000)
  await page()
  await settle()
  assert.deepEqual([waitingIn(local).length, backend.asked('save').length], [0, 3])
})

test('if the storage no longer knows the player, a name is asked for again and the run waits', async () => {
  const { backend, local, scores } = await setup()
  await scores.setName('Ann')
  backend.people.clear()
  assert.deepEqual(await play(scores), { status: 'needs-name' })
  assert.deepEqual([scores.player, waitingIn(local).length], [null, 1])
  await scores.setName('Ann')
  await settle()
  assert.equal(scores.latest?.status, 'saved')
})

test('the best run is never the one that makes room, however many are played before choosing a name', async () => {
  const local = fakeStorage()
  const scores = await openPage({ local, boards: { ...BOARDS, lap: { name: 'Lap', format: 'time' } } } as any)
  await play(scores, { points: 1_000, lap: 90_000 })
  await play(scores, { points: 10, lap: 40_000 })
  for (let i = 0; i < 30; i++) await play(scores, { points: 20, lap: 60_000 })
  assert.equal(waitingIn(local).length, 20)
  await scores.setName('Ann')
  await settle()
  assert.equal((await scores.top('points')).me?.value, 1_000)
  assert.equal((await scores.top('lap')).me?.value, 40_000)
  assert.deepEqual(waitingIn(local), [])
})

test('runs kept in this browser are saved in the order they were played, so the newest one’s ranks are right', async () => {
  const scores = await openPage({ local: fakeStorage() })
  await scores.setName('Bob')
  await play(scores, { points: 50 })
  scores.newPlayer()
  await play(scores, { points: 100 })
  await play(scores, { points: 30 })
  await scores.setName('Ann')
  await settle()
  assert.deepEqual(scores.latest, { status: 'saved', boards: { points: { today: 1, week: 1, all: 1, newBest: false } } })
})

test('once a name is set, every run kept in this browser is on the board', async () => {
  const scores = await openPage({ local: fakeStorage() })
  await play(scores, { points: 12 })
  await play(scores, { points: 4 })
  await scores.setName('Wren')
  assert.deepEqual((await scores.top('points')).rows.map(({ value }) => value), [12])
  assert.equal(scores.latest?.status, 'saved')
})

test('a round that ends without a score, such as a lost race, clears the last result without a warning', async () => {
  const { local, scores } = await setup()
  await scores.setName('Ann')
  await play(scores)
  assert.deepEqual(await play(scores, {}), { status: 'kept', reason: 'no-score' })
  assert.deepEqual(scores.latest, { status: 'kept', reason: 'no-score' })
  assert.deepEqual([warned, waitingIn(local)], [[], []])
})

test('at most 20 runs wait on the device', async () => {
  const { local, scores } = await setup()
  for (let i = 0; i < 25; i++) await play(scores)
  assert.equal(waitingIn(local).length, 20)
})

test('a waiting run for a board that has since been taken out is dropped quietly', async () => {
  const context = await setup()
  await strand(context)
  await context.page({ boards: { other: { name: 'Other' } } })
  await settle()
  assert.deepEqual([waitingIn(context.local), context.backend.asked('save').length], [[], 1])
})

// A game that kept a best score before it had boards

test('a best score the game already kept counts, so a lower one isn’t called a new best', async () => {
  const boards = { points: { name: 'High score', best: 900 }, time: { name: 'Fastest', format: 'time', best: 60_000 } } as const
  const { backend, page, scores } = await setup({ boards })
  assert.deepEqual([scores.best('points'), scores.best('time')], [900, 60_000])
  await scores.setName('Ann')
  const newBests = async (points: number, time: number) => {
    const result = await play(scores, { points, time })
    return result.status === 'saved' && [Boolean(result.boards.points!.newBest), Boolean(result.boards.time!.newBest)]
  }
  for (const own of [true, false]) { // whether the storage says which ones are, or leaves it to us
    backend.override = (name) => (name === 'save' ? { boards: own ? { points: { today: 1, newBest: true }, time: { today: 1, newBest: true } } : {} } : undefined)
    assert.deepEqual(await newBests(800, 61_000), [false, false])
    assert.deepEqual(await newBests(900, 60_000), [false, false])
  }
  backend.override = null
  assert.deepEqual(await newBests(1_000, 59_000), [true, true])
  assert.deepEqual([scores.best('points'), scores.best('time')], [1_000, 59_000])
  assert.equal((await page({ boards })).best('points'), 1_000)
})

test('nothing kept yet, or something damaged, is as good as no best at all', async () => {
  for (const best of [0, null, undefined, NaN, 12.5, '900']) {
    const { scores } = await setup({ boards: { points: { name: 'High score', best: best as number } } })
    assert.equal(scores.best('points'), null, String(best))
  }
})

// Several players

test('newPlayer then setName claims the waiting run for the new player', async () => {
  const context = await setup()
  await strand(context) // Ann's run is saved on the device but hasn't been sent
  const { backend, local, scores } = context
  const ann = playersIn(local).list[0].key
  scores.newPlayer()
  assert.deepEqual([scores.player, scores.latest?.status], [null, 'needs-name'])
  await scores.setName('Mia')
  await settle()
  assert.equal(scores.latest?.status, 'saved')
  assert.notEqual(backend.asked('save').at(-1).player.key, ann)
  assert.deepEqual(scores.players, [{ name: 'Ann', active: false }, { name: 'Mia', active: true }])
  assert.equal(backend.people.get(ann)?.name, 'Ann')
})

test('newPlayer can be taken back: the first player and their waiting run return', async () => {
  const context = await setup()
  await strand(context)
  const { backend, local, scores } = context
  const ann = playersIn(local).list[0].key
  scores.newPlayer()()
  await settle()
  assert.deepEqual([scores.player?.name, scores.players.length], ['Ann', 1])
  assert.equal(backend.asked('save').at(-1).player.key, ann)
  assert.equal(scores.latest?.status, 'saved')
  assert.deepEqual(waitingIn(local), [])
})

test('taking newPlayer back leaves an earlier result as it was', async () => {
  const { backend, scores } = await setup()
  await scores.setName('Ann')
  await play(scores)
  const { latest } = scores
  scores.newPlayer()()
  await settle()
  assert.equal(scores.latest, latest)
  assert.deepEqual([scores.player?.name, backend.asked('save').length], ['Ann', 1])
})

test('newPlayer can’t be taken back once the new player has a run or a name', async () => {
  const { scores } = await setup()
  await scores.setName('Ann')
  const afterRun = scores.newPlayer()
  await play(scores)
  afterRun()
  assert.deepEqual([scores.player, scores.latest?.status], [null, 'needs-name'])
  await scores.setName('Mia')
  await settle()
  const afterName = scores.newPlayer()
  await scores.setName('Zoe')
  afterName()
  assert.equal(scores.player?.name, 'Zoe')
  await scores.forgetPlayer()
  scores.newPlayer()() // nobody to go back to
  assert.equal(scores.player, null)
})

test('a result is only shown to the player it is about, and is back when they are', async () => {
  const { scores } = await setup()
  await scores.setName('Ann')
  await play(scores)
  const { latest } = scores
  assert.equal(latest?.status, 'saved')
  scores.newPlayer()
  assert.equal(scores.latest, null)
  await scores.setName('Mia')
  await settle()
  assert.equal(scores.latest, null)
  scores.switchPlayer(0)
  assert.equal(scores.latest, latest)
  scores.switchPlayer(1)
  assert.equal((await play(scores)).status, 'saved')
  assert.notEqual(scores.latest, null)
})

test('an answer that arrives after someone else took over isn’t shown as theirs', async () => {
  const { backend, scores } = await setup()
  await scores.setName('Ann')
  let answer = () => {}
  backend.override = (name) => (name === 'save' ? new Promise((resolve) => { answer = () => resolve({ boards: { points: RANKS } }) }) : undefined)
  const run = play(scores)
  await settle()
  scores.newPlayer()
  await scores.setName('Mia')
  answer()
  await run
  await settle()
  assert.deepEqual([scores.player?.name, scores.latest], ['Mia', null])
  scores.switchPlayer(0)
  assert.deepEqual(scores.latest, { status: 'saved', boards: { points: RANKS } })
})

test('a player who is removed in another tab while their run is on its way: a name is asked for again', async () => {
  const { backend, page, scores } = await setup()
  await scores.setName('Ann')
  const other = await page()
  backend.override = async (name) => {
    if (name !== 'save') return
    backend.override = null
    await other.forgetPlayer()
  }
  await play(scores)
  assert.deepEqual([scores.player, scores.latest?.status], [null, 'needs-name'])
  await scores.setName('Zed')
  await settle()
  assert.equal(scores.latest?.status, 'saved')
})

test('newPlayer leaves runs that are already saved with the first player', async () => {
  const { backend, scores } = await setup()
  await scores.setName('Ann')
  await play(scores)
  scores.newPlayer()
  await scores.setName('Mia')
  await settle()
  assert.equal(backend.asked('save').length, 1)
})

test('switching back to a known player saves the waiting run as them', async () => {
  const { backend, local, scores } = await setup()
  await scores.setName('Ann')
  const ann = playersIn(local).list[0].key
  scores.newPlayer()
  await play(scores)
  assert.equal(scores.latest?.status, 'needs-name')
  scores.switchPlayer(0)
  await settle()
  assert.deepEqual([scores.player?.name, scores.latest?.status, scores.players.length], ['Ann', 'saved', 1])
  assert.equal(backend.asked('save')[0].player.key, ann)
})

test('a name another player on this browser already has is marked as separate', async () => {
  const { backend, scores } = await setup()
  await scores.setName('Tuna Queen')
  scores.newPlayer()
  await scores.setName(' tuna  queen')
  scores.newPlayer()
  await scores.setName('Mia')
  await scores.setName('mia') // their own name
  assert.deepEqual(backend.asked('rename').map(({ separate }) => separate), [false, true, false, false])
})

test('a sixth player replaces the one who played longest ago', async () => {
  const { scores } = await setup()
  for (const name of ['One', 'Two', 'Three', 'Four', 'Five']) {
    if (scores.player) scores.newPlayer()
    await scores.setName(name)
  }
  scores.switchPlayer(0)
  scores.newPlayer()
  await scores.setName('Six')
  assert.deepEqual(scores.players.map(({ name }) => name), ['One', 'Three', 'Four', 'Five', 'Six'])
  assert.equal(scores.player?.name, 'Six')
})

test('forgetPlayer removes the key and that player’s waiting runs, and keeps personal bests', async () => {
  const context = await setup()
  await strand(context)
  const { backend, local, scores } = context
  const { key } = playersIn(local).list[0]
  assert.deepEqual(await scores.forgetPlayer(), { ok: true })
  assert.equal(backend.asked('forget')[0].player.key, key)
  for (const name of savedNames(local)) assert.ok(!local.getItem(name)!.includes(key))
  assert.deepEqual([waitingIn(local), scores.player, scores.best('points')], [[], null, 500])
})

test('forgetPlayer says when it only unlinked this browser, and when it couldn’t', async () => {
  const { backend, scores } = await setup()
  backend.override = (name) => (name === 'rename' ? { id: 'someone', joined: true } : undefined)
  await scores.setName('Ann')
  backend.override = offline
  assert.deepEqual(await scores.forgetPlayer(), { ok: false, reason: 'offline' })
  assert.equal(scores.player?.name, 'Ann')
  backend.override = null
  assert.deepEqual(await scores.forgetPlayer(), { ok: true, unlinked: true })
  const { storage: { save, top } } = fakeBackend()
  const plain = await openPage({ local: fakeStorage(), storage: { save, top } })
  await plain.setName('Ann')
  assert.deepEqual(await plain.forgetPlayer(), { ok: false, reason: 'unsupported' })
})

// What is saved on the device

test('games on one host keep their players, scores and keys apart, unless savedAs joins them', async () => {
  const { local, scores, page } = await setup()
  await scores.setName('Ann')
  await play(scores)
  const other = await page({ game: 'someone-elses' })
  assert.deepEqual([other.player, other.players, other.best('points')], [null, [], null])

  const mine = await page({ game: 'one', savedAs: 'my-games' })
  await mine.setName('Bob')
  await play(mine)
  const second = await page({ game: 'two', savedAs: 'my-games' })
  assert.deepEqual([second.player?.name, second.best('points')], ['Bob', null])
  assert.ok(savedNames(local).every((name) => name.startsWith('scorecade:v1:demo/storage:') || name.startsWith('my-games:')), savedNames(local).join())
})

test('a name that was given for this device only is not sent to a server that the game gets later', async () => {
  const local = fakeStorage()
  const before = await openPage({ local })
  await before.setName('Ann')
  assert.equal((await play(before)).status, 'saved')

  const backend = fakeBackend()
  const after = await openPage({ local, storage: backend.storage })
  assert.deepEqual([after.player, after.players], [null, []])
  assert.equal((await play(after)).status, 'needs-name')
  assert.doesNotMatch(JSON.stringify(backend.calls), /Ann/)

  // A storage of your own that also keeps names on this device knows them.
  assert.equal((await openPage({ local, storage: { ...backend.storage, onDevice: true } })).player?.name, 'Ann')
})

test('a name that is no text doesn’t stop a board from being shown', async () => {
  const { backend, scores } = await setup()
  const names = [Object.create(null), { toString: 1 }, ['Ann'], null, undefined, 7, 'Bob']
  backend.rows = names.map((name, index) => ({ id: String(index), name: name as string, value: 100 - index }))
  backend.override = (call) => (call === 'top' ? backend.rows : undefined)
  assert.deepEqual((await scores.top('points')).rows.map(({ name }) => name), ['?', '?', '?', '?', '?', '7', 'Bob'])
})

test('two of your games that share a player on this device still have their own boards', async () => {
  const local = fakeStorage()
  const one = await openPage({ local, game: 'one', savedAs: 'mine' })
  await one.setName('Ann')
  await play(one)
  const two = await openPage({ local, game: 'two', savedAs: 'mine' })
  assert.deepEqual((await two.top('points')).rows, [])
  assert.equal((await play(two, { points: 9 })).status, 'saved')
  assert.deepEqual((await one.top('points')).rows.map(({ value }) => value), [500])
})

test('players are saved the way shwimp-scores saves them, and its players are understood', async () => {
  const key = 'a'.repeat(32)
  const old = { active: 0, list: [{ key, id: '0123456789abc4f2', handle: 'Ann', tag: '4F2', joined: false, used: 3 }] }
  const local = fakeStorage({
    'shwimp-scores:v1:players': JSON.stringify(old),
    'shwimp-scores:v1:best:demo/points@1': '750'
  })
  const { scores } = await setup({ local, savedAs: 'shwimp-scores:v1' })
  assert.deepEqual([scores.player, scores.best('points')], [{ id: '0123456789abc4f2', name: 'Ann', tag: '4F2' }, 750])
  scores.newPlayer()
  await scores.setName('Mia')
  const { active, list } = playersIn(local, 'shwimp-scores:v1')
  assert.equal(active, 1)
  assert.deepEqual(list[0], old.list[0])
  assert.deepEqual(Object.keys(list[1]).sort(), ['handle', 'id', 'joined', 'key', 'tag', 'used'])
  assert.deepEqual([list[1].handle, list[1].used], ['Mia', 4])
})

test('a full or blocked browser still works until the page closes', async () => {
  for (const local of [fullStorage(), () => { throw new Error('storage is blocked') }]) {
    const scores = await openPage({ local })
    assert.equal((await play(scores)).status, 'needs-name')
    await scores.setName('Ann')
    await settle()
    assert.equal(scores.latest?.status, 'saved')
    assert.equal((await play(scores, { points: 900 })).status, 'saved')
    assert.deepEqual([scores.best('points'), (await scores.top('points')).rows.length], [900, 1])
  }
})

test('damaged saved data is ignored', async () => {
  const local = fakeStorage({
    'scorecade:v1:demo:players': '{"active":3,"list":[null,{"key":"x"}]}',
    'scorecade:v1:demo:pending:abc': 'nope',
    'scorecade:v1:demo:pending:def': '{"game":"demo","scores":5,"key":"x"}',
    'scorecade:v1:demo:best:demo/points@1': '"lots"'
  })
  const scores = await openPage({ local })
  assert.deepEqual([scores.player, scores.best('points')], [null, null])
  await scores.setName('Ann')
  assert.equal((await play(scores)).status, 'saved')
  for (const wrong of [{ id: 5, handle: 'Ann' }, { id: 'a', handle: 5 }, { id: {}, handle: {} }]) {
    const local = fakeStorage({ 'scorecade:v1:demo:players': JSON.stringify({ active: 0, list: [{ key: 'a'.repeat(32), ...wrong }] }) })
    const scores = await openPage({ local })
    assert.deepEqual(scores.player, null, JSON.stringify(wrong))
    assert.deepEqual(scores.players, [{ name: null, active: true }])
    assert.deepEqual(await scores.setName('Bob'), { ok: true })
    assert.deepEqual(scores.players, [{ name: 'Bob', active: true }])
  }
})

// Boards

test('top gives rows with ranks and tags, and the player’s own place', async () => {
  const { backend, scores } = await setup()
  backend.rows = [{ id: 'abc123', name: 'Zed', value: 900 }]
  assert.deepEqual(await scores.top('points', { period: 'week', limit: 5 }), {
    rows: [{ rank: 1, id: 'abc123', name: 'Zed', value: 900, tag: '123' }], me: null, offline: false
  })
  const [{ game, board, period, limit }] = backend.asked('top')
  assert.deepEqual([game, board.id, board.better, period, limit], ['demo', 'points', 'high', 'week', 5])
  await scores.setName('Ann')
  assert.deepEqual((await scores.top('points')).me, { rank: 4, value: 70 })
})

test('rows a storage got wrong are left out rather than drawn, and pointed out once', async () => {
  const { backend, scores } = await setup()
  const before = warned.length
  backend.rows = [null, { id: 'a', name: 'Ok', value: 5 }, { id: 'b', name: 'No value' }, { name: 'No id', value: 4 }, 7] as any
  assert.deepEqual((await scores.top('points')).rows.map(({ name }) => name), ['Ok'])
  await scores.top('points')
  assert.equal(warned.length, before + 1)
  assert.match(warned.at(-1)!, /storage\.top.*id.*whole number.*value/)
  backend.override = () => 'rows' // not a list at all
  assert.equal((await scores.top('points')).offline, true)
  assert.match(warned.at(-1)!, /storage\.top/)
})

test('a storage may number its players', async () => {
  const { backend, scores } = await setup()
  backend.rows = [{ id: 7, name: 'Ann', value: 5 }] as any
  backend.override = (name) => (name === 'rename' ? { id: 7 } : undefined)
  await scores.setName('Ann')
  assert.deepEqual(await scores.top('points'), { rows: [{ rank: 1, id: '7', name: 'Ann', value: 5, tag: '7' }], me: { rank: 1, value: 5 }, offline: false })
})

test('an answer from rank that makes no sense counts as none, and is pointed out once', async () => {
  const { backend, scores } = await setup()
  await scores.setName('Ann')
  backend.rows = [{ id: 'b', name: 'Bob', value: 900 }]
  const before = warned.length
  for (const wrong of [{}, { rank: 12 }, { rank: null, value: 5 }, { rank: '12', value: 5 }, 12]) {
    backend.override = (name) => (name === 'rank' ? wrong : undefined)
    const { rows, me, offline } = await scores.top('points')
    assert.deepEqual([rows.length, me, offline], [1, null, false], JSON.stringify(wrong))
  }
  assert.equal(warned.length, before + 1)
  assert.match(warned.at(-1)!, /storage\.rank/)
  backend.override = (name) => (name === 'rank' ? null : undefined)
  assert.equal((await scores.top('points')).me, null)
})

test('an empty id or name from rename means that ours are used', async () => {
  const { backend, scores } = await setup()
  backend.override = (name) => (name === 'rename' ? { id: null, name: null } : undefined)
  await scores.setName('Ann')
  assert.equal(scores.player?.name, 'Ann')
  assert.match(scores.player!.id, /^[0-9a-f]{16}$/)
})

test('a score that isn’t there yet is a dash on every kind of board', async () => {
  const { scores } = await setup()
  for (const board of ['points', 'time', 'count', 'typo']) assert.equal(scores.format(board, scores.best(board)), '–', board)
  assert.equal(scores.format('points', undefined as never), '–')
  assert.equal(scores.format('points', 0), '0')
})

test('boards and format describe a board', async () => {
  const { scores } = await setup()
  assert.deepEqual(scores.boards.count, { id: 'count', name: 'Rounds', format: 'count', better: 'high', min: 1, season: 1, unit: 'cleared' })
  assert.equal(scores.format('time', 93_400), '1:33.40')
  assert.equal(scores.game, 'demo')
})
