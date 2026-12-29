import { after, before, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { cells, film, has, heard, type Lab, listen, openPage, refused, spread, startLab } from '../helpers/browser.ts'

let lab: Lab
before(async () => { lab = await startLab() })
after(() => lab?.close())

const MAIN = '<main><button id="game">The game</button><score-entry></score-entry><score-board board="points"></score-board></main>'
const DOWN = /Scorecade: storage\.\w+ failed/
const setup = (t: TestContext, options: Partial<Parameters<typeof openPage>[2]> = {}) => openPage(t, lab, { body: MAIN, ...options })

test('keys typed in the name box never reach the game', async (t) => {
  const { page, play, input, status } = await setup(t)
  await play({ points: 500 })
  await input.click()
  await listen(page)
  for (const key of ['r', 'w', 'Space', 'ArrowLeft', 'ArrowUp', 'p', 'Enter']) await page.keyboard.press(key)
  await has(status, "You're #1 today")
  assert.deepEqual(await heard(page), [])
})

test('typing a name is not taken for one of the page’s own settings', async (t) => {
  const { page, play, input } = await setup(t)
  await play({ points: 500 })
  await page.evaluate(() => {
    ;(window as any).changed = 0 // the way a page listens to every slider inside it
    document.body.addEventListener('input', () => (window as any).changed++)
  })
  await input.pressSequentially('Ann')
  assert.equal(await page.evaluate(() => (window as any).changed), 0)
})

test('holding Enter to save does not leak repeats once the form closes', async (t) => {
  const { page, play, input, status } = await setup(t)
  await play({ points: 500 })
  await input.fill('Ann')
  await listen(page)
  await page.keyboard.down('Enter')
  await page.waitForTimeout(100)
  await page.keyboard.down('Enter') // the browser repeats a held key
  await page.keyboard.up('Enter')
  await input.waitFor({ state: 'hidden' })
  await has(status, "You're #1 today")
  assert.deepEqual(await heard(page), [])
})

test('while a name is being saved, the form stays as it is until it closes', async (t) => {
  const { page, play, name, input, button, entry } = await setup(t)
  await play({ points: 500 })
  await name('Ann')
  await button('Someone else playing?').click()
  await button('Cancel').click()
  await page.evaluate(() => (window as any).scores.newPlayer())
  await play({ points: 600 })
  await input.fill('Bo')
  await page.evaluate(() => {
    const box = document.querySelector('score-entry')!.shadowRoot!.querySelector<HTMLElement>('.box')!
    const seen: string[] = ((window as any).seen = [])
    const look = () => {
      const says = box.innerText.replace(/\s+/g, ' ').trim()
      if (seen.at(-1) !== says) seen.push(says)
      requestAnimationFrame(look)
    }
    look()
  })
  await page.keyboard.down('Enter')
  await page.waitForTimeout(150) // about as long as anybody presses a key
  await page.keyboard.up('Enter')
  await has(entry, 'Playing as Bo')
  await page.waitForTimeout(100)
  const seen = await page.evaluate(() => (window as any).seen as string[])
  assert.equal(seen.length, 2, seen.join('\n'))
  assert.match(seen[0]!, /Or play as Ann Skip$/)
  assert.match(seen[1]!, /^You're #1 today.* Playing as Bo Change name Someone else playing\?$/)
})

test('the next player finds an empty box, also when the game says who is next', async (t) => {
  const { page, play, input, entry, button } = await setup(t)
  await play({ points: 500 })
  await input.fill('Ann')
  await page.keyboard.press('Enter')
  await has(entry, 'Playing as Ann')
  await page.keyboard.press('r') // starts the next round
  await page.evaluate(() => (window as any).scores.newPlayer())
  await play({ points: 600 })
  assert.equal(await input.inputValue(), '')
  await input.fill('Bo')
  await button('Ann').click() // after all
  await has(entry, 'Playing as Ann')
  await button('Change name').click()
  assert.equal(await input.inputValue(), 'Ann')
  await button('Cancel').click()
  await page.evaluate(() => (window as any).scores.newPlayer())
  await play({ points: 700 })
  assert.equal(await input.inputValue(), '')
})

test('after saving, the keys are the game’s again', async (t) => {
  const { page, play, input, entry } = await setup(t)
  await play({ points: 500 })
  await input.fill('Ann')
  await page.keyboard.press('Enter')
  await has(entry, 'Playing as Ann')
  await listen(page)
  await page.keyboard.press('r')
  assert.deepEqual(await heard(page), ['keydown r', 'keydown r', 'keypress r', 'keypress r', 'keyup r', 'keyup r'])
})

test('what was wrong with a name is forgotten by the next round', async (t) => {
  const { page, play, input, entry } = await setup(t)
  await play({ points: 500 })
  await input.fill('!')
  await input.press('Enter')
  await has(entry, 'Use 2 to 16 letters')
  await play({ points: 600 })
  await page.waitForTimeout(100)
  assert.equal(await entry.locator('#problem').innerText(), '')
  assert.ok(await entry.locator('#rule').isVisible())
})

test('a held Backspace goes on, whatever other keys do', async (t) => {
  const { page, play, name, input, button } = await setup(t)
  await play({ points: 500 })
  await name('Ann')
  await button('Change name').click()
  await input.fill('Bartholo')
  await page.keyboard.down('m')
  await page.keyboard.down('Backspace')
  await page.keyboard.up('m')
  for (let press = 0; press < 3; press++) await page.keyboard.down('Backspace')
  await page.keyboard.up('Backspace')
  assert.equal(await input.inputValue(), 'Barth')
  await page.keyboard.down('Shift')
  await page.keyboard.down('W')
  await page.keyboard.up('Shift')
  await page.keyboard.down('w') // the same key, still down
  await page.keyboard.up('w')
  assert.equal(await input.inputValue(), 'BarthWw')
})

test('a held Tab goes through the name box', async (t) => {
  if (process.env.BROWSER === 'webkit') return t.skip('Tab only goes to boxes in Safari')
  const { page, play } = await setup(t)
  await play({ points: 500 })
  await page.locator('#game').focus()
  for (let press = 0; press < 3; press++) await page.keyboard.down('Tab')
  await page.keyboard.up('Tab')
  const at = await page.evaluate(() => document.activeElement!.shadowRoot?.activeElement?.textContent)
  assert.equal(at, 'Skip') // after the box and "Save"
})

test('whoever is chosen while a name is being saved plays next, also if the list has changed', async (t) => {
  const { page, play, name, input, button, entry, serverIs } = await setup(t)
  for (const who of ['Ann', 'Bart', 'Cass', 'Dora', 'Emil']) {
    await play({ points: 500 })
    await name(who)
    await page.evaluate(() => (window as any).scores.newPlayer())
  }
  await play({ points: 600 })
  await input.fill('Fay')
  await serverIs({ delay: 300 })
  await button('Save').click()
  await button('Cass').click()
  await has(entry, 'Playing as Cass')
  await page.waitForTimeout(700)
  assert.equal(await page.evaluate(() => (window as any).scores.player.name), 'Cass')
})

test('by itself, the form also closes smoothly when it has nothing to say any more', async (t) => {
  const { page, play, entry } = await setup(t)
  await play({ points: 500 })
  await entry.getByRole('textbox').waitFor()
  await page.waitForTimeout(400)
  await page.evaluate(() => {
    const heights: number[] = ((window as any).heights = [])
    const look = () => { heights.push(Math.round(document.querySelector('score-entry')!.getBoundingClientRect().height)); requestAnimationFrame(look) }
    look()
    ;(window as any).scores.skip()
    ;(window as any).scores.start().finish({})
  })
  await page.waitForTimeout(500)
  const heights = [...new Set(await page.evaluate(() => (window as any).heights as number[]))]
  assert.ok(heights.at(-1) === 0 && heights.length > 4, String(heights))
})

test('links pressed while a name is being saved do their work right after', async (t) => {
  const { page, play, name, input, entry, button, serverIs } = await setup(t)
  await play({ points: 500 })
  await name('Ann')
  await button('Change name').click()
  await input.fill('Anna')
  await serverIs({ delay: 300 })
  await button('Save').click()
  await button('Remove my scores').click()
  await button('Keep them').waitFor()
  assert.equal(await page.evaluate(() => (window as any).scores.player.name), 'Anna')
  await button('Keep them').click()
  await button('Change name').click()
  await input.fill('Annie')
  await button('Save').click()
  await button('Someone else playing?').click()
  await has(entry, 'Your name on the board')
  await page.waitForFunction(() => (window as any).scores.player === null)
  await input.fill('Bo')
  await page.waitForTimeout(700)
  assert.equal(await input.inputValue(), 'Bo')
})

test('whatever a service answers, the form has room for it', async (t) => {
  const { page, play, name, input, entry, button, serverIs } = await setup(t, { expected: DOWN, body: '<div style="width: 300px"><score-panel layout="stack"></score-panel></div>' })
  await play({ points: 500 })
  await name('Ann')
  await page.waitForTimeout(400)
  const top = () => page.evaluate(() => document.querySelector('score-panel')!.shadowRoot!.querySelector('score-board')!.getBoundingClientRect().top)
  const before = await top()
  await button('Change name').click()
  await input.fill('Anna')
  await serverIs({ down: true })
  await button('Save').click()
  await has(entry, 'Scores are napping')
  await page.waitForTimeout(400)
  assert.ok(Math.abs(await top() - before) < .1, `${before} and ${await top()}`)
})

test('the board stays still when a name is refused below the names of others', async (t) => {
  const { page, play, name, input, entry } = await setup(t, { body: '<div style="width: 420px"><score-panel layout="stack"></score-panel></div>' })
  for (const [index, who] of ['Bartholomew', 'Cassiopeia', 'Dominique'].entries()) {
    await play({ points: 500 + index })
    await name(who)
    await page.evaluate(() => (window as any).scores.newPlayer())
  }
  await play({ points: 600 })
  await page.waitForTimeout(400)
  const top = () => page.evaluate(() => document.querySelector('score-panel')!.shadowRoot!.querySelector('score-board')!.getBoundingClientRect().top)
  const before = await top()
  await input.fill('!')
  await input.press('Enter')
  await has(entry, 'Use 2 to 16 letters')
  await page.waitForTimeout(400)
  assert.ok(Math.abs(await top() - before) < .1, `${before} and ${await top()}`)
})

test('a game that keeps the release of Enter to itself gets the name a little later', async (t) => {
  const { page, play, input, entry } = await setup(t)
  await page.evaluate(() => addEventListener('keyup', (event) => event.stopPropagation(), { capture: true }))
  await play({ points: 500 })
  await input.fill('Ann')
  await page.keyboard.press('Enter')
  await page.keyboard.type('a')
  await page.waitForFunction(() => (window as any).scores.player?.name, undefined, { timeout: 7000 })
  await has(entry, 'Playing as Anna') // what is in the box then
})

test('holding Enter on any link in the form does not leak repeats or act twice', async (t) => {
  const { page, play, name, input, button, entry, asked } = await setup(t)
  await play({ points: 500 })
  await listen(page)
  const hold = async (label: string) => {
    await button(label).focus()
    await page.keyboard.down('Enter')
    await page.waitForTimeout(150) // long enough for the focus to move if the button is hidden too soon
    await page.keyboard.down('Enter')
    await page.waitForTimeout(150)
    await page.keyboard.up('Enter')
  }
  await hold('Skip')
  await input.waitFor({ state: 'hidden' })
  assert.deepEqual(await heard(page), [], 'Skip')

  await play({ points: 600 })
  await name('Ann')
  await heard(page)
  await hold('Someone else playing?')
  await input.waitFor()
  assert.equal(await entry.locator('#problem').innerText(), '') // the empty form was not sent
  await hold('Cancel')
  await has(entry, 'Playing as Ann')
  await hold('Change name')
  await hold('Remove my scores')
  await hold('Keep them')
  await has(entry, 'Playing as Ann')
  await hold('Change name')
  await hold('Remove my scores')
  await hold('Remove')
  await has(entry, 'Your scores are removed.')
  assert.deepEqual(await heard(page), [])
  assert.equal(await asked('forget'), 1)
})

// macOS sends no release for Caps Lock going on, nor for a key let go while Command is down.
const stuck: [string, (page: Page) => Promise<void>][] = [
  ['Caps Lock', (page) => page.keyboard.down('CapsLock')],
  ['a paste', async (page) => {
    await page.keyboard.down('Meta')
    await page.evaluate(() => {
      const input = document.querySelector('score-entry')!.shadowRoot!.querySelector('input')!
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', metaKey: true, bubbles: true, composed: true }))
    })
    await page.keyboard.up('Meta')
  }]
]
for (const [what, press] of stuck)
  test(`the form closes after Enter even though ${what} was never let go`, async (t) => {
    const { page, play, input, status } = await setup(t)
    await play({ points: 500 })
    await input.fill('Ann')
    await press(page)
    await page.keyboard.press('Enter')
    await has(status, "You're #1 today")
    await input.waitFor({ state: 'hidden', timeout: 2_000 })
  })

test('a key that was still down when the player left the name box is the game’s again', async (t) => {
  const { page, play, input } = await setup(t)
  await play({ points: 500 })
  await input.focus()
  await page.keyboard.down('a')
  await input.blur()
  await page.keyboard.up('a')
  await listen(page)
  await page.keyboard.down('a')
  await input.focus()
  await page.keyboard.up('a')
  assert.ok((await heard(page)).includes('keyup a'))
})

test('a key pressed in the game and let go in the name box is let go in the game too', async (t) => {
  const { page, play, input } = await setup(t)
  await play({ points: 500 })
  await listen(page)
  await page.keyboard.down('a')
  await input.focus()
  await page.keyboard.up('a')
  assert.ok((await heard(page)).includes('keyup a'))
  await page.keyboard.press('a')
  await page.keyboard.press('Space')
  assert.deepEqual(await heard(page), [])
})

test('someone new doesn’t see the rank of whoever played before them', async (t) => {
  const { play, name, entry, input, button, status } = await setup(t)
  await play({ points: 500 })
  await name('Ann')
  await has(status, "You're #1 today")
  await button('Someone else playing?').click()
  assert.equal(await status.textContent(), 'That score stays with Ann.')
  await input.fill('Bo')
  await button('Save').click()
  await has(entry, 'Playing as Bo')
  assert.equal(await status.textContent(), '')
})

test('tapping the form does not count as tapping the game', async (t) => {
  const { page, play, input, button } = await setup(t)
  await play({ points: 500 })
  await listen(page)
  await input.click()
  await button('Skip').click()
  assert.deepEqual(await heard(page), [])
})

test('Escape cancels a change of name, but only leaves the box when it is a first name', async (t) => {
  const { page, play, input, name, entry, asked } = await setup(t)
  const inBox = () => page.evaluate(() => document.querySelector('score-entry')!.shadowRoot!.activeElement?.tagName ?? null)
  await play({ points: 500 })
  await input.fill('An')
  await listen(page)
  await page.keyboard.press('Escape')
  assert.equal(await inBox(), null)
  assert.equal(await input.inputValue(), 'An') // still there, so the score isn't thrown away
  assert.ok(await input.isVisible())
  assert.deepEqual(await heard(page), [])

  await name('Ann')
  await entry.getByRole('button', { name: 'Change name' }).click()
  await input.fill('Annie')
  await page.keyboard.down('Escape')
  await page.keyboard.down('Escape') // held
  await page.keyboard.up('Escape')
  await has(entry, 'Playing as Ann')
  assert.ok(await input.isHidden())
  await heard(page)

  await entry.getByRole('button', { name: 'Someone else playing?' }).click()
  await page.keyboard.press('Escape')
  await has(entry, 'Playing as Ann')
  await entry.getByRole('button', { name: 'Someone else playing?' }).click()
  await play({ points: 700 }) // the newcomer's own run now waits for their first name
  await input.focus()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(50)
  assert.ok(await input.isVisible())
  assert.equal(await asked('rename'), 1)
})

test('Escape in the name box doesn’t close the dialog around it; elsewhere it does', async (t) => {
  const { page, play, input } = await setup(t, { body: `<dialog>${MAIN}</dialog>` })
  await page.evaluate(() => document.querySelector('dialog')!.showModal())
  const open = () => page.evaluate(() => document.querySelector('dialog')!.open)
  await play({ points: 500 })
  await input.click()
  await page.keyboard.press('Escape')
  assert.equal(await open(), true)
  await page.locator('#game').focus()
  await page.keyboard.press('Escape')
  assert.equal(await open(), false)
})

test('finish a run, choose a name, see the rank, and the board marks your row', async (t) => {
  const { play, name, status, rows, rival } = await setup(t)
  await rival('Zed', 300)
  await play({ points: 500 })
  await name('Ann')
  await has(status, "You're #1 today. New best!")
  await has(rows, 'Ann')
  assert.deepEqual(await cells(rows), [['1', 'Ann you', '500'], ['2', 'Zed', '300']])
  assert.equal(await rows.nth(0).getAttribute('part'), 'row me')
  assert.equal(await rows.nth(1).getAttribute('part'), 'row even')
})

test('with two boards, it says which of them has a new best', async (t) => {
  const { play, name, status } = await setup(t)
  await play({ points: 500, count: 9 })
  await name('Ann')
  await play({ points: 600, count: 3 })
  await has(status, 'Points: #1 today. New best! Rounds: #1 today.')
  assert.match((await status.textContent())!, /Rounds: #1 today\.$/)
})

test('a run on two boards names each of them; without ranks it still says it worked', async (t) => {
  const { page, play, name, status } = await setup(t)
  await play({ points: 500, time: 3_000 })
  await name('Ann')
  await has(status, 'Points: #1 today. New best! Fastest lap: #1 today. New best!')
  await page.evaluate(() => {
    const { storage } = (window as any).lab
    storage.save = async () => ({ boards: { points: {} } })
  })
  await play({ points: 100 })
  await has(status, "You're on the board.")
})

test('a name the storage refuses, or the board can’t show, keeps the text and says why', async (t) => {
  const { play, input, button, entry, asked } = await setup(t)
  await play({ points: 500 })
  for (const name of ['José', 'x', '12345']) {
    await input.fill(name)
    await button('Save').click()
    await has(entry.getByRole('status'), 'Use 2 to 16 letters from A to Z.')
    assert.equal(await input.inputValue(), name)
  }
  assert.equal(await asked('rename'), 0)
  await input.fill('rude cat')
  await button('Save').click()
  await has(entry.getByRole('status'), 'Try a different name.')
  assert.equal(await input.inputValue(), 'rude cat')
  assert.ok(await input.isVisible())
})

test('double-clicking Save asks once', async (t) => {
  const { play, input, button, status, asked } = await setup(t)
  await play({ points: 500 })
  await input.fill('Ann')
  await button('Save').dblclick()
  await has(status, "You're #1 today")
  assert.deepEqual([await asked('rename'), await asked('save')], [1, 1])
})

test('Skip keeps the score on this device and hides the form', async (t) => {
  const { page, play, input, button, status, asked } = await setup(t)
  await play({ points: 500 })
  await button('Skip').click()
  await input.waitFor({ state: 'hidden' })
  await has(status, "This score isn't on the board.")
  assert.equal(await page.evaluate(() => (window as any).scores.best('points')), 500)
  assert.equal(await asked('save'), 0)
})

test('Someone else playing? claims a waiting run and leaves the first player’s rows alone', async (t) => {
  const { play, name, button, rows, status, input, serverIs } = await setup(t, { expected: DOWN })
  await play({ points: 500 })
  await name('Ann')
  await has(rows, 'Ann')
  await serverIs({ fail: 'save' })
  assert.equal((await play({ points: 900 })).status, 'waiting')
  await has(status, 'Saved on this device. It will be sent later.')
  await serverIs({ fail: '' })
  await button('Someone else playing?').click()
  await input.waitFor()
  assert.equal(await input.inputValue(), '')
  await name('Mia')
  await has(status, "You're #1 today")
  await has(rows, 'Mia')
  assert.deepEqual(await cells(rows), [['1', 'Mia you', '900'], ['2', 'Ann', '500']])
})

test('changing your mind about Someone else playing? goes back to the first player', async (t) => {
  const { page, play, name, button, entry, input, asked } = await setup(t)
  const people = () => page.evaluate(() => (window as any).scores.players)
  await play({ points: 500 })
  await name('Ann')
  for (const way of ['Ann', 'Cancel']) {
    await button('Someone else playing?').click()
    assert.ok(await button('Skip').isHidden())
    await button(way).click()
    await has(entry, 'Playing as Ann')
    assert.ok(await input.isHidden())
    assert.deepEqual(await people(), [{ name: 'Ann', active: true }], way)
  }
  assert.equal(await asked('rename'), 1)
})

test('once someone else has played, Skip keeps only their run off the board', async (t) => {
  const { page, play, name, button, input, status, asked } = await setup(t)
  await play({ points: 500 })
  await name('Ann')
  await button('Someone else playing?').click()
  await play({ points: 700 }) // played on without choosing a name
  await button('Skip').click()
  await input.waitFor({ state: 'hidden' })
  await has(status, "isn't on the board")
  assert.equal(await asked('save'), 1)
  assert.equal(await page.evaluate(() => (window as any).scores.player), null)
})

test('someone else can take over while the last score is still being sent', async (t) => {
  const { play, name, button, input, status, serverIs } = await setup(t)
  await play({ points: 500 })
  await name('Ann')
  await has(status, "You're #1 today")
  await serverIs({ delay: 500 })
  const slow = play({ points: 600 })
  await has(status, 'Sending your score…')
  await button('Someone else playing?').click()
  await play({ points: 700 })
  await slow
  await button('Skip').click()
  await input.waitFor({ state: 'hidden' })
  await has(status, "isn't on the board")
})

test('Change name renames existing rows', async (t) => {
  const { play, name, button, input, rows } = await setup(t)
  await play({ points: 500 })
  await name('Ann')
  await has(rows, 'Ann')
  await button('Change name').click()
  assert.equal(await input.inputValue(), 'Ann')
  await name('Annie')
  await has(rows, 'Annie')
  assert.deepEqual(await cells(rows), [['1', 'Annie you', '500']])
})

test('Remove my scores asks first, then clears them', async (t) => {
  const { play, name, button, entry, board, rows, asked } = await setup(t)
  await play({ points: 500 })
  await name('Ann')
  await has(rows, 'Ann')
  await button('Change name').click()
  await button('Remove my scores').click()
  await button('Keep them').click()
  assert.equal(await asked('forget'), 0)
  await button('Change name').click()
  await button('Remove my scores').click()
  await has(entry, 'Remove your name and all your scores?')
  await button('Remove').click()
  await has(entry.getByRole('status'), 'Your scores are removed.')
  await has(board, 'No scores yet. Be the first!')
  assert.equal(await rows.count(), 0)
})

test('a storage that can’t remove scores doesn’t offer to, and names that stay here say so', async (t) => {
  const minimal = await setup(t, { storage: '{ save: lab.storage.save, top: lab.storage.top, onDevice: true }' })
  await minimal.play({ points: 500 })
  await has(minimal.entry, 'Names stay on this device.')
  await minimal.name('Ann')
  await minimal.button('Change name').click()
  assert.ok(await minimal.button('Someone else playing?').isVisible())
  assert.ok(await minimal.button('Remove my scores').isHidden())

  const full = await setup(t)
  await full.play({ points: 500 })
  await has(full.entry, "Everyone can see this. Don't use your full name.")
})

test('any wording can be changed', async (t) => {
  const { play, entry, name, status } = await setup(t, {
    options: `boards: { points: { name: 'Punkte' } }, text: { askName: 'Auf die Liste?', nameLabel: 'Dein Name', rankToday: 'Heute Platz {rank}.', newBest: 'Rekord!', save: 'Save' }`
  })
  await play({ points: 500 })
  await has(entry, 'Auf die Liste?')
  await entry.getByLabel('Dein Name').waitFor()
  await name('Ann')
  await has(status, 'Heute Platz 1. Rekord!')
})

test('nothing takes focus when it appears', async (t) => {
  const { page, play, input } = await setup(t)
  await page.locator('#game').focus()
  await play({ points: 500 })
  await input.waitFor()
  await page.waitForTimeout(100)
  assert.equal(await page.evaluate(() => document.activeElement!.id), 'game')
})

test('typing carries on undisturbed while scores update in the background', async (t) => {
  const { page, play, input, open } = await setup(t)
  await play({ points: 500 })
  await input.click()
  await page.keyboard.type('An')
  const other = await open()
  await play({ points: 600 }, other)
  await other.locator('score-entry').getByRole('textbox').fill('Zed')
  await play({ points: 700 })
  await page.keyboard.type('n')
  assert.equal(await input.inputValue(), 'Ann')
})

test('keyboard only: tabs, form and links are reachable, with visible focus', { skip: process.env.BROWSER === 'webkit' && 'Safari only tabs to buttons when macOS is told to' }, async (t) => {
  const { page, play, input } = await setup(t)
  await play({ points: 500 })
  await input.waitFor()
  const reached: { name: string; visible: boolean }[] = []
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab')
    const found = await page.evaluate(() => {
      const inner = document.activeElement?.shadowRoot?.activeElement as HTMLElement | null | undefined
      if (!inner) return null
      const { outlineStyle, outlineWidth } = getComputedStyle(inner)
      return { name: (inner.innerText || inner.tagName).trim(), visible: outlineStyle !== 'none' && parseFloat(outlineWidth) >= 2 }
    })
    if (found) reached.push(found)
  }
  const names = reached.map(({ name }) => name)
  for (const name of ['INPUT', 'Save', 'Skip', 'Today', 'Week', 'All time']) assert.ok(names.includes(name), `${name} in ${names}`)
  assert.ok(reached.every(({ visible }) => visible))
})

test('on a touch screen the name box is big enough that tapping it doesn’t zoom the page', async (t) => {
  const css = 'score-entry { --score-size: 11px }'
  const size = async (phone: boolean) => {
    const { play, input } = await setup(t, { css, phone, viewport: { width: 390, height: 800 } })
    await play({ points: 500 })
    return input.evaluate((element) => getComputedStyle(element).fontSize)
  }
  assert.equal(await size(true), '16px')
  assert.equal(await size(false), '11px')
})

test('on a touch screen there is something to tap, however small the letters', async (t) => {
  const { page, play } = await setup(t, { css: 'score-entry, score-board { --score-size: 9px }', phone: true, viewport: { width: 390, height: 800 } })
  await play({ points: 500 })
  const buttons = await page.getByRole('button', { name: /Save|Skip|Today|Week/ }).all()
  assert.equal(buttons.length, 4)
  for (const button of buttons) assert.ok((await button.boundingBox())!.height >= 24, (await button.textContent())!)
})

test('the box can be selected and tapped even where the page turns that off', async (t) => {
  const { play, input } = await setup(t, { css: 'html, body, score-entry { -webkit-user-select: none; user-select: none; touch-action: none }' })
  await play({ points: 500 })
  const style = await input.evaluate((element) => {
    const style = getComputedStyle(element)
    return [style.getPropertyValue('user-select') || style.getPropertyValue('-webkit-user-select'), style.touchAction]
  })
  assert.deepEqual(style, ['text', 'auto'])
})

test('the name box glides to its new size, unless the player asked for less motion', async (t) => {
  const { page, play, name, button, input, status } = await setup(t)
  const sizes = async (act: () => Promise<void>) => {
    const stop = await film(page, 'score-entry')
    await act()
    await page.waitForTimeout(350)
    return new Set((await stop()).map(({ height }) => height)).size
  }
  await play({ points: 500 })
  assert.ok((await sizes(() => name('Ann'))) >= 4)
  await has(status, "You're #1 today")
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await sizes(async () => {
    await button('Change name').click()
    await input.waitFor()
  }), 2)
})

test('a name box that opens along with the results is its full size from the start', async (t) => {
  const { page } = await setup(t, { body: '<main></main>' })
  const stop = await film(page, '#new')
  await page.evaluate(() => {
    ;(window as any).play({ points: 500 })
    const entry = document.createElement('score-entry')
    entry.id = 'new'
    document.querySelector('main')!.prepend(entry)
  })
  await page.locator('#new').getByRole('textbox').waitFor()
  await page.waitForTimeout(300)
  const frames = (await stop()).filter(({ message }) => message.startsWith('Nice run!'))
  assert.ok(frames.length > 5)
  assert.ok(spread(frames) < 1, `the box changed size by ${spread(frames)}px`)
})

test('“Sending your score…” shows only when the answer is slow to come', async (t) => {
  const { page, play, name, status, serverIs } = await setup(t)
  await play({ points: 500 })
  await name('Ann')
  await has(status, "You're #1 today")
  const sending = async (delay: number, value: number) => {
    await serverIs({ delay })
    const stop = await film(page, 'score-entry')
    await play({ points: value })
    await page.waitForTimeout(delay + 300)
    const frames = await stop()
    assert.ok(spread(frames) < 1, `the box changed size by ${spread(frames)}px`)
    return Math.max(0, ...frames.filter(({ message }) => message.startsWith('Sending')).map(({ messageShown }) => messageShown))
  }
  assert.ok((await sending(60, 600)) < 0.05)
  assert.ok((await sending(900, 700)) > 0.95)
})

test('trying another refused name keeps the message in place while it is checked', async (t) => {
  const { page, play, entry, input, button, serverIs } = await setup(t)
  await play({ points: 500 })
  await input.fill('rude')
  await button('Save').click()
  await refused(entry, 'Try a different name.')
  await page.waitForTimeout(300)
  await serverIs({ delay: 200 })
  const stop = await film(page, 'score-entry')
  await input.fill('rude too')
  await button('Save').click()
  await page.waitForTimeout(600)
  const frames = await stop()
  assert.ok(spread(frames) < 1, `the box changed size by ${spread(frames)}px`)
})

test('results are announced through a polite live region', async (t) => {
  const { play, status } = await setup(t)
  assert.equal(await status.getAttribute('aria-live'), 'polite')
  await play({ points: 500 })
  await has(status, 'Nice run! Want it on the board?')
})
