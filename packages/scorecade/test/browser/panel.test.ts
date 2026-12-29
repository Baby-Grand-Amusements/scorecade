import { after, before, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { atRest, has, heard, type Lab, listen, openPage, refused, startLab } from '../helpers/browser.ts'

let lab: Lab
before(async () => { lab = await startLab() })
after(() => lab?.close())

const OWN = '<h1>Game over</h1><p id="total">18,450</p><button id="again" autofocus>Play again</button>'
const DIALOG = `<p>The game</p><dialog><score-panel>${OWN}</score-panel></dialog>`
const LOOK = 'html, body, dialog, h1, p { margin: 0 } dialog { margin: auto; padding: 16px; border: 4px solid; box-sizing: border-box } h1 { font-size: 32px }'
const BESIDE = ' score-panel::part(scores) { flex-direction: row }'
const HIDE = 'dialog:has(score-panel[waiting]) { visibility: hidden }'

async function setup(t: TestContext, options: Partial<Parameters<typeof openPage>[2]> = {}) {
  const context = await openPage(t, lab, { body: DIALOG, css: LOOK + HIDE, ...options })
  const { page } = context
  return {
    ...context,
    panel: page.locator('score-panel'),
    open: () => page.evaluate(() => document.querySelector('dialog')!.showModal()),
    close: () => page.evaluate(() => document.querySelector('dialog')!.close()),
    focused: () => page.evaluate(() => {
      let at = document.activeElement
      while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement
      return at?.id || at?.textContent || at?.tagName
    }),
    // Plays a round before the test begins, so that there is a player and a score. Then waits until the page has
    // been painted, because a panel that nobody has seen yet is held back, and a slow computer may take a while.
    async known() {
      await context.play({ points: 500 })
      await page.evaluate(() => (window as any).scores.setName('Ann'))
      await page.waitForFunction(() => (window as any).scores.latest.status === 'saved')
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    }
  }
}

interface Seen {
  at: number
  visible: boolean // anything at all of the panel
  own: boolean
  says: string
  rows: string
  message: string
  width: number
  height: number
  own_top: number
  board_top: number
  form: boolean
  moving: number
}

// Notes what was really painted in every frame, until the returned function is called.
async function record(page: Page): Promise<() => Promise<Seen[]>> {
  await page.evaluate(() => {
    const seen: Seen[] = ((window as any).seen = [])
    const began = performance.now()
    const { port1, port2 } = new MessageChannel()
    const shows = (element: Element | null | undefined): boolean =>
      Boolean(element && element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible')
    // The message can come after the page has gone on, and opened the panel for the next frame. The panel only
    // finds its height while that frame is made, as this does, so what it is before then is never painted.
    let painted = false
    const rendered = () => (document.querySelector('score-panel')?.getClientRects().length ?? 0) > 0
    const making = new ResizeObserver(() => { painted = rendered() })
    const dot = document.createElement('i') // something to observe that never changes size
    dot.style.cssText = 'position: fixed; width: 1px; height: 1px; visibility: hidden'
    document.body.append(dot)
    port1.onmessage = () => {
      if ((window as any).seen !== seen) return dot.remove()
      requestAnimationFrame(frame)
      const panel = document.querySelector('score-panel')
      if (!panel || (rendered() && !painted)) return
      const box = (panel.closest('dialog') ?? panel).getBoundingClientRect()
      const entry = panel.shadowRoot?.querySelector('score-entry')
      const board = panel.shadowRoot?.querySelector('score-board')
      const own = document.querySelector('#again')
      const parts = [...panel.shadowRoot?.querySelectorAll('*') ?? [], ...entry?.shadowRoot?.querySelectorAll('*') ?? [], ...board?.shadowRoot?.querySelectorAll('*') ?? []]
      const message = board?.shadowRoot?.querySelector('.rows > p')
      seen.push({
        at: performance.now() - began,
        visible: shows(own) || parts.some(shows),
        own: shows(own),
        says: shows(entry) ? entry!.shadowRoot!.querySelector('p')!.textContent! : '',
        rows: shows(board) ? [...board!.shadowRoot!.querySelectorAll('tbody tr')].map((row) => row.textContent).join() : '',
        message: shows(message) ? message!.textContent! : '',
        width: box.width,
        height: box.height,
        own_top: own?.getBoundingClientRect().top ?? 0,
        board_top: board?.getBoundingClientRect().top ?? 0,
        form: shows(entry?.shadowRoot?.querySelector('form')),
        moving: [panel, entry, board].reduce((sum, element) => sum + (element?.shadowRoot?.getAnimations().length ?? 0), 0)
      })
    }
    const frame = () => {
      making.disconnect()
      making.observe(dot) // told once, before this frame is painted
      port2.postMessage('') // answered once it has been
    }
    frame()
  })
  return () => page.evaluate(() => {
    const { seen } = window as any
    ;(window as any).seen = null
    return seen
  })
}
const sizes = (frames: Seen[]) => [...new Set(frames.map(({ width, height }) => `${Math.round(width)}×${Math.round(height)}`))]

// Opening complete

test('shown after finish, everything is there in the first frame, for a first round and later ones', async (t) => {
  const { page, close, serverIs, name, entry } = await setup(t)
  await serverIs({ delay: 60 })
  const round = async (points: number) => {
    const stop = await record(page)
    await page.evaluate(async (points) => {
      await (window as any).play({ points })
      document.querySelector('dialog')!.showModal()
    }, points)
    await page.waitForTimeout(400)
    const frames = (await stop()).filter(({ visible }) => visible)
    assert.deepEqual([...new Set(frames.map(({ says, rows, message }) => `${says} | ${rows} | ${message}`))].length, 1, JSON.stringify(frames[0]))
    assert.equal(sizes(frames).length, 1, String(sizes(frames)))
    assert.ok(frames.every(({ moving }) => moving === 0))
    return frames[0]!
  }
  const first = await round(500)
  assert.deepEqual([first.says, first.message], ['Nice run! Want it on the board?', 'No scores yet. Be the first!'])
  await name('Ann')
  await has(entry, "You're #1 today")
  await page.waitForTimeout(300)
  await close()
  const second = await round(900)
  assert.deepEqual([second.says, second.rows], ["You're #1 today. New best!", '1Ann you900'])
  assert.deepEqual([second.width, second.height], [first.width, first.height])
})

test('opened at any moment, also right after a frame, it is complete the first time it is painted', async (t) => {
  const { page } = await setup(t)
  const stop = await record(page)
  await page.evaluate(async () => {
    await (window as any).play({ points: 500 })
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => document.querySelector('dialog')!.showModal()
    // Asked for during a frame, this comes first in the next one, so the dialog opens before that frame is noted.
    requestAnimationFrame(() => requestAnimationFrame(() => port2.postMessage('')))
  })
  await page.waitForTimeout(300)
  const frames = (await stop()).filter(({ visible }) => visible)
  assert.ok(frames.length > 0)
  assert.equal(sizes(frames).length, 1, String(sizes(frames)))
})

test('shown before finish, nothing is seen or can be pressed until all of it is ready', async (t) => {
  const { page, known, serverIs, panel, focused } = await setup(t)
  await known()
  await serverIs({ delay: 150 })
  const stop = await record(page)
  await listen(page)
  await page.evaluate(() => {
    document.querySelector('#again')!.addEventListener('click', () => { (window as any).pressed = true })
    document.querySelector('dialog')!.showModal()
    ;(window as any).play({ points: 900 })
  })
  assert.equal(await panel.getAttribute('waiting'), '')
  await page.keyboard.press('Enter')
  await page.mouse.click(300, 400)
  assert.equal(await page.evaluate(() => (window as any).pressed), undefined)
  await page.waitForTimeout(700)
  assert.equal(await panel.getAttribute('waiting'), null)
  const frames = await stop()
  assert.ok(frames.filter(({ visible }) => !visible).length > 5)
  const shown = frames.filter(({ visible }) => visible)
  assert.equal(new Set(shown.map(({ says, rows, own }) => `${says} ${rows} ${own}`)).size, 1)
  assert.deepEqual([shown[0]!.says, shown[0]!.rows, shown[0]!.own], ["You're #1 today. New best!", '1Ann you900', true])
  assert.equal(sizes(shown).length, 1, String(sizes(shown)))
  assert.equal(await focused(), 'again') // its autofocus, as soon as it can be seen
})

test('slow or broken scores hold the panel back for 0.8 seconds at most', async (t) => {
  const { page, known, serverIs, panel, entry, rows } = await setup(t)
  await known()
  await serverIs({ delay: 2_000 })
  const waited = await page.evaluate(async () => {
    const began = performance.now()
    document.querySelector('dialog')!.showModal()
    const result = await (window as any).play({ points: 900 })
    return { result, ms: performance.now() - began, waiting: document.querySelector('score-panel')!.hasAttribute('waiting') }
  })
  assert.deepEqual([waited.result, waited.waiting], [{ status: 'waiting', reason: 'sending' }, false])
  assert.ok(waited.ms > 700 && waited.ms < 1_100, `${waited.ms} ms`)
  await has(entry, 'Sending your score…')
  assert.ok(await panel.isVisible())
  await has(rows, '900') // and it catches up
  await has(entry, "You're #1 today")
})

test('a panel that is already on screen never disappears', async (t) => {
  const { page, known, serverIs, entry } = await setup(t, { body: `<score-panel>${OWN}</score-panel>` })
  await known()
  await serverIs({ delay: 200 })
  const stop = await record(page)
  await page.evaluate(() => (window as any).play({ points: 900 }))
  await has(entry, "You're #1 today. New best!")
  const frames = await stop()
  assert.ok(frames.length > 5, `${frames.length} frames`)
  assert.ok(frames.every(({ own }) => own), frames.map(({ own }) => (own ? 'shown' : 'hidden')).join())
})

test('a panel that is only put on the page when the round ends opens complete too', async (t) => {
  const { page, known, serverIs } = await setup(t, { body: '<main></main>', css: LOOK })
  await known()
  // Right after finish is called, once it is done, and right before it is called.
  for (const [when, delay, points] of [['after', 150, 900], ['done', 0, 950], ['before', 150, 975], ['before', 0, 1000]] as const) {
    await serverIs({ delay })
    await page.evaluate(() => document.querySelector('main')!.replaceChildren())
    const stop = await record(page)
    await page.evaluate(async ([OWN, points, when]) => {
      const main = document.querySelector('main')!
      const put = () => { main.innerHTML = `<score-panel>${OWN}</score-panel>` }
      if (when === 'before') put()
      const finished = (window as any).play({ points })
      if (when === 'done') await finished
      if (when !== 'before') put()
    }, [OWN, points, when] as const)
    await page.waitForTimeout(600)
    const frames = (await stop()).filter(({ visible }) => visible)
    assert.ok(frames.length > 5, `${frames.length} frames`)
    assert.deepEqual([...new Set(frames.map(({ says, rows }) => `${says} ${rows}`))], [`You're #1 today. New best! 1Ann you${points.toLocaleString('en-US')}`], `${when}, ${delay} ms`)
  }
})

test('the game’s own content is there even without any scores', async (t) => {
  const { page, open } = await setup(t, { script: '' })
  await open()
  assert.ok(await page.locator('#again').isVisible())
})

// Layout

// Where everything is once it is painted. The panel only knows its own width right before that.
const place = (page: Page) => page.evaluate(async () => {
  for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame)
  const panel = document.querySelector('score-panel')!
  const at = (element: Element) => {
    const { left, top, width, height } = element.getBoundingClientRect()
    return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) }
  }
  return {
    panel: at(panel), own: at(panel.shadowRoot!.querySelector('[part=content]')!), scores: at(panel.shadowRoot!.querySelector('[part=scores]')!),
    overflows: document.documentElement.scrollWidth > innerWidth || panel.scrollWidth > panel.clientWidth
  }
})

