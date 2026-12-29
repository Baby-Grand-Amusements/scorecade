import { after, before, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { BOARDS, cells, film, has, heard, type Lab, listen, openPage, spread, startLab } from '../helpers/browser.ts'

let lab: Lab
before(async () => { lab = await startLab() })
after(() => lab?.close())

const MAIN = '<main><score-entry></score-entry><score-board board="points"></score-board></main>'
const DOWN = /Scorecade: storage\.\w+ failed/
const setup = (t: TestContext, options: Partial<Parameters<typeof openPage>[2]> = {}) => openPage(t, lab, { body: MAIN, ...options })
const pressed = (board: Awaited<ReturnType<typeof setup>>['board']) =>
  board.getByRole('button', { pressed: true }).evaluateAll((all) => all.map((tab) => tab.textContent))

test('your row shows below the top rows when you are outside them', async (t) => {
  const { board, play, name, rows, rival } = await setup(t)
  for (let i = 1; i <= 4; i++) await rival(`Cat ${'abcd'[i - 1]}`, 1_000 - i)
  await board.evaluate((element) => element.setAttribute('rows', '3'))
  await play({ points: 500 })
  await name('Ann')
  await has(rows, 'Ann')
  assert.deepEqual(await cells(rows), [['1', 'Cat a', '999'], ['2', 'Cat b', '998'], ['3', 'Cat c', '997'], ['5', 'Ann you', '500']])
})

test('two visible rows with the same name get tags; a single one doesn’t', async (t) => {
  const { play, name, rows, rival } = await setup(t)
  await rival('Ann', 900)
  await rival('Zed', 800)
  await rival('constructor', 700) // means something in JavaScript
  await rival('constructor', 600)
  await play({ points: 500 })
  await name('ann')
  await has(rows, 'you')
  const names = (await cells(rows)).map(([, name]) => name!)
  assert.match(names[0]!, /^Ann #[0-9A-F]{3}$/)
  assert.equal(names[1], 'Zed')
  assert.match(names[2]!, /^constructor #[0-9A-F]{3}$/)
  assert.match(names[3]!, /^constructor #[0-9A-F]{3}$/)
  assert.match(names[4]!, /^ann #[0-9A-F]{3} you$/)
})

test('names are shown as text, never as HTML', async (t) => {
  const { board, rival, rows } = await setup(t, { options: `boards: { points: { name: '<b>Points</b>' } }` })
  await rival('<img src=x onerror=boom()>', 300)
  await board.evaluate((element) => element.setAttribute('period', 'week'))
  await has(rows, '<img')
  assert.equal(await board.evaluate((element) => element.shadowRoot!.querySelectorAll('img, b').length), 0)
})

test('a storage that is down: the scores are napping, and the personal best still shows', async (t) => {
  const { page, play, board, status, input } = await setup(t, {
    expected: DOWN,
    script: `
      localStorage.setItem('scorecade:v1:demo/storage:best:demo/points@1', '1234')
      lab.down = true
      window.scores = createScores({ game: 'demo', storage: { ...lab.storage, start: lab.storage.save }, boards: { points: { name: 'Points' } } })`
  })
  await has(board, 'Scores are napping. Your best still counts here.')
  await has(board, 'Your best: 1,234')
  await play({ points: 5_000 })
  await has(status, "This score isn't on the board.")
  assert.equal(await input.isVisible(), false)
  assert.equal(await page.evaluate(() => (window as any).scores.best('points')), 5_000)
  await has(board, 'Your best: 5,000')
})

test('a new best shows as soon as the round ends, also while the storage is down', async (t) => {
  const { page, play, board, serverIs, asked } = await setup(t, { expected: DOWN, script: `
    lab.down = true
    window.scores = createScores({ game: 'demo', storage: lab.storage, boards: ${BOARDS} })` })
  await has(board, 'Scores are napping')
  const best = board.getByText('Your best:')
  assert.equal(await best.count(), 0)
  const before = await asked('top')
  const stop = await film(page, 'score-board')
  await play({ time: 93_400 }) // counts for another board
  assert.equal(await best.count(), 0)
  await play({ points: 500 })
  await has(board, 'Your best: 500')
  await play({ points: 400 })
  await has(board, 'Your best: 500')
  await play({ points: 600 })
  await has(board, 'Your best: 600')
  assert.ok(spread(await stop()) < 1, 'the board changed size')
  assert.equal(await asked('top'), before, 'it asked a storage that is down again')

  // While other scores are on their way, the old answer has nothing more to say.
  await serverIs({ down: false, delay: 300 })
  await board.getByRole('button', { name: 'All time' }).click()
  const busy = await page.evaluate(() => {
    void (window as any).play({ points: 700 })
    return document.querySelector('score-board')!.shadowRoot!.querySelector('.rows')!.getAttribute('aria-busy')
  })
  assert.equal(busy, 'true')
  await has(board, 'No scores yet')
})

// Tabs

test('period tabs switch the scores and say which one is on', async (t) => {
  const { board } = await setup(t)
  await board.getByRole('button', { name: 'All time' }).click()
  assert.equal(await board.getAttribute('period'), 'all')
  assert.deepEqual(await pressed(board), ['All time'])
  assert.equal(await board.locator('caption').textContent(), 'Points, All time')
})

test('without a board of its own it has a tab for each, and opens on the one just played', async (t) => {
  const { page, play, name, board, rows, status } = await setup(t, { body: '<score-entry></score-entry><score-board></score-board>' })
  assert.deepEqual(await pressed(board), ['Points', 'Today'])
  await play({ time: 93_400 })
  await name('Ann')
  await has(status, "You're #1 today")
  await page.waitForFunction(() => document.querySelector('score-board')!.shadowRoot!.querySelector('caption')!.textContent === 'Fastest lap, Today')
  await has(rows, '1:33.4')
  assert.deepEqual(await pressed(board), ['Fastest lap', 'Today'])

  await board.getByRole('button', { name: 'Points' }).click()
  await has(board, 'No scores yet')
  await play({ points: 5, time: 90_000 }) // a run on both leaves the player's choice alone
  await has(rows, 'Ann')
  assert.deepEqual(await pressed(board), ['Points', 'Today'])
})

test('a run on several boards opens the first one named in finish, unless the player chose one of them', async (t) => {
  const { page, play, board } = await setup(t, { body: '<score-board></score-board>' })
  const caption = board.locator('caption')
  await play({ count: 9, points: 500 })
  await has(caption, 'Rounds, Today')
  await play({ points: 600, count: 3 })
  await has(caption, 'Points, Today')
  await page.locator('score-board').getByRole('button', { name: 'Rounds' }).click()
  await play({ points: 700, count: 4 })
  await has(caption, 'Rounds, Today')
  await play({ time: 5_000 })
  await has(caption, 'Fastest lap, Today')
})

test('one board needs no tabs, and one that doesn’t exist is pointed out', async (t) => {
  const one = await setup(t, { body: '<score-board></score-board>', options: `boards: { points: { name: 'Points' } }` })
  assert.deepEqual(await pressed(one.board), ['Today'])
  assert.equal(await one.board.locator('[part=title]').textContent(), 'Points')
  const wrong = await setup(t, { body: '<score-board board="pionts"></score-board>', expected: /pionts/ })
  await has(wrong.board, 'No scores yet')
  assert.equal(wrong.said.filter((text) => /"pionts".*points, time, count/.test(text)).length, 1)
})

test('a clicked tab leaves the keys to the game; one reached with the keyboard keeps its place', async (t) => {
  const { board, page } = await setup(t)
  await listen(page)
  const week = board.getByRole('button', { name: 'Week' })
  await week.click()
  await page.keyboard.press('Escape')
  assert.ok((await heard(page)).includes('keydown Escape'))
  await week.focus()
  await page.keyboard.press('Enter')
  assert.equal(await board.evaluate((element) => element.shadowRoot!.activeElement?.textContent), 'Week')
})

// How it changes

// Two players today, four in all.
async function busyBoard(t: TestContext) {
  const context = await setup(t, {
    expected: DOWN,
    script: `
      window.scores = createScores({ game: 'demo', storage: lab.storage, boards: { points: { name: 'Points' }, count: { name: 'Count' }, cash: { name: 'Cash' } } })
      const { points } = window.scores.boards
      for (const [name, value] of [['Cat b', 800], ['Cat c', 700]]) await lab.rival(name, value, points, 10)
      await lab.rival('Cat a', 900, points)
      await lab.rival('Cat d', 600, points)
      localStorage.setItem('ready', '1')`
  })
  await context.page.evaluate(() => dispatchEvent(new StorageEvent('storage', { key: null })))
  await has(context.rows, 'Cat d')
  assert.equal(await context.rows.count(), 2)
  return context
}

test('switching tabs keeps the scores on screen until the next ones are in, and nothing moves', async (t) => {
  const { board, page, rows, serverIs } = await busyBoard(t)
  await serverIs({ delay: 300 })
  const stop = await film(page, 'score-board')
  await board.getByRole('button', { name: 'All time' }).click()
  await has(rows, 'Cat c')
  await page.waitForTimeout(250)
  const frames = await stop()
  assert.deepEqual([...new Set(frames.map(({ rows }) => rows))], ['Cat a,Cat d', 'Cat a,Cat b,Cat c,Cat d'])
  assert.deepEqual([...new Set(frames.map(({ message }) => message))], [''])
  assert.ok(spread(frames) < 1, `the board changed size by ${spread(frames)}px`)
})

test('an empty board, a full one and one that can’t load are all the same size', async (t) => {
  const { board, page, serverIs } = await busyBoard(t)
  const stop = await film(page, 'score-board')
  await board.evaluate((element) => element.setAttribute('board', 'count'))
  await has(board, 'No scores yet')
  await serverIs({ down: true })
  await board.evaluate((element) => element.setAttribute('board', 'cash'))
  await has(board, 'Scores are napping')
  const frames = await stop()
  assert.ok(spread(frames) < 1, `the board changed size by ${spread(frames)}px`)
  // The room kept for missing rows has no lines of its own.
  const lines = await board.locator('.spare td').evaluateAll((all) => all.map((cell) => getComputedStyle(cell).borderTopColor))
  assert.ok(lines.length > 0)
  assert.deepEqual([...new Set(lines)], ['rgba(0, 0, 0, 0)'])
})

test('the board stays the same size when the player gets a name and a row of their own', async (t) => {
  const { page, play, name, rows } = await setup(t)
  await play({ points: 500 })
  const stop = await film(page, 'score-board')
  await name('Ann')
  await has(rows, 'Ann')
  await page.waitForTimeout(300)
  assert.ok(spread(await stop()) < 1)
})

test('going back to a tab shows its scores at once, without asking again', async (t) => {
  const { board, page, rows, serverIs, asked } = await busyBoard(t)
  await board.getByRole('button', { name: 'All time' }).click()
  await has(rows, 'Cat c')
  await serverIs({ delay: 1_000 })
  const before = await asked('top')
  const next = await board.evaluate(async (element) => {
    const root = element.shadowRoot!
    root.querySelector<HTMLElement>('.tab:not([hidden] > *)')!.click()
    await new Promise(requestAnimationFrame)
    return root.querySelector('table')!.tBodies[0]!.rows.length
  })
  assert.equal(next, 2)
  await page.waitForTimeout(200)
  assert.equal(await asked('top'), before)
})

test('old scores dim only when the next ones are slow to come', async (t) => {
  const { board, page, rows, serverIs } = await busyBoard(t)
  let stop = await film(page, 'score-board')
  await board.getByRole('button', { name: 'All time' }).click()
  await has(rows, 'Cat c')
  await page.waitForTimeout(200)
  assert.ok((await stop()).every(({ shown }) => shown > 0.95))

  await serverIs({ delay: 800 })
  stop = await film(page, 'score-board')
  await board.getByRole('button', { name: 'Week' }).click()
  await page.waitForTimeout(600)
  assert.equal(await board.locator('[aria-busy=true]').count(), 1)
  await board.locator('[aria-busy=true]').waitFor({ state: 'detached' })
  await page.waitForTimeout(300)
  const frames = await stop()
  assert.ok(frames.filter(({ at }) => at < 100).every(({ shown }) => shown > 0.95))
  assert.ok(Math.min(...frames.map(({ shown }) => shown)) < 0.6)
  assert.equal(frames.at(-1)!.shown, 1)
})

test('“Loading scores…” shows only when the first scores are slow to come', async (t) => {
  const { page, serverIs } = await setup(t)
  await serverIs({ delay: 900 })
  const stop = await film(page, '#new')
  await page.evaluate(() => {
    const board = document.createElement('score-board')
    board.id = 'new'
    board.setAttribute('board', 'time')
    document.querySelector('main')!.prepend(board)
  })
  await has(page.locator('#new'), 'No scores yet')
  const frames = (await stop()).filter(({ message }) => message.startsWith('Loading'))
  const { at } = frames[0]!
  assert.ok(frames.filter((frame) => frame.at < at + 300).every(({ messageShown }) => messageShown < 0.05))
  assert.ok(frames.at(-1)!.messageShown > 0.95)
  assert.ok(spread(frames) < 1)
})

test('an update with nothing new leaves the rows alone', async (t) => {
  const { page, asked } = await busyBoard(t)
  const before = await asked('top points')
  await page.evaluate(() => {
    ;(window as any).row = document.querySelector('score-board')!.shadowRoot!.querySelector('tbody tr')
    dispatchEvent(new StorageEvent('storage', { key: null }))
  })
  await page.waitForTimeout(250)
  assert.equal(await asked('top points'), before + 1)
  assert.equal(await page.evaluate(() => (window as any).row.isConnected && (window as any).row.closest('tbody') !== null), true)
})

test('a board asks for nothing while it is out of sight', async (t) => {
  const { page, asked } = await setup(t, { body: `${MAIN}<div id="panel" style="display: none"><score-board board="count"></score-board></div>` })
  await page.waitForTimeout(300)
  assert.equal(await asked('top count'), 0)
  await page.evaluate(() => { document.getElementById('panel')!.style.display = '' })
  await has(page.locator('#panel score-board'), 'No scores yet')
  assert.equal(await asked('top count'), 1)
})

test('a game can keep the components unseen with visibility while their scores load', async (t) => {
  const { page, play, entry, board, rows, name } = await setup(t, { css: '.later { visibility: hidden }' })
  await play({ points: 500 })
  await name('Ann')
  await has(rows, 'Ann')
  const seen = () => page.evaluate(() =>
    ['score-entry', 'score-board'].flatMap((name) => [...document.querySelector(name)!.shadowRoot!.querySelectorAll('*')])
      .filter((part) => getComputedStyle(part).visibility === 'visible' && part.getClientRects().length > 0).length)
  assert.ok(await seen() > 0)
  await page.waitForTimeout(400) // until the name form is done closing
  await page.evaluate(() => document.body.classList.add('later'))
  assert.equal(await seen(), 0)
  await play({ points: 700 })
  await page.waitForFunction(() => document.querySelector('score-board')!.shadowRoot!.querySelector('tbody')!.textContent!.includes('700'), null, { polling: 'raf' })
  assert.equal(await seen(), 0)
  // Nothing is still on its way in or out when the game shows them.
  const moving = await page.evaluate(() => ['score-entry', 'score-board'].map((name) => {
    const root = document.querySelector(name)!.shadowRoot!
    return root.getAnimations().length + root.querySelectorAll('.ghost').length
  }))
  assert.deepEqual(moving, [0, 0])
  await page.evaluate(() => document.body.classList.remove('later'))
  assert.ok(await entry.isVisible() && await board.isVisible() && await seen() > 0)
})

// Setting it up

test('tags may be on the page long before createScores, and say so if it never comes', async (t) => {
  const { page, board, said } = await setup(t, { script: '', expected: /Scorecade: <score-/ })
  assert.deepEqual(said, [])
  await page.waitForTimeout(3_300)
  assert.deepEqual(said.map((text) => /<score-\w+>/.exec(text)![0]).sort(), ['<score-board>', '<score-entry>'])
  assert.match(said[0]!, /createScores/)
  await page.evaluate(() => (window as any).createScores({ game: 'demo', boards: { points: { name: 'Points' } } }))
  await has(board, 'No scores yet')
})

test('a tag for a game that never comes says which one it is looking for', async (t) => {
  const { page, said } = await setup(t, { body: '<score-board game="dmeo"></score-board>', expected: /Scorecade: <score-/ })
  await page.waitForTimeout(3_300)
  assert.deepEqual(said, ['Scorecade: <score-board> is empty until createScores is called for dmeo.'])
})

test('long stage names share a narrow board with the players’ names', async (t) => {
  const { page, play, board } = await setup(t, {
    body: '<score-board></score-board>', viewport: { width: 320, height: 700 }, options: `boards: { level: { name: 'Furthest level', format: 'stage', labels: ['Beach', 'The Abyssal Trench of Despair'] } }`,
  })
  await play({ level: 1 })
  await page.evaluate(() => (window as any).scores.setName('Christopher Robi'))
  await has(board, 'Christopher')
  const { row, widths } = await board.locator('tbody tr').evaluate((row) => ({
    row: row.getBoundingClientRect().height, widths: [...(row as HTMLTableRowElement).cells].map((cell) => cell.getBoundingClientRect().width)
  }))
  assert.ok(row < 90, `${row} high`)
  assert.ok(widths[1]! > 80 && widths[2]! > 80, String(widths))
})

test('with two games on a page each tag follows its own, by name or by object', async (t) => {
  const { page } = await setup(t, {
    body: '<score-board game="two" id="named"></score-board><score-board id="given"></score-board>',
    script: `
      window.one = createScores({ game: 'one', boards: { a: { name: 'First' } } })
      window.two = createScores({ game: 'two', boards: { b: { name: 'Second' } } })
      const template = document.createElement('template')
      template.innerHTML = '<score-board id="early"></score-board>'
      const early = template.content.firstElementChild
      early.scores = window.two // before the browser knows the tag, as some frameworks do
      document.body.append(early)`,
    expected: /more than one game/
  })
  const title = (id: string) => page.locator(`#${id} [part=title]`).textContent()
  assert.deepEqual([await title('named'), await title('early'), await title('given')], ['Second', 'Second', 'First'])
  await page.evaluate(() => { (document.getElementById('given') as any).scores = (window as any).two })
  assert.equal(await title('given'), 'Second')
  assert.equal(await page.evaluate(() => (document.getElementById('given') as any).scores === (window as any).two), true)
})

test('the board is a real table with a caption', async (t) => {
  const { board } = await setup(t)
  const table = board.getByRole('table', { name: /Points/ })
  await table.waitFor()
  assert.equal(await table.getByRole('columnheader').count(), 3)
})

test('styles from the page do not leak in; variables and parts restyle it', async (t) => {
  const { page, play, name, rows } = await setup(t)
  await play({ points: 500 })
  await name('Ann')
  await has(rows, 'Ann')
  const look = () =>
    rows.first().evaluate((row) => {
      const { color, fontSize, textTransform, letterSpacing, backgroundColor } = getComputedStyle((row as HTMLTableRowElement).cells[2]!)
      return { color, fontSize, textTransform, letterSpacing, backgroundColor }
    })
  const before = await look()
  assert.equal(before.fontSize, '16px')
  // Some games set a page font of only a couple of pixels, and turn off selecting and touch.
  await page.addStyleTag({ content: `html, body { font-size: 2px; user-select: none; touch-action: none }
    * { color: rgb(255, 0, 0); font-size: 3px; text-transform: uppercase; letter-spacing: 9px; line-height: 1 }
    td, input, button { background: rgb(0, 255, 0) !important }` })
  assert.deepEqual(await look(), before)
  await page.addStyleTag({ content: 'score-board { --score-text: rgb(1, 2, 3); --score-size: 20px } score-board::part(value) { letter-spacing: 2px }' })
  const after = await look()
  assert.deepEqual([after.color, after.fontSize, after.letterSpacing], ['rgb(1, 2, 3)', '20px', '2px'])
})
