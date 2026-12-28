import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { type Browser, chromium, firefox, type Locator, type Page, webkit } from 'playwright'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Playwright's own Chromium if it is installed, otherwise the Chrome on this computer.
// BROWSER=webkit runs Safari's engine instead, and BROWSER=firefox Firefox's. BROWSER_PATH: another copy of it.
export function launch(): Promise<Browser> {
  const { BROWSER, BROWSER_PATH } = process.env
  if (BROWSER === 'webkit' || BROWSER === 'firefox')
    return (BROWSER === 'webkit' ? webkit : firefox).launch(BROWSER_PATH ? { executablePath: BROWSER_PATH } : {})
  return chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' })
}

const bundle = async (path: string) => {
  const { outputFiles } = await build({ entryPoints: [here(path)], bundle: true, format: 'esm', target: 'es2022', write: false, sourcemap: 'inline' })
  return outputFiles[0]!.text
}

export type Lab = Awaited<ReturnType<typeof startLab>>

// A browser and a small server for pages that a test writes itself.
export async function startLab() {
  const [browser, scorecade, lab] = await Promise.all([launch(), bundle('../../src/index.ts'), bundle('./lab.ts')])
  const pages: string[] = []
  const server = createServer(({ url = '' }, response) => {
    const send = (type: string, text: string) => response.writeHead(200, { 'content-type': `${type}; charset=utf-8` }).end(text)
    if (url === '/scorecade.js') return send('text/javascript', scorecade)
    if (url === '/lab.js') return send('text/javascript', lab)
    const page = pages[Number(url.slice(1).split('?')[0])]
    return page === undefined ? response.writeHead(404).end() : send('text/html', page)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    browser,
    page: (html: string) => `http://127.0.0.1:${port}/${pages.push(html) - 1}`,
    close: async () => {
      await browser.close()
      server.closeAllConnections()
      server.close()
    }
  }
}

export const BOARDS = `{
  points: { name: 'Points' }, time: { name: 'Fastest lap', format: 'time' }, count: { name: 'Rounds', format: 'count', unit: 'cleared' }
}`

interface PageOptions {
  body: string
  css?: string
  /** What goes into createScores besides the game and its storage. */
  options?: string
  storage?: string
  /** Runs instead of the usual setup. */
  script?: string
  viewport?: { width: number; height: number }
  /** A touch screen. */
  phone?: boolean
  /** Messages in the console that the test expects. */
  expected?: RegExp
}

// A page with a game on it. window.scores, window.lab (the server) and window.play(values) are for the test.
export async function openPage(t: TestContext, { browser, page: serve }: Lab, {
  body, css = '', options = `boards: ${BOARDS}`, storage = 'lab.storage', viewport = { width: 900, height: 900 }, phone = false, expected, script = `
    window.scores = createScores({ game: 'demo', storage: ${storage}, ${options} })`
}: PageOptions) {
  const address = serve(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Test</title><style>${css}</style>
    <script>addEventListener('error', ({ message }) => console.error('window error:', message))</script>
    <body>${body}</body><script type="module">
    import { createScores } from '/scorecade.js'
    import { remote } from '/lab.js'
    const lab = window.lab = remote()
    window.createScores = createScores
    ${script}
    window.play = (values) => window.scores.start().finish(values)
    window.ready = true</script></html>`)
  const context = await browser.newContext({ viewport, ...(phone && { isMobile: true, hasTouch: true }) })
  context.setDefaultTimeout(5_000)
  const said: string[] = []
  t.after(async () => {
    await context.close()
    assert.deepEqual(said.filter((text) => !expected?.test(text)), [])
  })
  const open = async () => {
    const page = await context.newPage()
    page.on('pageerror', (error) => said.push(String(error)))
    page.on('console', (message) => ['error', 'warning'].includes(message.type()) && !message.location().url.endsWith('/favicon.ico') && said.push(message.text()))
    await page.goto(address)
    await page.waitForFunction('window.ready')
    return page
  }
  const page = await open()
  const entry = page.locator('score-entry').first()
  const board = page.locator('score-board').first()
  const input = entry.getByRole('textbox')
  const button = (name: string) => entry.getByRole('button', { name, exact: true })
  return {
    page, open, entry, board, input, button, said,
    status: entry.getByRole('status').first(),
    rows: board.locator('tbody tr'),
    play: (values: Record<string, number>, on = page): Promise<any> => on.evaluate((values) => (window as any).play(values), values),
    /** Changes the server: { delay }, { down } or { fail }. */
    serverIs: (changes: { delay?: number; down?: boolean; fail?: string }) => page.evaluate((changes) => void Object.assign((window as any).lab, changes), changes),
    asked: (text: string): Promise<number> => page.evaluate((text) => (window as any).lab.count(text), text),
    rival: (name: string, value: number, board = 'points', daysAgo = 0) =>
      page.evaluate(([name, value, board, daysAgo]) => (window as any).lab.rival(name, value, (window as any).scores.boards[board!], daysAgo), [name, value, board, daysAgo] as const),
    async name(name: string) {
      await input.fill(name)
      await button('Save').click()
      await input.waitFor({ state: 'hidden' })
    }
  }
}

export const has = (locator: Locator, text: string) => locator.filter({ hasText: text }).first().waitFor()
// The form always holds a hidden copy of whatever it may say about a name, so only the message itself counts.
export const refused = (entry: Locator, text: string) => has(entry.locator('#problem'), text)
// The form slides in when a round is over, and a slow computer needs longer for it than any fixed wait.
export async function atRest(page: Page) {
  await page.waitForTimeout(200)
  await page.waitForFunction(() => {
    const panel = document.querySelector('score-panel')!.shadowRoot!
    return [panel, ...[...panel.querySelectorAll('score-entry, score-board')].map((element) => element.shadowRoot!)]
      .every((root) => root.getAnimations().every(({ playState }) => playState !== 'running'))
  })
}
export const cells = (rows: Locator) =>
  rows.evaluateAll((all) => all.map((row) => [...(row as HTMLTableRowElement).cells].map((cell) => cell.innerText.trim())))

// Records whatever reaches the page the way most games listen for input.
export const listen = (page: Page) =>
  page.evaluate(() => {
    const heard: string[] = ((window as any).heard = [])
    for (const type of ['keydown', 'keyup', 'keypress', 'pointerdown', 'mousedown', 'touchstart', 'click'])
      for (const target of [window, document]) target.addEventListener(type, (event) => heard.push(`${type} ${(event as KeyboardEvent).key ?? ''}`))
  })
export const heard = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).heard.splice(0))

export interface Frame {
  at: number
  height: number
  rows: string
  shown: number
  message: string
  messageShown: number
}

// Notes what is on screen in every frame, until the returned function is called.
export async function film(page: Page, selector: string): Promise<() => Promise<Frame[]>> {
  await page.waitForTimeout(250) // whatever came before has faded
  await page.evaluate((selector) => {
    const seen: unknown[] = ((window as any).film = [])
    const began = performance.now()
    const opacity = (element: Element | null): number => (element ? Number(getComputedStyle(element).opacity) * opacity(element.parentElement) : 1)
    const frame = () => {
      if ((window as any).film !== seen) return
      const root = document.querySelector(selector)?.shadowRoot
      const box = root?.querySelector('.box')
      if (root && box) {
        const table = root.querySelector('table')
        const message = [...root.querySelectorAll('p')].find((p) => p.checkVisibility() && p.textContent)
        seen.push({
          at: performance.now() - began,
          height: box.getBoundingClientRect().height,
          rows: table ? [...table.tBodies[0]!.rows].map((row) => row.cells[1]!.textContent).join() : '',
          shown: table ? opacity(table.parentElement) : 1,
          message: message?.textContent ?? '',
          messageShown: message ? opacity(message) : 0
        })
      }
      requestAnimationFrame(frame)
    }
    frame()
  }, selector)
  return () => page.evaluate(() => {
    const seen = (window as any).film
    ;(window as any).film = null
    return seen
  })
}
export const spread = (frames: { height: number }[]) =>
  Math.max(...frames.map(({ height }) => height)) - Math.min(...frames.map(({ height }) => height))