test('side by side when the panel is wide enough, stacked when it isn’t, whatever the screen', async (t) => {
  const { page, play, panel } = await setup(t, { body: `<div id="room"><score-panel>${OWN}</score-panel></div>`, viewport: { width: 1000, height: 900 } })
  await play({ points: 500 })
  const width = (px: number) => page.evaluate((px) => { // and what is painted then
    document.getElementById('room')!.style.width = `${px}px`
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, px)
  for (const [px, side] of [[900, true], [560, true], [559, false], [300, false]] as const) {
    await width(px)
    const { panel: whole, own, scores, overflows } = await place(page)
    assert.equal(whole.width, px)
    assert.equal(scores.left > own.left + own.width, side, `${px}px`)
    assert.equal(scores.top >= own.top + own.height, !side, `${px}px`)
    assert.equal(overflows, false, `${px}px`)
  }
  await panel.evaluate((element) => element.setAttribute('layout', 'side'))
  assert.ok((await place(page)).scores.left > 100)
  await width(900)
  await panel.evaluate((element) => element.setAttribute('layout', 'stack'))
  assert.equal((await place(page)).scores.left, 0)
})

test('bigger letters need a wider panel before it puts things side by side', async (t) => {
  const { page, play } = await setup(t, { body: `<div id="room"><score-panel>${OWN}</score-panel></div>`, viewport: { width: 1100, height: 900 } })
  await play({ points: 500 })
  for (const [size, px, side] of [['24px', 839, false], ['24px', 840, true], ['10px', 559, false], ['10px', 560, true]] as const) {
    await page.evaluate(([size, px]) => {
      document.querySelector('score-panel')!.style.setProperty('--score-size', size)
      document.getElementById('room')!.style.width = `${px}px`
    }, [size, px] as const)
    const { own, scores } = await place(page)
    assert.equal(scores.left > own.left + own.width, side, `${size} ${px}px`)
  }
})

test('for low screens, the name form can be put beside the board', async (t) => {
  const { page, play, name, entry, board } = await setup(t, { body: `<score-panel layout="stack">${OWN}</score-panel>`, css: LOOK + BESIDE, viewport: { width: 700, height: 700 } })
  await play({ points: 500 })
  await page.waitForTimeout(300)
  const boxes = async () => [await entry.boundingBox(), await board.boundingBox()].map((box) => box!)
  const [form, rows] = await boxes()
  assert.ok(rows!.x >= form!.x + form!.width, 'beside each other')
  assert.ok(Math.abs(rows!.width - form!.width) <= 1 && rows!.y === form!.y && rows!.height === form!.height, JSON.stringify([form, rows]))
  const { panel, own } = await place(page)
  assert.ok(panel.height - own.height < 350, `${panel.height}`) // 540 below each other
  const stop = await record(page)
  await name('Ann')
  await has(entry, "You're #1 today")
  await page.waitForTimeout(400)
  const frames = await stop()
  assert.equal(sizes(frames).length, 1, String(sizes(frames)))
  assert.deepEqual(await boxes(), [form, rows])
})

test('a game that is sized by its own stage stays that size in the panel, and so do scores in the same unit', async (t) => {
  const { page, play, panel, board } = await setup(t, {
    body: '<div id="stage"><score-panel><h1>Game over</h1></score-panel></div>',
    css: '#stage { container-type: inline-size; width: 1000px } h1 { font-size: 5cqw } score-panel { width: 600px; --score-size: 2cqw }'
  })
  await play({ points: 500 })
  const size = (element: Element) => getComputedStyle(element).fontSize
  for (const layout of ['auto', 'side', 'stack']) {
    await panel.evaluate((element, layout) => element.setAttribute('layout', layout), layout)
    assert.deepEqual([await page.locator('h1').evaluate(size), await board.locator('.box').evaluate(size)], ['50px', '20px'], layout)
  }
})

test('it is no taller for a whole family than for one player', async (t) => {
  const { page, play, open, close, known, button, entry } = await setup(t, { viewport: { width: 600, height: 900 } })
  await known()
  const height = async () => {
    await play({ points: 400 })
    await open()
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    return (await place(page)).panel.height
  }
  const alone = await height()
  await close()
  await page.evaluate(async () => {
    for (const name of ['Bart the Second', 'Cass of the Sea', 'Doctor Dreadful', 'Evangeline']) {
      ;(window as any).scores.newPlayer()
      if (!(await (window as any).scores.setName(name)).ok) throw new Error(name)
    }
  })
  assert.equal(await height(), alone)
  await button('Change name').click() // they can still all be reached
  await entry.getByRole('button', { name: 'Doctor Dreadful' }).click()
  await has(entry, 'Playing as Doctor Dreadful')
})

test('a dialog that is as big as its content has a sensible width on every screen', async (t) => {
  for (const [viewport, least, most] of [[1280, 700, 800], [700, 640, 700], [390, 340, 390], [320, 280, 320]] as const) {
    const { page, play, open } = await setup(t, { viewport: { width: viewport, height: 800 } })
    await play({ points: 500 })
    await open()
    const { panel, overflows } = await place(page)
    assert.ok(panel.width + 40 >= least && panel.width + 40 <= most, `${panel.width} on ${viewport}`)
    assert.equal(overflows, false, `${viewport}`)
  }
})

// The usual ways to put something in the middle of the screen, all of which ask the panel how wide it would like to be.
const CENTRED = {
  'a flex row': ['.over { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center }', 'PANEL'],
  'a flex column': ['.over { position: fixed; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center }', 'PANEL'],
  'a grid': ['.over { position: fixed; inset: 0; display: grid; place-items: center }', 'PANEL'],
  'a transform': ['.over { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) }', 'PANEL'],
  'a padded card': ['.over { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center } .card { padding: 20px }', '<div class="card">PANEL</div>'],
  'a flex dialog': ['.over { display: contents } dialog[open] { display: flex; flex-direction: column; align-items: center }', '<dialog open>PANEL</dialog>']
} as const

test('it stays on the screen however a game centres it, and is as wide as it likes when there is room', async (t) => {
  for (const [way, [css, body]] of Object.entries(CENTRED))
    for (const width of [320, 390, 1200]) {
      const { page, play } = await setup(t, {
        body: `<div class="over">${body.replace('PANEL', `<score-panel>${OWN}</score-panel>`)}</div>`, css: `body { margin: 0 } ${css}`, viewport: { width, height: 800 }
      })
      await play({ points: 500 })
      const { panel, own, scores, overflows } = await place(page)
      const says = `${way} at ${width}: ${JSON.stringify(panel)}`
      assert.ok(panel.left >= 0 && panel.left + panel.width <= width, says)
      assert.ok(width === 1200 ? panel.width === 720 : panel.width >= width - 100, says)
      assert.equal(scores.left > own.left, width === 1200, says)
      assert.equal(overflows, false, says)
    }
})

test('it is as tall from the start as with the name form open, so nothing moves when that closes', async (t) => {
  for (const viewport of [{ width: 900, height: 900 }, { width: 390, height: 1100 }]) {
    const { page, play, open, name, button, board, entry, known, close } = await setup(t, { viewport })
    // The board takes up whatever the form doesn't need, rather than leaving a hole.
    const hole = async () => {
      const { panel: { top, height } } = await place(page)
      return top + height - await board.locator('.box').evaluate((box) => box.getBoundingClientRect().bottom)
    }
    await play({ points: 500 })
    await open()
    await page.waitForTimeout(300)
    assert.ok(Math.abs(await hole()) <= 1, `${await hole()}`)
    let stop = await record(page)
    await name('Ann')
    await has(entry, "You're #1 today")
    await page.waitForTimeout(400)
    let frames = await stop()
    assert.equal(sizes(frames).length, 1, String(sizes(frames)))
    assert.equal(new Set(frames.map(({ own_top }) => own_top)).size, 1)
    assert.ok(Math.abs(await hole()) <= 1, `${await hole()}`)
    await close()

    await known()
    await open()
    await page.waitForTimeout(100)
    stop = await record(page)
    await button('Change name').click()
    await page.waitForTimeout(300)
    await button('Remove my scores').click()
    await page.waitForTimeout(300)
    await button('Keep them').click()
    await page.waitForTimeout(300)
    frames = await stop()
    assert.equal(sizes(frames).length, 1, String(sizes(frames)))
  }
})

test('it never gets smaller while it is on screen, also when others have played here', async (t) => {
  const { page, play, open, close, name, entry, known } = await setup(t, { viewport: { width: 390, height: 1100 } })
  await known()
  await page.evaluate(async () => {
    for (const name of ['Bart the Second', 'Cass of the Sea', 'Doctor Dreadful']) {
      ;(window as any).scores.newPlayer()
      await (window as any).scores.setName(name)
    }
    ;(window as any).scores.newPlayer()
  })
  await play({ points: 400 })
  await open()
  await page.waitForTimeout(300)
  const stop = await record(page)
  await name('Evangeline')
  await has(entry, 'Playing as Evangeline')
  await page.waitForTimeout(400)
  const frames = await stop()
  assert.equal(sizes(frames).length, 1, String(sizes(frames)))
  const asking = (await place(page)).panel.height
  await close()
  await page.waitForTimeout(100)
  await play({ points: 300 })
  await open()
  const next = (await place(page)).panel.height
  assert.ok(next < asking, `the next time, it only has the room it needs: ${next} < ${asking}`)
  await page.setViewportSize({ width: 900, height: 1100 })
  await page.waitForTimeout(100)
  const wide = (await place(page)).panel.height
  await close()
  await open()
  assert.equal((await place(page)).panel.height, wide, 'another width needs another height')
})

test('saving a first name moves nothing, whatever the width and however long the message gets', async (t) => {
  for (const width of [330, 370, 400, 430]) {
    const { page, play, name, entry, button } = await setup(t, { body: `<div style="width: ${width}px"><score-panel>${OWN}</score-panel></div>`, css: LOOK })
    await play({ points: 500, count: 3 })
    await atRest(page)
    const stop = await record(page)
    await name('Ann')
    await has(entry, 'Playing as Ann')
    await page.waitForTimeout(400)
    const frames = await stop()
    assert.equal(sizes(frames).length, 1, `${width}px: ${sizes(frames)}`)
    await play({ points: 100 }) // a short message again
    await page.waitForTimeout(100)
    const again = await record(page)
    await button('Change name').click()
    await page.waitForTimeout(400)
    await button('Cancel').click()
    await page.waitForTimeout(400)
    const later = await again()
    assert.equal(sizes(later).length, 1, `${width}px, changing it: ${sizes(later)}`)
  }
})

test('saving a name moves nothing, however long the key is held and whoever else has played', async (t) => {
  for (const [css, width] of [['', 330], ['', 400], ['', 430], [BESIDE, 560], [BESIDE, 700]] as const) {
    const { page, play, entry } = await setup(t, { body: `<div style="width: ${width}px"><score-panel layout="stack">${OWN}</score-panel></div>`, css: LOOK + css })
    await page.evaluate(async () => {
      for (const name of ['Bart the Second', 'Cass of the Sea', 'Doctor Dreadful', 'Eve of Destruct']) {
        await (window as any).scores.setName(name)
        ;(window as any).scores.newPlayer()
      }
    })
    await play({ points: 500, count: 3 })
    await atRest(page)
    await entry.locator('input').fill('Evangeline')
    const stop = await record(page)
    await page.keyboard.down('Enter')
    await page.waitForTimeout(150)
    await page.keyboard.up('Enter')
    await has(entry, 'Playing as Evangeline')
    await page.waitForTimeout(400)
    const frames = await stop()
    assert.equal(sizes(frames).length, 1, `${width}px${css && ', beside each other'}: ${sizes(frames)}`)
  }
})

test('beside the board too, the name form only makes the panel taller, smoothly, and it stays that tall', async (t) => {
  const { page, play, button } = await setup(t, { body: `<div style="width: 560px"><score-panel layout="stack">${OWN}</score-panel></div>`, css: LOOK + BESIDE })
  await page.evaluate(async () => {
    const { scores } = window as any
    for (const name of ['Bart the Second', 'Cass of the Sea', 'Doctor Dreadful', 'Eve of Destruct', 'Ann']) {
      scores.newPlayer()
      await scores.setName(name)
    }
  })
  await play({ points: 500 })
  await page.waitForTimeout(300)
  const stop = await record(page)
  await button('Someone else playing?').click()
  await page.waitForTimeout(500)
  await button('Cancel').click()
  await page.waitForTimeout(500)
  const heights = (await stop()).map(({ height }) => height)
  assert.ok(heights.at(-1)! > heights[0]! + 10, `the names need room: ${heights[0]} to ${heights.at(-1)}`)
  heights.forEach((height, index) => assert.ok(index === 0 || height >= heights[index - 1]! - 0.5, `it shrinks: ${heights}`))
  assert.ok(new Set(heights.map(Math.round)).size > 3, `it jumps: ${[...new Set(heights)]}`)
})

test('the board stays where it is while a name is refused, saved and changed', async (t) => {
  const { page, play, entry, input, button } = await setup(t, { body: `<div style="width: 340px"><score-panel layout="stack">${OWN}</score-panel></div>`, css: LOOK })
  await play({ points: 500 })
  await atRest(page)
  const stop = await record(page)
  await input.fill('Zoë')
  await input.press('Enter')
  await refused(entry, 'letters from A to Z')
  await page.waitForTimeout(300)
  await input.fill('Zoe')
  await input.press('Enter')
  await has(entry, 'Playing as Zoe')
  await page.waitForTimeout(300)
  await button('Change name').click()
  await page.waitForTimeout(300)
  await input.fill('!')
  await input.press('Enter')
  await refused(entry, 'letters from A to Z')
  await page.waitForTimeout(300)
  const frames = await stop()
  assert.deepEqual([...new Set(frames.map(({ board_top }) => Math.round(board_top * 10)))].length, 1, String([...new Set(frames.map(({ board_top }) => board_top))]))
  assert.equal(sizes(frames).length, 1, String(sizes(frames)))
})

test('the new row, the rank and the closing form arrive in the same frame', async (t) => {
  for (const [delay, held] of [[0, 0], [0, 120], [60, 0], [60, 120]] as const) {
    const { page, play, entry, input, serverIs } = await setup(t, { body: `<score-panel>${OWN}</score-panel>`, css: LOOK })
    await play({ points: 500 })
    await atRest(page)
    await serverIs({ delay })
    await input.fill('Ann')
    const stop = await record(page)
    await page.waitForTimeout(100) // it may take less than a frame from here
    await page.keyboard.down('Enter')
    await page.waitForTimeout(held)
    await page.keyboard.up('Enter')
    await has(entry, 'Playing as Ann')
    await page.waitForTimeout(500)
    const seen = (await stop()).map(({ rows, says, form }) => `${rows.includes('Ann') ? 'row' : '-'} ${says.includes('#1 today') ? 'rank' : '-'} ${form ? 'form' : '-'}`)
    assert.deepEqual([...new Set(seen)], ['- - form', 'row rank -'], `answers after ${delay} ms, key held for ${held}`)
  }
})

test('the board and the form don’t wait for each other for long', async (t) => {
  const { page, play, entry, input, serverIs } = await setup(t, { body: `<score-panel>${OWN}</score-panel>`, css: LOOK })
  await play({ points: 500 })
  await input.fill('Ann')
  await serverIs({ delay: 1500 })
  await input.press('Enter')
  await has(entry, 'Playing as Ann') // the name took 1.5 seconds. The score takes as long again, and so does the board
  const early = await page.evaluate(() => (window as any).scores.latest.status)
  assert.equal(early, 'waiting')
  await has(entry, "You're #1 today")
})

test('rows that stay the same don’t flicker when another one comes in, or when the period changes', async (t) => {
  const { page, play, entry, input, rival, board } = await setup(t, { body: `<score-panel hidden>${OWN}</score-panel>`, css: LOOK })
  await rival('Bart', 900)
  await rival('Cass', 800)
  await play({ points: 500 })
  await page.evaluate(() => { document.querySelector('score-panel')!.hidden = false })
  await has(board, 'Cass')
  await page.waitForTimeout(400)
  await page.evaluate(() => {
    const rows = document.querySelector('score-panel')!.shadowRoot!.querySelector('score-board')!.shadowRoot!.querySelector('tbody')!
    const seen: number[][] = ((window as any).seen = [])
    const look = () => {
      seen.push([...rows.children].map((row) => {
        let shown = 1
        for (let element: Element | null = row; element; element = element.parentElement) shown *= Number(getComputedStyle(element).opacity)
        return shown
      }))
      requestAnimationFrame(look)
    }
    look()
  })
  await input.fill('Ann')
  await page.keyboard.press('Enter')
  await has(entry, 'Playing as Ann')
  await page.waitForTimeout(300)
  await board.getByRole('button', { name: 'Week' }).click()
  await page.waitForTimeout(300)
  const seen = await page.evaluate(() => (window as any).seen as number[][])
  assert.equal(Math.min(...seen.flatMap(([first, second]) => [first!, second!])), 1)
  const mine = seen.flatMap(([,, third]) => third ?? [])
  assert.ok(Math.min(...mine) < 1 && mine.at(-1) === 1, `the new one fades in: ${mine}`)
})

test('playing as someone else brings their row along in the same frame', async (t) => {
  const { page, play, entry, button, known, serverIs } = await setup(t, { body: `<score-panel>${OWN}</score-panel>`, css: LOOK })
  await known()
  await page.evaluate(() => (window as any).scores.newPlayer())
  await play({ points: 600 })
  await serverIs({ delay: 60 })
  await atRest(page)
  const stop = await record(page)
  await button('Ann').click()
  await has(entry, 'Playing as Ann')
  await page.waitForTimeout(300)
  const seen = (await stop()).map(({ rows, form }) => `${rows.includes('600') ? 'row' : '-'} ${form ? 'form' : '-'}`)
  assert.deepEqual([...new Set(seen)], ['- form', 'row -'])
})

test('a round without a score leaves no hole where nobody can give a name', async (t) => {
  const { page, play } = await setup(t, { body: `<score-panel hidden></score-panel>`, css: LOOK })
  const show = (hidden: boolean) => page.evaluate((hidden) => { document.querySelector('score-panel')!.hidden = hidden }, hidden)
  const height = () => page.evaluate(() => document.querySelector('score-panel')!.offsetHeight)
  await page.evaluate(() => (window as any).scores.start().finish({}))
  await show(false)
  await page.waitForTimeout(100)
  const lost = await height()
  await show(true)
  await page.waitForTimeout(100)
  await play({ points: 500 })
  await show(false)
  await page.waitForTimeout(100)
  assert.ok(await height() > lost + 100, `${lost} and ${await height()}`)
})

test('a form that a game stretches doesn’t make the panel taller each round', async (t) => {
  const css = `${LOOK} score-panel { --score-size: 18px; --score-gap: 11.25px } score-panel::part(scores) { display: grid; grid-template-rows: 1fr auto }`
  const { page, play, known } = await setup(t, { body: `<div style="width: 340px"><score-panel layout="stack">${OWN}</score-panel></div>`, css })
  await known()
  const heights: number[] = []
  for (const points of [600, 700, 800, 900]) {
    await page.evaluate(() => { document.querySelector('score-panel')!.hidden = true })
    await page.waitForTimeout(50)
    await play({ points })
    await page.evaluate(() => { document.querySelector('score-panel')!.hidden = false })
    await page.waitForTimeout(300)
    heights.push((await place(page)).panel.height)
  }
  assert.equal(new Set(heights).size, 1, String(heights))
})

test('a frame with a margin, or none at all, doesn’t upset the layout', async (t) => {
  const css = (rule: string) => `${LOOK} ${rule}`
  for (const rule of ['score-panel::part(form-box) { margin-bottom: 10px }', 'score-panel::part(box) { margin: 6px 0 }']) {
    const { page, play, entry, input } = await setup(t, { body: `<div style="width: 440px"><score-panel layout="stack">${OWN}</score-panel></div>`, css: css(rule) })
    await play({ points: 500 })
    await atRest(page)
    const stop = await record(page)
    await input.fill('Ann')
    await input.press('Enter')
    await has(entry, 'Playing as Ann')
    await page.waitForTimeout(300)
    const frames = await stop()
    assert.equal(sizes(frames).length, 1, `${rule}: ${sizes(frames)}`)
    assert.equal(new Set(frames.map(({ board_top }) => Math.round(board_top))).size, 1, rule)
  }
  const { page, play } = await setup(t, { body: `<score-panel>${OWN}</score-panel>`, css: css('score-panel::part(form-box) { display: none }') })
  await play({ points: 500 })
  await page.waitForTimeout(300)
  const idle = await page.evaluate(async () => {
    let looks = 0
    const { observe } = ResizeObserver.prototype
    ResizeObserver.prototype.observe = function (...given) { looks++; return observe.apply(this, given) }
    await new Promise((resolve) => setTimeout(resolve, 300))
    ResizeObserver.prototype.observe = observe
    return { looks, room: getComputedStyle(document.querySelector('score-panel')!.shadowRoot!.querySelector('.scores')!).minHeight }
  })
  assert.equal(idle.looks, 0)
  assert.ok(parseFloat(idle.room) > 100, idle.room)
})

test('frames as tall as what is around them don’t make the panel grow', async (t) => {
  for (const [rule, more] of [['height: 100%', ''], ['height: 100%', 'main'], ['min-height: 100%', 'score-panel'], ['height: 100%', 'score-panel::part(scores)']]) {
    const css = `${LOOK} score-panel::part(box) { ${rule} } ${more || 'main'} { ${more ? 'position: relative' : ''} }`
    const { page, play } = await setup(t, { body: `<main><score-panel>${OWN}</score-panel></main>`, css })
    const height = () => page.evaluate(() => document.querySelector('score-panel')!.offsetHeight)
    await play({ points: 500 })
    await page.waitForTimeout(200)
    const before = await height()
    await page.waitForTimeout(300)
    assert.equal(await height(), before, `${rule} ${more}`)
  }
})

test('a frame that a game takes away leaves the form above the board', async (t) => {
  const { page, play } = await setup(t, { body: `<score-panel>${OWN}</score-panel>`, css: `${LOOK} score-panel::part(form-box) { display: contents }` })
  await play({ points: 500 })
  await page.waitForTimeout(300)
  const [save, board] = await page.evaluate(() => {
    const root = document.querySelector('score-panel')!.shadowRoot!
    return [root.querySelector('score-entry')!.shadowRoot!.querySelector('.main')!.getBoundingClientRect().bottom, root.querySelector('score-board')!.getBoundingClientRect().top]
  })
  assert.ok(save! < board!, `${save} and ${board}`)
})

test('nothing slides when the panel opens', async (t) => {
  const body = (attribute = '') => `<score-panel layout="stack" ${attribute}>${OWN}</score-panel>`
  const tops = async (page: Page, open: () => Promise<unknown>) => {
    const stop = await record(page)
    await open()
    await page.waitForTimeout(400)
    return [...new Set((await stop()).map(({ board_top }) => Math.round(board_top)).filter(Boolean))]
  }
  const { page, play } = await setup(t, { body: body(), css: LOOK })
  await page.waitForTimeout(200)
  await page.evaluate(() => { ((window as any).away = document.querySelector('score-panel')!).remove() })
  await page.waitForTimeout(100)
  await play({ points: 500 })
  const back = await tops(page, () => page.evaluate(() => { document.body.append((window as any).away) }))
  assert.equal(back.length, 1, `put back on the page: ${back}`)
  const other = await setup(t, { body: body('no-scores'), css: LOOK })
  await other.page.waitForTimeout(200)
  await other.play({ points: 500 })
  await other.page.waitForTimeout(200)
  const come = await tops(other.page, () => other.panel.evaluate((element) => element.removeAttribute('no-scores')))
  assert.equal(come.length, 1, `when the scores come: ${come}`)
})

test('more rows while the form stands beside the board', async (t) => {
  const { page, play, known, panel } = await setup(t, { body: `<score-panel layout="stack">${OWN}</score-panel>`, css: LOOK + BESIDE })
  await known()
  await play({ points: 600 })
  for (const rows of ['3', '12', '20']) {
    await panel.evaluate((element, rows) => element.setAttribute('rows', rows), rows)
    await page.waitForTimeout(100)
  }
  const { form, board } = await page.evaluate(() => {
    const [form, board] = ['score-entry', 'score-board'].map((name) => document.querySelector('score-panel')!.shadowRoot!.querySelector(name)!.getBoundingClientRect().height)
    return { form, board }
  })
  assert.equal(form, board) // and no error from the browser, which every test checks
})

test('with nothing to say yet, the form takes no room from the board', async (t) => {
  const { page, play } = await setup(t, { body: `<score-panel layout="stack"></score-panel>`, css: LOOK + BESIDE })
  const board = (page: Page) => page.evaluate(() => {
    const [all, board] = ['.scores', 'score-board'].map((name) => document.querySelector('score-panel')!.shadowRoot!.querySelector(name)!.getBoundingClientRect())
    return { left: board!.left - all!.left, top: board!.top - all!.top, width: Math.round(board!.width / all!.width * 100) }
  })
  await page.waitForTimeout(200)
  assert.deepEqual(await board(page), { left: 0, top: 0, width: 100 }, 'before the first round, beside')
  await page.evaluate(() => (window as any).scores.start().finish({}))
  await page.waitForTimeout(200)
  assert.deepEqual(await board(page), { left: 0, top: 0, width: 100 }, 'after a round without a score, beside')
  await page.addStyleTag({ content: 'score-panel::part(scores) { flex-direction: column !important }' })
  await atRest(page)
  const comes = async ({ page, play }: Pick<Awaited<ReturnType<typeof setup>>, 'page' | 'play'>) => {
    assert.deepEqual(await board(page), { left: 0, top: 0, width: 100 }, 'below')
    const stop = await record(page)
    await page.waitForTimeout(100)
    await play({ points: 500 })
    await page.waitForTimeout(500)
    const frames = await stop()
    const tops = frames.map(({ board_top }) => board_top)
    assert.ok(tops.at(-1)! > tops[0]! + 100, `then there is a form: ${tops}`)
    assert.ok(new Set(tops.map(Math.round)).size > 3, `which comes smoothly: ${tops}`)
    return sizes(frames)
  }
  const grown = await comes({ page, play })
  assert.ok(grown.length > 3, `the panel grows smoothly too: ${grown}`)
  const other = await setup(t, { body: `<score-panel layout="stack"></score-panel>`, css: LOOK })
  await other.page.waitForTimeout(200)
  const kept = await comes(other)
  assert.equal(kept.length, 1, `in a panel that had room for it: ${kept}`)
})

test('a tap that ends the round by letting go presses nothing in the results', async (t) => {
  const { page, play } = await setup(t, { phone: true, viewport: { width: 390, height: 844 }, body: `<score-panel>${OWN}</score-panel>`, css: LOOK })
  await play({ points: 500 })
  const at = await page.evaluate(() => {
    const { x, y, width, height } = document.querySelector('#again')!.getBoundingClientRect()
    ;(window as any).pressed = 0
    document.querySelector('#again')!.addEventListener('click', () => (window as any).pressed++)
    return [x + width / 2, y + height / 2] as const
  })
  for (const event of ['pointerup', 'touchend']) {
    await page.evaluate((event) => {
      const panel = document.querySelector('score-panel')!
      panel.hidden = true
      addEventListener(event, () => { panel.hidden = false }, { once: true })
    }, event)
    await page.waitForTimeout(100)
    await page.touchscreen.tap(...at)
    await page.waitForTimeout(400)
    assert.equal(await page.evaluate(() => (window as any).pressed), 0, event)
  }
  await page.touchscreen.tap(...at)
  await page.waitForFunction(() => (window as any).pressed === 1)
})

test('clicks work in a game that keeps every press to itself, from before the scores are there', async (t) => {
  const greedy = `<script>addEventListener('pointerdown', (event) => event.stopImmediatePropagation(), true)</script>`
  const { page, play, button } = await setup(t, { body: `${greedy}<button id="end">End</button><score-panel hidden>${OWN}</score-panel>`, css: LOOK })
  await page.evaluate(() => document.querySelector('#end')!.addEventListener('click', () => { document.querySelector('score-panel')!.hidden = false }))
  await play({ points: 500 })
  await page.locator('#end').click()
  await button('Skip').click()
  await button('Skip').waitFor({ state: 'hidden' })
})

test('a tall frame around a form with nothing to say doesn’t cover the board', async (t) => {
  const { page, board } = await setup(t, { body: `<score-panel>${OWN}</score-panel>`, css: `${LOOK} score-panel::part(form-box) { height: 200px }` })
  await page.waitForTimeout(100)
  await board.getByRole('button', { name: 'Week' }).click({ timeout: 2000 })
})

test('other letter sizes can put the scores beside the content or below it', async (t) => {
  const { page, play } = await setup(t, { body: `<div style="width: 700px"><score-panel>${OWN}</score-panel></div>`, css: LOOK })
  await play({ points: 500 })
  const beside = () => place(page).then(({ own, scores }) => scores.left >= own.left + own.width)
  for (const [size, side] of [['16px', true], ['24px', false], ['15px', true], ['30px', false]] as const) {
    await page.evaluate((size) => document.querySelector('score-panel')!.style.setProperty('--score-size', size), size)
    await page.waitForTimeout(100)
    assert.equal(await beside(), side, size) // and no error from the browser, which every test checks
  }
})

test('real clicks always work, whatever the page does with them', async (t) => {
  const { page, play, button } = await setup(t, { body: `<label for="sound">Sound</label><score-panel>${OWN}<input type="checkbox" id="sound"></score-panel>`, css: LOOK })
  await page.evaluate(() => {
    ;(window as any).pressed = 0
    document.querySelector('#again')!.addEventListener('click', () => (window as any).pressed++)
    addEventListener('pointerdown', (event) => event.stopPropagation(), { capture: true })
  })
  await play({ points: 500 })
  await page.locator('#again').click()
  await page.evaluate(() => document.querySelector('#again')!.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true })))
  assert.equal(await page.evaluate(() => (window as any).pressed), 2)
  await page.getByText('Sound').click()
  assert.equal(await page.locator('#sound').isChecked(), true)
  await button('Skip').click()
  await button('Skip').waitFor({ state: 'hidden' })
})

