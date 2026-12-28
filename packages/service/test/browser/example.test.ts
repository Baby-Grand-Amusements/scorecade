import { after, before, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import type { Browser, Page } from 'playwright'
import { cells, has, type Lab, refused, startLab } from '../../../scorecade/test/helpers/browser.ts'

const path = (name: string) => fileURLToPath(new URL(`../../../../${name}`, import.meta.url))
const freePort = () => new Promise<number>((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number }
    probe.close(() => resolve(port))
  })
})

// examples/node as anyone would start it, with a database of its own.
async function startServer(folder: string, port: number, ...words: string[]) {
  const child = spawn(process.execPath, ['--no-warnings', path('examples/node/server.mjs'), ...words], {
    cwd: folder, env: { ...process.env, PORT: String(port), SCORES_SECRET: '5'.repeat(64) }, stdio: ['ignore', 'pipe', 'inherit']
  })
  await new Promise<void>((resolve, reject) => {
    child.stdout!.on('data', (chunk) => String(chunk).includes(`http://localhost:${port}`) && resolve())
    child.on('exit', () => reject(new Error('the example server stopped')))
  })
  return child
}
const stop = (child: ChildProcess) => new Promise<void>((resolve) => {
  if (child.exitCode !== null || child.signalCode !== null) return resolve()
  child.once('exit', () => resolve())
  child.kill()
})

let lab: Lab
let library = ''
let example = ''
before(async () => {
  const [started, html, { outputFiles }] = await Promise.all([
    startLab(), readFile(path('examples/plain/index.html'), 'utf8'),
    build({
      stdin: { contents: `import { createScores, ScoreError } from './src/index.ts'\nglobalThis.Scorecade = { createScores, ScoreError }`, resolveDir: path('packages/scorecade') },
      bundle: true, format: 'iife', target: 'es2022', write: false
    })
  ])
  ;[lab, example, library] = [started, html, outputFiles[0]!.text]
})
after(() => lab?.close())

async function world(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'scorecade-example-'))
  const port = await freePort()
  t.after(() => rm(folder, { recursive: true }))
  // The example with one line added.
  const game = "game: 'dead-centre',"
  assert.ok(example.includes(game))
  const address = lab.page(example.replace(game, `${game} url: 'http://localhost:${port}',`))
  return {
    folder, port,
    async visit(browser: Browser = lab.browser) {
      const context = await browser.newContext({ viewport: { width: 1000, height: 760 } })
      t.after(() => context.close())
      context.setDefaultTimeout(5_000)
      const page = await context.newPage()
      const said: string[] = []
      page.on('pageerror', (error) => said.push(String(error)))
      page.on('console', (message) => ['error', 'warning'].includes(message.type()) && !message.location().url.endsWith('/favicon.ico') && said.push(message.text()))
      await page.route('**/scorecade.js', (route) => route.fulfill({ contentType: 'text/javascript', body: library }))
      await page.goto(address)
      return { page, said }
    }
  }
}

async function round(page: Page) {
  const dialog = page.locator('dialog')
  const start = page.getByRole('button', { name: await dialog.isVisible() ? 'Play again' : 'Start' })
  await start.click()
  await dialog.waitFor({ state: 'hidden' })
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Space')
    await page.waitForTimeout(130)
  }
  await dialog.waitFor()
  return Number((await page.locator('#total').innerText()).replace(/\D/g, ''))
}
const entry = (page: Page) => page.locator('score-entry')
const rows = (page: Page) => page.locator('score-board tbody tr')
async function choose(page: Page, name: string) {
  await entry(page).getByRole('textbox').fill(name)
  await page.keyboard.press('Enter')
}

test('one line in the example shares its scores between browsers', async (t) => {
  const { folder, port, visit } = await world(t)
  const server = await startServer(folder, port, '--dev')
  t.after(() => stop(server))
  const [ann, bob] = [await visit(), await visit()]

  const first = await round(ann.page)
  await has(entry(ann.page), 'Nice run! Want it on the board?')
  assert.doesNotMatch(await entry(ann.page).innerText(), /stay on this device/)
  await choose(ann.page, 'shit')
  await refused(entry(ann.page), 'Try a different name.')
  await choose(ann.page, 'Ann')
  await has(entry(ann.page), "You're #1 today. New best!")
  await has(rows(ann.page), 'Ann')
  assert.deepEqual(await cells(rows(ann.page)), [['1', 'Ann you', String(first)]])

  const second = await round(bob.page)
  await choose(bob.page, 'Bob')
  await has(rows(bob.page), 'Bob')
  const wanted = [['Ann', first], ['Bob you', second]].sort((a, b) => Number(b[1]) - Number(a[1])).map(([name, value], index) => [String(index + 1), name, String(value)])
  assert.deepEqual(await cells(rows(bob.page)), wanted)
  // The browser itself notes the refused name.
  assert.deepEqual([ann.said.map((text) => /status of 422/.test(text)), bob.said], [[true], []])
})

test('with the server stopped the game plays as before, and the run goes out once it is back', async (t) => {
  const { folder, port, visit } = await world(t)
  let server = await startServer(folder, port, '--dev')
  t.after(() => stop(server))
  const { page, said } = await visit()
  await round(page)
  await choose(page, 'Ann')
  await has(rows(page), 'Ann')
  assert.deepEqual(said, [])

  // Stopped during a round, so there is proof of when it began.
  await page.getByRole('button', { name: 'Play again' }).click()
  await page.locator('dialog').waitFor({ state: 'hidden' })
  await page.waitForTimeout(600)
  await stop(server)
  for (let i = 0; i < 5; i++) await page.keyboard.press('Space')
  await page.locator('dialog').waitFor()
  await has(entry(page), 'Saved on this device. It will be sent later.')
  const pending = () => page.evaluate(() => Object.keys(localStorage).filter((name) => name.includes(':pending:')).length)
  assert.equal(await pending(), 1)
  // And a whole round without it.
  await round(page)
  assert.ok(said.some((text) => /can't be used from here\. If it is running, and has https if this page does, add "http:\/\/127\.0\.0\.1:\d+" to sites in its settings\./.test(text)), said.join('\n'))

  server = await startServer(folder, port, '--dev')
  await page.reload()
  await page.waitForFunction(() => !Object.keys(localStorage).some((name) => name.includes(':pending:')))
  await round(page)
  await has(rows(page), 'Ann')
})

test('a page that isn’t in the settings is told what to add, and still plays', async (t) => {
  const { folder, port, visit } = await world(t)
  const server = await startServer(folder, port) // without --dev
  t.after(() => stop(server))
  const { page, said } = await visit()
  await round(page)
  await page.locator('dialog').waitFor()
  const { origin } = new URL(page.url())
  assert.ok(said.some((text) => text.includes(`http://localhost:${port} can't be used from here. If it is running, and has https if this page does, add "${origin}" to sites in its settings.`)), said.join('\n'))
})
