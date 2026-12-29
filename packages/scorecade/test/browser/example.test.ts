import { after, before, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Page } from 'playwright'
import { cells, has, type Lab, startLab } from '../helpers/browser.ts'
import { blocksIn, frontPage, readme } from '../helpers/readme.ts'

const plain = fileURLToPath(new URL('../../dist/scorecade.js', import.meta.url))
const example = new URL('../../../../examples/plain/index.html', import.meta.url).href

let lab: Lab
before(async () => {
  assert.ok(existsSync(plain), 'run "pnpm build" first')
  lab = await startLab()
})
after(() => lab?.close())

async function open(t: TestContext, address: string, { phone = false, prepare }: { phone?: boolean; prepare?: (page: Page) => Promise<unknown> } = {}) {
  const context = await lab.browser.newContext(phone ? { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true } : { viewport: { width: 1000, height: 760 } })
  context.setDefaultTimeout(5_000)
  const page = await context.newPage()
  const said: string[] = []
  page.on('pageerror', (error) => said.push(String(error)))
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && !message.location().url.endsWith('/favicon.ico') && said.push(message.text()))
  t.after(async () => {
    await context.close()
    assert.deepEqual(said, [])
  })
  await prepare?.(page)
  await page.goto(address)
  return page
}

// The example is opened straight from disk, the way people try such a file.
for (const phone of [false, true])
  test(`a whole visit to the example ${phone ? 'by touch' : 'by keyboard'}: a round, a name, and another round`, async (t) => {
    const page = await open(t, example, { phone })
    const dialog = page.locator('dialog')
    const press = async (key: string) => (phone ? page.touchscreen.tap(195, 500) : page.keyboard.press(key))
    const total = async () => Number((await page.locator('#total').innerText()).replace(/\D/g, ''))
    const round = async () => {
      for (let i = 0; i < 5; i++) {
        assert.equal(await dialog.isVisible(), false)
        await press('Space')
        await page.waitForTimeout(120)
      }
      await dialog.waitFor()
    }
    const start = page.getByRole('button', { name: 'Start' })
    if (phone) await start.tap()
    else {
      await page.waitForFunction(() => document.activeElement?.id === 'start') // by itself, soon after loading
      await page.keyboard.press('Enter')
    }
    await start.waitFor({ state: 'hidden' })
    await round()
    const first = await total()
    assert.ok(first >= 1 && first <= 500, String(first))

    const input = page.locator('score-entry').getByRole('textbox')
    await has(page.locator('score-entry'), 'Names stay on this device.')
    if (phone) await input.tap()
    else await input.focus()
    await input.fill('Ann')
    await page.keyboard.press('Enter')
    await has(page.locator('score-entry'), "You're #1 today. New best!")
    const rows = page.locator('score-board tbody tr')
    await has(rows, 'Ann')
    assert.deepEqual(await cells(rows), [['1', 'Ann you', String(first)]])

    if (phone) await page.getByRole('button', { name: 'Play again' }).tap()
    else await page.keyboard.press('Enter')
    await dialog.waitFor({ state: 'hidden' })
    await round()
    await has(page.locator('score-entry'), 'Playing as Ann')
    assert.deepEqual(await cells(rows), [['1', 'Ann you', String(Math.max(first, await total()))]])
  })

// The quick start, exactly as the README and the front page have it.

const GAME = `
  window.showResults = () => document.querySelector('dialog').showModal()
  window.points = 18450`

async function works(page: Page) {
  await page.locator('dialog score-panel').waitFor()
  await has(page.locator('score-entry'), 'Nice run! Want it on the board?')
  await page.locator('score-entry').getByRole('textbox').fill('Ann')
  await page.keyboard.press('Enter')
  await has(page.locator('score-board tbody tr'), '18,450')
}

for (const [name, text] of Object.entries({ README: readme, 'front page': frontPage })) test(`the ${name}’s quick start works as it is written`, async (t) => {
  const [html] = blocksIn('html', text)
  const [js] = blocksIn('js', text)
  const page = await open(t, lab.page(`<!doctype html><title>Game</title>${html}
    <script type="importmap">{ "imports": { "scorecade": "/scorecade.js" } }</script>
    <script>${GAME}</script><script type="module">${js}</script>`))
  await works(page)
})

test('so does its version without a build step', async (t) => {
  const [html, script] = blocksIn('html', readme)
  const address = /src="(https:[^"]+)"/.exec(script!)![1]!
  const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  assert.equal(address, `https://cdn.jsdelivr.net/npm/scorecade@${version}/dist/scorecade.js`)
  const page = await open(t, lab.page(`<!doctype html><title>Game</title>${html}<script>${GAME}</script>
    ${script!.replace('…', 'let run = scores.start()\n run.finish({ score: points }).then(showResults)')}`), {
    prepare: (page) => page.route(address, (route) => route.fulfill({ contentType: 'text/javascript', body: readFileSync(plain) }))
  })
  await works(page)
})