test('a letter still down from play isn’t typed into the name box', async (t) => {
  const { page, play, open, input } = await setup(t)
  await page.keyboard.down('d')
  await play({ points: 500 })
  await open()
  await input.click()
  await page.keyboard.down('d')
  await page.keyboard.down('d')
  await page.keyboard.up('d')
  await page.keyboard.type('Add')
  assert.equal(await input.inputValue(), 'Add')
})

test('a finger still down from play doesn’t press what comes up under it', async (t) => {
  if (process.env.BROWSER === 'webkit') return t.skip('Only Chromium can be told to hold a finger down')
  const { page, play, open, entry, button, focused } = await setup(t, { phone: true, viewport: { width: 390, height: 844 } })
  await play({ points: 500 })
  await open()
  const box = (await button('Skip').boundingBox())!
  await page.evaluate(() => document.querySelector('dialog')!.close())
  const finger = await page.context().newCDPSession(page)
  const touch = (type: string, touchPoints: object[]) => finger.send('Input.dispatchTouchEvent', { type, touchPoints } as any)
  const at = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]
  const late = async (box: { x: number; y: number; width: number; height: number }) => {
    await touch('touchStart', [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }])
    await play({ points: 600 })
    await open()
    await page.waitForTimeout(100)
    await touch('touchEnd', [])
    await page.waitForTimeout(100)
  }
  await late(box)
  assert.ok(await button('Skip').isVisible(), 'it was not skipped')
  const name = (await entry.getByRole('textbox').boundingBox())!
  await page.evaluate(() => document.querySelector('dialog')!.close())
  await late(name)
  assert.notEqual(await focused(), 'name', 'the keyboard stays away')
  await page.evaluate(() => { // some games take the whole screen off the page
    const dialog = document.querySelector('dialog')!
    dialog.close()
    dialog.remove()
    ;(window as any).open2 = () => { document.body.append(dialog); dialog.showModal() }
  })
  await touch('touchStart', at)
  await play({ points: 700 })
  await page.evaluate(() => (window as any).open2())
  await page.waitForTimeout(100)
  await touch('touchEnd', [])
  await page.waitForTimeout(100)
  assert.ok(await button('Skip').isVisible(), 'nor after it was away')
  await page.evaluate(() => { // a round that ends by letting go, as with a slingshot
    const dialog = document.querySelector('dialog')!
    dialog.close()
    addEventListener('pointerup', () => dialog.showModal(), { once: true })
  })
  await play({ points: 800 })
  await touch('touchStart', at)
  await touch('touchEnd', [])
  await page.waitForTimeout(100)
  assert.ok(await button('Skip').isVisible(), 'nor when letting go opened it')
  await touch('touchStart', at)
  await touch('touchEnd', [])
  await button('Skip').waitFor({ state: 'hidden' })
  assert.equal(await entry.getByRole('textbox').isVisible(), false)
})

test('on a short, narrow screen everything scrolls together, and nothing slides over anything else', async (t) => {
  const { page, play, open, panel } = await setup(t, { viewport: { width: 360, height: 400 } })
  await play({ points: 500 })
  await open()
  for (const layout of ['auto', 'stack']) {
    await panel.evaluate((element, layout) => element.setAttribute('layout', layout), layout)
    const scrolled = await page.evaluate(() => {
      const dialog = document.querySelector('dialog')!
      dialog.scrollTop = 150
      return dialog.scrollTop
    })
    assert.equal(scrolled, 150)
    const { own, scores } = await place(page)
    assert.ok(own.top < 0 && own.top + own.height <= scores.top, `${layout}: ${JSON.stringify({ own, scores })}`)
  }
})

test('with only the game’s own content, that has the whole width in every layout', async (t) => {
  const { page, play, panel } = await setup(t, { body: `<score-panel>${OWN}</score-panel>` })
  await play({ points: 500 })
  await panel.evaluate((element) => element.toggleAttribute('no-scores', true))
  for (const layout of ['auto', 'side', 'stack']) {
    await panel.evaluate((element, layout) => element.setAttribute('layout', layout), layout)
    const { panel: whole, own } = await place(page)
    assert.deepEqual([own.width, own.height], [whole.width, whole.height], layout)
  }
})

test('a close button in the corner of the dialog is never covered', async (t) => {
  // The way most games place one: before the panel, over the end of the first line.
  const close = '<button id="close" style="position: absolute; top: 8px; right: 8px; width: 40px; height: 40px">X</button>'
  for (const attributes of ['', 'no-scores', 'game="not-made-yet"']) {
    const { page, play, open, panel } = await setup(t, { body: `<dialog>${close}<score-panel ${attributes}>${OWN}</score-panel></dialog>` })
    await play({ points: 500 })
    await open()
    for (const layout of ['auto', 'side', 'stack']) {
      await panel.evaluate((element, layout) => element.setAttribute('layout', layout), layout)
      const covered = await page.evaluate(() => {
        const button = document.querySelector('#close')!
        const { left, right, top, bottom } = button.getBoundingClientRect()
        return [[left + 4, top + 4], [right - 4, top + 4], [left + 4, bottom - 4], [right - 4, bottom - 4]]
          .filter(([x, y]) => document.elementFromPoint(x!, y!) !== button).length
      })
      assert.equal(covered, 0, `${attributes || 'with scores'}, ${layout}`)
    }
  }
})

test('on a short, wide screen the scores scroll and the game’s own content stays in view', async (t) => {
  const { page, play, open } = await setup(t, { viewport: { width: 800, height: 300 } })
  await play({ points: 500 })
  await open()
  const again = page.locator('#again')
  const inView = () => again.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight
  })
  assert.ok(await inView())
  const scrolled = await page.evaluate(() => {
    const dialog = document.querySelector('dialog')!
    dialog.scrollTop = 10_000
    return dialog.scrollTop
  })
  assert.ok(scrolled > 50)
  assert.ok(await inView())
  assert.ok(await page.locator('score-panel').locator('score-board').locator('tfoot tr').last().evaluate((row) => row.getBoundingClientRect().bottom <= innerHeight))
})

test('no-scores shows only the game’s own content, at its own size', async (t) => {
  const { page, play, open, panel, entry, board } = await setup(t)
  await play({ points: 500 })
  await panel.evaluate((element) => element.setAttribute('no-scores', ''))
  await open()
  assert.ok(await page.locator('#again').isVisible())
  assert.ok(await entry.isHidden() && await board.isHidden())
  const { panel: size } = await place(page)
  assert.ok(size.width > 100 && size.width < 260 && size.height < 120, JSON.stringify(size))
  await panel.evaluate((element) => element.removeAttribute('no-scores'))
  assert.ok(await entry.isVisible() && await board.isVisible())
})

test('a no-scores panel is never held back, because there is nothing to wait for', async (t) => {
  const { page, known, serverIs, asked } = await setup(t, { body: '<main></main>', css: LOOK })
  await known()
  await serverIs({ delay: 300 })
  await page.evaluate(() => (window as any).play({ points: 900 }))
  const before = await asked('top')
  const waited = await page.evaluate(async (OWN) => {
    document.querySelector('main')!.innerHTML = `<score-panel no-scores>${OWN}</score-panel>`
    await new Promise(requestAnimationFrame)
    return document.querySelector('score-panel')!.hasAttribute('waiting')
  }, OWN)
  assert.equal(waited, false)
  await page.waitForTimeout(100)
  assert.equal(await asked('top'), before)
})

test('a panel that turns to no-scores before a round ends isn’t held back either, nor when it does so later', async (t) => {
  const { page, known, serverIs } = await setup(t, { body: `<main hidden><score-panel>${OWN}</score-panel></main>`, css: LOOK })
  await known()
  await serverIs({ delay: 300 })
  const held = await page.evaluate(async () => {
    const [main, panel] = [document.querySelector('main')!, document.querySelector('score-panel')!]
    const frame = () => new Promise(requestAnimationFrame)
    const held: boolean[] = []
    const look = () => held.push(panel.hasAttribute('waiting'))
    panel.toggleAttribute('no-scores', true) // the end of a level
    ;(window as any).play({ points: 600 })
    main.hidden = false
    await frame()
    look()
    main.hidden = true
    await frame()
    panel.toggleAttribute('no-scores', false) // the end of the game
    const over = (window as any).play({ points: 900 })
    look()
    panel.toggleAttribute('no-scores', true)
    look()
    panel.toggleAttribute('no-scores', false)
    look()
    await over
    look()
    return held
  })
  assert.deepEqual(held, [false, true, false, true, false])
})

// Focus and keys

test('with more than one autofocus, the one that can be seen gets the keyboard', async (t) => {
  const two = '<button id="resume" autofocus hidden>Resume</button>' + OWN
  for (const body of [`<dialog><score-panel>${two}</score-panel></dialog>`, `<dialog><score-panel>${OWN}<button id="resume" autofocus hidden>Resume</button></score-panel></dialog>`]) {
    const { page, play, open, name, focused } = await setup(t, { body })
    await play({ points: 500 })
    await open()
    await page.waitForTimeout(50)
    assert.equal(await focused(), 'again')
    await name('Ann')
    await page.waitForTimeout(50)
    assert.equal(await focused(), 'again')
  }
})

test('autofocus gets the keyboard when the panel appears and whenever the scores are done with it', async (t) => {
  // Not in a dialog, where the browser does nothing by itself.
  const { page, play, input, button, board, name, entry, focused } = await setup(t, { body: `<div id="room" hidden><score-panel>${OWN}</score-panel></div>` })
  await play({ points: 500 })
  await page.evaluate(() => { document.getElementById('room')!.hidden = false })
  await page.waitForTimeout(50)
  assert.equal(await focused(), 'again')

  await input.click()
  assert.equal(await focused(), 'name')
  await page.keyboard.press('Escape')
  assert.equal(await focused(), 'again')
  await name('Ann')
  await page.waitForTimeout(50)
  assert.equal(await focused(), 'again')
  await board.getByRole('button', { name: 'Week' }).click()
  assert.equal(await focused(), 'again')
  await button('Change name').click()
  assert.equal(await focused(), 'name')
  await button('Remove my scores').click()
  await button('Remove').click()
  await has(entry, 'Your scores are removed.')
  assert.equal(await focused(), 'again')
})

test('the key that ended the round doesn’t press “Play again” as well, however long it is held', async (t) => {
  const { page, known } = await setup(t)
  await known()
  await page.evaluate(() => {
    const dialog = document.querySelector('dialog')!
    ;(window as any).again = 0
    document.querySelector('#again')!.addEventListener('click', () => { (window as any).again++; dialog.close() })
    addEventListener('keydown', async ({ repeat }) => {
      if (repeat || dialog.open) return
      await (window as any).play({ points: 100 })
      dialog.showModal()
    })
  })
  const isOpen = () => page.evaluate(() => document.querySelector('dialog')!.open)
  for (const [round, key] of ['Enter', 'Space', 'Enter', 'Space'].entries()) {
    for (const repeats of [0, 6]) {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await page.keyboard.down(key)
      for (let i = 0; i < repeats; i++) {
        await page.waitForTimeout(30)
        await page.keyboard.down(key)
      }
      await page.waitForTimeout(80)
      await page.keyboard.up(key)
      await page.waitForTimeout(50)
      const says = `${key}, ${repeats} repeats, round ${round}`
      assert.equal(await isOpen(), true, says)
      await page.keyboard.press(key) // a new press does what it says
      assert.equal(await isOpen(), false, says)
      await page.waitForTimeout(50)
    }
  }
  assert.equal(await page.evaluate(() => (window as any).again), 8)
})

test('it never takes the keyboard uninvited', async (t) => {
  const { page, play, input, focused } = await setup(t, {
    body: `<button id="other">Other</button><div id="room" hidden><score-panel><button id="again">Play again</button></score-panel></div><div style="height: 2000px"></div>`
  })
  await page.locator('#other').focus()
  await play({ points: 500 })
  await page.evaluate(() => { document.getElementById('room')!.hidden = false })
  await page.waitForTimeout(50)
  assert.equal(await focused(), 'other') // nothing has autofocus

  await page.locator('#again').evaluate((element) => element.setAttribute('autofocus', ''))
  await input.click()
  await play({ points: 700 }) // someone is typing
  assert.equal(await focused(), 'name')
  await page.locator('#other').focus()
  await page.evaluate(() => scrollTo(0, 5_000)) // out of view and back again is not appearing
  await page.waitForTimeout(100)
  await page.evaluate(() => scrollTo(0, 0))
  await page.waitForTimeout(100)
  assert.equal(await focused(), 'other')
})

test('Enter still means “Play again”: once, and only after the name is saved', async (t) => {
  const { page, play, open, input, entry, focused } = await setup(t)
  await page.evaluate(() => {
    ;(window as any).rounds = 0
    document.querySelector('#again')!.addEventListener('click', () => {
      ;(window as any).rounds++
      document.querySelector('dialog')!.close()
    })
  })
  const rounds = () => page.evaluate(() => (window as any).rounds)
  await play({ points: 500 })
  await open()
  await input.fill('Ann')
  await page.keyboard.down('Enter')
  await page.waitForTimeout(100)
  await page.keyboard.down('Enter') // held
  await page.keyboard.up('Enter')
  await has(entry, "You're #1 today")
  assert.deepEqual([await rounds(), await focused()], [0, 'again'])
  await page.keyboard.press('Enter')
  assert.equal(await rounds(), 1)
  assert.equal(await page.evaluate(() => document.querySelector('dialog')!.open), false)
})

test('without anything of the game’s in it, the scores have the panel to themselves', async (t) => {
  const { page, play, panel, board } = await setup(t, { body: '<score-panel>\n  <!-- drawn on a canvas -->\n</score-panel>', css: 'body { margin: 0 }' })
  await play({ points: 500 })
  const lefts = () => page.evaluate(() => {
    const panel = document.querySelector('score-panel')!
    return [panel, ...panel.shadowRoot!.querySelectorAll('score-entry, score-board')].map((element) => Math.round(element.getBoundingClientRect().left))
  })
  const [box, scores] = [await panel.boundingBox(), await board.boundingBox()]
  assert.deepEqual([await lefts(), scores!.width], [[0, 0, 0], box!.width])
  const top = () => page.evaluate(() => document.querySelector('score-panel')!.shadowRoot!.querySelector('score-entry')!.getBoundingClientRect().top)
  await panel.evaluate((element) => element.setAttribute('layout', 'stack'))
  assert.equal(await top(), 0)
  await panel.evaluate((element) => { element.removeAttribute('layout'); element.append('Game over') })
  const [first, , beside] = await lefts()
  assert.ok(first === 0 && beside! > box!.width / 2, 'side by side again')
})

test('keys and taps on the game’s own content reach the game; those on the scores don’t', async (t) => {
  const { page, play, open, board, entry } = await setup(t)
  await play({ points: 500 })
  await open()
  await listen(page)
  await page.locator('#total').click()
  await page.locator('#again').press('x')
  const reached = await heard(page)
  for (const event of ['pointerdown ', 'click ', 'keydown x', 'keyup x']) assert.ok(reached.includes(event), event)
  await board.locator('.head').click()
  await entry.getByText('Nice run!').click()
  const gap = await page.evaluate(() => {
    const scores = document.querySelector('score-panel')!.shadowRoot!
    const above = scores.querySelector('score-entry')!.getBoundingClientRect()
    const below = scores.querySelector('score-board')!.getBoundingClientRect()
    return { x: above.left + 20, y: (above.bottom + below.top) / 2 }
  })
  await page.mouse.click(gap.x, gap.y)
  assert.deepEqual(await heard(page), [])
})

test('Escape closes the dialog, except in the name box', async (t) => {
  const { page, play, open, input } = await setup(t)
  const isOpen = () => page.evaluate(() => document.querySelector('dialog')!.open)
  await play({ points: 500 })
  await open()
  await input.click()
  await page.keyboard.press('Escape')
  assert.equal(await isOpen(), true)
  await page.keyboard.press('Escape')
  assert.equal(await isOpen(), false)
})

// Settings

test('its settings reach the board inside, which opens on the board just played', async (t) => {
  const { play, open, panel, board } = await setup(t)
  const caption = () => board.locator('caption').textContent()
  await play({ time: 5_000 })
  await open()
  assert.equal(await caption(), 'Fastest lap, Today')
  const spare = board.locator('.box > .rows > table > tfoot > tr') // not those fading out
  assert.equal(await spare.count(), 6) // five rows, and one for the player's own
  await panel.evaluate((element) => {
    for (const [name, value] of Object.entries({ board: 'count', period: 'all', rows: '3' })) element.setAttribute(name, value)
  })
  assert.equal(await caption(), 'Rounds, All time')
  assert.equal(await spare.count(), 4)
})

test('variables and parts restyle everything inside it', async (t) => {
  const { play, open, input, board, known, close } = await setup(t, {
    css: `${LOOK} score-panel { --score-accent: rgb(1, 2, 3) }
      score-panel::part(content) { padding: 7px } score-panel::part(scores) { padding: 9px }
      score-panel::part(input) { letter-spacing: 3px } score-panel::part(value) { letter-spacing: 4px } score-panel::part(box) { border-width: 5px }`
  })
  await play({ points: 500 })
  await open()
  const style = (locator: typeof input, name: string) => locator.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), name)
  assert.equal(await style(input, 'letter-spacing'), '3px')
  assert.equal(await style(board.locator('.box'), 'border-top-width'), '5px')
  assert.equal(await style(board.getByRole('button', { name: 'Today' }), 'background-color'), 'rgb(1, 2, 3)')
  await close()
  await known()
  await open()
  assert.equal(await style(board.locator('tbody td').last(), 'letter-spacing'), '4px')
})

test('compact: saving a first name moves nothing, and hardly leaves a gap', async (t) => {
  // At some of these widths, what it says to a player wraps, and is taller than the form. Which ones depends on the font.
  for (const [width, player] of [[330, 'Ann'], [380, 'Ann'], [405, 'Ann'], [430, 'Ann'], [480, 'Maximilian Wolfe'], [900, 'Ann']] as const) {
    const { page, play, name, entry } = await setup(t, { body: `<div style="width: ${width}px"><score-panel compact layout="stack">${OWN}</score-panel></div>`, css: LOOK })
    await play({ points: 500 })
    await atRest(page)
    const stop = await record(page)
    await name(player)
    await has(entry, `Playing as ${player}`)
    await page.waitForTimeout(400)
    const frames = await stop()
    assert.equal(sizes(frames).length, 1, String(sizes(frames)))
    assert.equal(new Set(frames.map(({ board_top }) => Math.round(board_top))).size, 1)
    // Between the last line that says something and the end of the frame around it.
    const gap = await entry.locator('.box').evaluate((box) => {
      const { bottom } = [...box.children].filter((part) => part.checkVisibility()).at(-1)!.getBoundingClientRect()
      return box.getBoundingClientRect().bottom - bottom
    })
    assert.ok(gap < 60, `${gap} at ${width}`)
  }
})

test('compact: for a player it knows, the panel is only as tall as what it shows, and grows smoothly if they want the form', async (t) => {
  const css = LOOK + HIDE
  const heights: number[] = []
  for (const compact of ['', 'compact']) {
    const { page, open, known, button } = await setup(t, { body: `<dialog><score-panel ${compact} layout="stack">${OWN}</score-panel></dialog>`, css })
    await known()
    await open()
    await page.waitForTimeout(100)
    heights.push((await place(page)).panel.height)
    if (!compact) continue
    const stop = await record(page)
    await button('Change name').click()
    await page.waitForTimeout(400)
    await button('Cancel').click()
    await page.waitForTimeout(400)
    const grown = (await stop()).map(({ height }) => height)
    assert.ok(grown.at(-1)! > grown[0]! + 10, `the form needs room: ${grown[0]} to ${grown.at(-1)}`)
    grown.forEach((height, index) => assert.ok(index === 0 || height >= grown[index - 1]! - 0.5, `it shrinks: ${grown}`))
    assert.ok(new Set(grown.map(Math.round)).size > 3, `it jumps: ${[...new Set(grown)]}`)
  }
  assert.ok(heights[1]! < heights[0]! - 60, `${heights}`)
})

test('compact: a round that can’t be on the board leaves no room for a name, and the next one does', async (t) => {
  const { page, play, open, close, entry } = await setup(t, { body: `<dialog><score-panel compact layout="stack">${OWN}</score-panel></dialog>` })
  await play({ points: 0 })
  await open()
  await has(entry, "This score isn't on the board.")
  await atRest(page)
  const gap = await entry.evaluate((element) => {
    const box = element.shadowRoot!.querySelector('.box')!
    const says = box.querySelector('[part~=result]')!
    return box.getBoundingClientRect().bottom - says.getBoundingClientRect().bottom
  })
  assert.ok(gap < 20, String(gap))
  await close()
  await page.waitForTimeout(100)
  await play({ points: 500 })
  await open()
  assert.ok(await entry.getByRole('textbox').isVisible())
})

test('compact: the round after a first name, the room that the form had is gone', async (t) => {
  const { page, play, open, close, name } = await setup(t, { body: `<dialog><score-panel compact layout="stack">${OWN}</score-panel></dialog>` })
  await play({ points: 500 })
  await open()
  await name('Ann')
  await atRest(page)
  const first = (await place(page)).panel.height
  await close()
  await page.waitForTimeout(100)
  await play({ points: 400 })
  await open()
  assert.ok((await place(page)).panel.height < first - 10)
})

test('compact: the box, Save and Skip share a line, and the label is still read out', async (t) => {
  const { page, play, input, button, entry, panel } = await setup(t, { body: `<score-panel compact>${OWN}</score-panel>`, css: LOOK })
  await play({ points: 500 })
  await atRest(page)
  assert.equal(await entry.getByRole('textbox', { name: 'Your name on the board' }).getAttribute('placeholder'), 'Your name')
  const middle = async (locator: typeof input) => { const { y, height } = (await locator.boundingBox())!; return Math.round(y + height / 2) }
  const line = [await middle(input), await middle(button('Save')), await middle(button('Skip'))]
  assert.ok(Math.max(...line) - Math.min(...line) <= 2, String(line))
  await panel.evaluate((element) => element.removeAttribute('compact'))
  await atRest(page)
  assert.ok(await middle(button('Skip')) > await middle(input) + 20, 'and it can be turned off again')
  assert.equal(await input.getAttribute('placeholder'), null)
})

test('whatever has slot="after" comes after the scores, and can have the keyboard', async (t) => {
  const own = '<h1>Game over</h1><button slot="after" id="again" autofocus>Play again</button>'
  for (const [width, layout] of [[900, 'auto'], [400, 'auto'], [900, 'stack']] as const) {
    const { page, play, focused, panel } = await setup(t, { body: `<div style="width: ${width}px"><score-panel layout="${layout}">${own}</score-panel></div>`, css: LOOK })
    await play({ points: 500 })
    await atRest(page)
    const { scores, own: content, overflows } = await place(page)
    const button = (await page.locator('#again').boundingBox())!
    assert.ok(button.y >= scores.top + scores.height, `${width} ${layout}`)
    assert.equal(scores.left > content.left, width === 900 && layout === 'auto')
    assert.equal(overflows, false)
    assert.equal(await focused(), 'again')
    await panel.evaluate((element) => element.toggleAttribute('no-scores', true))
    const title = (await page.locator('h1').boundingBox())!
    const { y } = (await page.locator('#again').boundingBox())!
    assert.ok(y >= title.y + title.height + 8 && y < title.y + title.height + 40, 'and right after the content without them')
  }
})

test('with nothing but a button after the scores, they have the rest to themselves', async (t) => {
  const { page, play, panel } = await setup(t, { body: '<score-panel>\n <button slot="after">Play again</button>\n</score-panel>', css: 'body { margin: 0 }' })
  await play({ points: 500 })
  await atRest(page)
  const { scores } = await place(page)
  assert.equal(scores.left, 0)
  assert.equal(scores.width, Math.round((await panel.boundingBox())!.width))
})

test('every piece has a part of its own, also the tab that is on and every other row', async (t) => {
  const parts = ['result', 'label', 'hint', 'player', 'head', 'selected', 'even', 'blank', 'you']
  const css = LOOK + parts.map((part, index) => `score-panel::part(${part}) { --is-${part}: ${index + 1} }`).join('')
  const { page, play, entry, board, name, rival } = await setup(t, { body: `<score-panel board="points" rows="3">${OWN}</score-panel>`, css })
  const styled = (root: typeof entry, part: string) => root.evaluate((element, part) =>
    [...element.shadowRoot!.querySelectorAll('*')].filter((one) => one.checkVisibility() && getComputedStyle(one).getPropertyValue(`--is-${part}`) &&
      !getComputedStyle(one.parentElement ?? element).getPropertyValue(`--is-${part}`)).map((one) => one.textContent!.trim()), part)
  await rival('Bo', 900)
  await play({ points: 500 })
  await atRest(page)
  assert.deepEqual(await styled(entry, 'result'), ['Nice run! Want it on the board?'])
  assert.deepEqual(await styled(entry, 'label'), ['Your name on the board'])
  assert.equal((await styled(entry, 'hint')).length, 1)
  await name('Ann')
  await atRest(page)
  assert.deepEqual(await styled(entry, 'player'), ['Playing as Ann'])
  assert.deepEqual(await styled(board, 'selected'), ['Today'])
  await board.getByRole('button', { name: 'Week' }).click()
  await has(board.locator('[aria-pressed=true]'), 'Week')
  assert.deepEqual(await styled(board, 'selected'), ['Week'])
  assert.deepEqual(await styled(board, 'you'), ['you'])
  assert.equal((await styled(board, 'head')).length, 1)
  // Two players, and room for two more rows. The striping goes on through those.
  assert.deepEqual(await board.locator('tbody tr, tfoot tr').evaluateAll((rows) => rows.map((row) => row.part.contains('even'))), [false, true, false, true])
  assert.equal(await board.locator('tfoot tr').evaluateAll((rows) => rows.filter((row) => getComputedStyle(row).getPropertyValue('--is-blank')).length), 2)
})

test('stripes can go on through the rows that nobody has taken, which can’t be seen otherwise', async (t) => {
  for (const [css, seen] of [['', 'hidden'], ['score-board::part(blank) { visibility: inherit }', 'visible']] as const) {
    const { board } = await setup(t, { body: '<score-board rows="3"></score-board>', css: `${css} score-board::part(even) { background: rgb(0, 200, 0) }` })
    await has(board, 'No scores yet')
    const rows = await board.locator('.box > .rows > table > tfoot > tr').evaluateAll((all) => all.map((row) => { // not those fading out
      const cell = getComputedStyle(row.firstElementChild!)
      return [cell.visibility, getComputedStyle(row).backgroundColor, cell.borderTopColor]
    }))
    const [none, green] = ['rgba(0, 0, 0, 0)', 'rgb(0, 200, 0)']
    assert.deepEqual(rows, [none, green, none, green].map((background) => [seen, background, none]))
  }
})

test('compact: turned on or off while it is off the page, it still counts', async (t) => {
  for (const tag of ['score-panel', 'score-entry']) {
    const { page, play, button, input } = await setup(t, { body: `<${tag}></${tag}>`, css: LOOK })
    await play({ points: 500 })
    const change = () => page.evaluate((tag) => {
      const element = document.querySelector(tag)!
      element.remove()
      element.toggleAttribute('compact')
      document.body.append(element)
    }, tag)
    await change()
    assert.ok(await button('Skip').isVisible(), tag)
    assert.equal(await input.getAttribute('placeholder'), 'Your name', tag)
    await change()
    assert.ok(await button('Skip').isVisible(), tag)
    assert.equal(await input.getAttribute('placeholder'), null, tag)
  }
})

test('a message with a frame of its own can only be seen while it says something', async (t) => {
  const { page, play, input, entry } = await setup(t, {
    body: `<score-panel>${OWN}</score-panel>`,
    css: `${LOOK} score-panel::part(result), score-panel::part(problem) { margin: 3px; padding: 4px; border: 2px solid; background: rgb(200, 0, 0); box-shadow: 0 0 2px }`
  })
  const frame = (part: string) => entry.evaluate((element, part) => {
    const all = [...element.shadowRoot!.querySelectorAll(`[part~=${part}]`)].filter((one) => getComputedStyle(one).visibility === 'visible')
    const { margin, padding, borderTopWidth, backgroundColor, boxShadow } = getComputedStyle(all[0]!)
    return [all.length, margin, padding, borderTopWidth, backgroundColor, boxShadow === 'none']
  }, part)
  const none = [1, '0px', '0px', '0px', 'rgba(0, 0, 0, 0)', true]
  const seen = [1, '3px', '4px', '2px', 'rgb(200, 0, 0)', false]
  assert.deepEqual(await frame('result'), none)
  await play({ points: 500 })
  await atRest(page)
  assert.deepEqual(await frame('result'), seen)
  assert.deepEqual(await frame('problem'), none)
  await input.fill('!')
  await input.press('Enter')
  await has(entry, 'Use 2 to 16 letters')
  assert.deepEqual(await frame('problem'), seen)
})

test('an empty place takes no room, whatever its look', async (t) => {
  const { play, panel } = await setup(t, {
    body: '<score-panel></score-panel>', css: `${LOOK} score-panel::part(content), score-panel::part(after) { display: flex; padding: 9px }`
  })
  await play({ points: 500 })
  assert.deepEqual(await panel.evaluate((element) => [...element.shadowRoot!.querySelectorAll('[part=content], [part=after]')].map((place) => getComputedStyle(place).display)), ['none', 'none'])
})

test('a stripe doesn’t blink when someone takes its row', async (t) => {
  const { page, play, name, board, rival } = await setup(t, {
    body: `<score-panel board="points" rows="3">${OWN}</score-panel>`,
    css: `${LOOK} score-panel::part(blank) { visibility: inherit } score-panel::part(even) { background: rgb(0, 200, 0) }`
  })
  await rival('Bo', 900)
  await play({ points: 500 })
  await atRest(page)
  // What covers the second row at its emptiest: 1 is a stripe that can be seen all the time.
  await board.evaluate((element) => {
    const seen: number[] = ((window as any).cover = [])
    const look = () => {
      const rows = [...element.shadowRoot!.querySelectorAll('tr[part~=even]')].filter((row) => row.getBoundingClientRect().height)
      const top = Math.min(...rows.map((row) => row.getBoundingClientRect().top))
      const see = (row: Element) => { let all = 1; for (let one: Element | null = row; one; one = one.parentElement) all *= Number(getComputedStyle(one).opacity); return getComputedStyle(row).visibility === 'visible' ? all : 0 }
      seen.push(1 - rows.filter((row) => Math.abs(row.getBoundingClientRect().top - top) < 2).reduce((left, row) => left * (1 - see(row)), 1))
      requestAnimationFrame(look)
    }
    look()
  })
  await name('Ann')
  await has(board, 'Ann')
  await page.waitForTimeout(400)
  const cover: number[] = await page.evaluate(() => (window as any).cover)
  assert.ok(cover.length > 10 && Math.min(...cover) > 0.7, `${Math.min(...cover)}`)
})

test('the frames around the form and the board can be styled apart, or together', async (t) => {
  const css = `${LOOK} score-panel::part(box) { border-top-width: 7px } score-panel::part(form-box) { border-left-width: 3px } score-panel::part(board-box) { border-left-width: 5px }`
  const { play, entry, board } = await setup(t, { body: `<score-panel>${OWN}</score-panel>`, css })
  await play({ points: 500 })
  const borders = (of: typeof entry) => of.locator('.box').evaluate((box) => { const { borderTopWidth, borderLeftWidth } = getComputedStyle(box); return [borderTopWidth, borderLeftWidth] })
  assert.deepEqual([await borders(entry), await borders(board)], [['7px', '3px'], ['7px', '5px']])
})

test('a panel that names its game works however it gets on the page', async (t) => {
  const { page, play, entry } = await setup(t, { body: '<main></main>', css: LOOK })
  await page.evaluate((OWN) => document.querySelector('main')!.insertAdjacentHTML('beforeend', `<score-panel game="demo">${OWN}</score-panel>`), OWN)
  await play({ points: 500 })
  assert.ok(await entry.getByRole('textbox').isVisible())
  await page.evaluate(() => document.querySelector('score-panel')!.remove())
})

test('a panel that is made, moved and removed by a framework keeps working', async (t) => {
  const { page, play, entry, input } = await setup(t, { body: '<div id="a"></div><div id="b"></div>', css: LOOK })
  await page.evaluate(() => {
    const panel = document.createElement('score-panel') as any
    panel.scores = (window as any).scores
    panel.innerHTML = '<button id="again">Play again</button>'
    document.getElementById('a')!.append(panel)
  })
  await play({ points: 500 })
  await input.fill('An')
  await page.evaluate(() => document.getElementById('b')!.append(document.querySelector('score-panel')!))
  assert.equal(await input.inputValue(), 'An')
  await input.fill('Ann')
  await input.press('Enter')
  await has(entry, "You're #1 today")
  await page.evaluate(() => document.querySelector('score-panel')!.remove())
  const began = Date.now()
  assert.equal((await play({ points: 900 })).status, 'saved') // nothing left to wait for
  assert.ok(Date.now() - began < 500)
})
