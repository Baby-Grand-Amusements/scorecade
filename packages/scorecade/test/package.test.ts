import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import vm from 'node:vm'
import { gzipSync } from 'node:zlib'
import { TEXT } from '../src/text.ts'
import { blocksIn, docs } from './helpers/readme.ts'

const run = promisify(execFile)
const root = fileURLToPath(new URL('..', import.meta.url))
const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc')

let project = '' // an empty project with the packed package installed in it
let plain = ''
before(async () => {
  await run(process.execPath, ['scripts/build.mjs'], { cwd: root })
  plain = await readFile(join(root, 'dist/scorecade.js'), 'utf8')
  project = await mkdtemp(join(tmpdir(), 'scorecade-'))
  const { stdout } = await run('npm', ['pack', '--ignore-scripts', '--silent', '--pack-destination', project], { cwd: root })
  await writeFile(join(project, 'package.json'), '{ "name": "a-game", "private": true, "type": "module" }')
  await run('npm', ['install', '--offline', '--no-audit', '--no-fund', '--ignore-scripts', `./${stdout.trim()}`], { cwd: project })
})
after(() => project && rm(project, { recursive: true }))

test('the plain script defines Scorecade, with everything the package exports', async () => {
  const context = vm.createContext({ EventTarget, Event, setTimeout, clearTimeout, crypto, console })
  vm.runInContext(plain, context)
  const names = Object.keys(await import(join(root, 'dist/index.js'))).sort()
  assert.deepEqual(names, ['ScoreError', 'createScores'])
  assert.deepEqual(Object.keys(context.Scorecade).sort(), names)
  const scores = context.Scorecade.createScores({ game: 'demo', boards: { lap: { name: 'Lap', format: 'time' } } })
  assert.equal(scores.format('lap', 93_400), '1:33.40')
})

test('the plain script has nothing that a game’s own build would mistake for a marker', () => {
  assert.doesNotMatch(plain, /<\/script/i)
  assert.doesNotMatch(plain, /@@\w+@@/)
  assert.doesNotMatch(plain, /__\w+__/)
})

test('the plain script is at most 18 KB gzipped, and both builds name the version and license', async () => {
  const size = gzipSync(plain).length
  assert.ok(size <= 18 * 1024, `${size} bytes`)
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  for (const script of [plain, await readFile(join(root, 'dist/index.js'), 'utf8')])
    assert.ok(script.startsWith(`/*! scorecade ${version} | MIT`), script.slice(0, 60))
})

test('nothing is sent anywhere unless the game gives an address', async () => {
  for (const script of [plain, await readFile(join(root, 'dist/index.js'), 'utf8')]) {
    // Only the example in an error message.
    assert.deepEqual([...new Set(script.match(/https?:\/\/[\w.-]+/g))], ['https://scores.example.com'])
    assert.doesNotMatch(script, /XMLHttpRequest|sendBeacon|WebSocket|EventSource/)
  }
  const asked: string[] = []
  const context = vm.createContext({
    EventTarget, Event, setTimeout, clearTimeout, crypto, console, URL, AbortSignal,
    fetch: async (url: string) => { asked.push(url); throw new TypeError('Failed to fetch') }
  })
  vm.runInContext(plain, context)
  const visit = async (options: object) => {
    const scores = context.Scorecade.createScores({ boards: { score: { name: 'High score' } }, ...options })
    await scores.setName('Ann')
    await scores.start().finish({ score: 5 })
    await scores.top('score')
    await scores.forgetPlayer()
  }
  await visit({ game: 'at-home' })
  assert.equal(asked.length, 0)
  context.console = { warn() {} }
  await visit({ game: 'shared', url: 'https://scores.test/api' })
  assert.ok(asked.length > 0 && asked.every((url) => url.startsWith('https://scores.test/api/v1/')), asked.join())
})

test('what gets installed is only what is needed, with no dependencies', async () => {
  const installed = join(project, 'node_modules/scorecade')
  assert.deepEqual((await readdir(installed)).sort(), ['LICENSE', 'README.md', 'dist', 'package.json', 'themes'])
  assert.deepEqual((await readdir(join(installed, 'themes'))).sort(), ['neon.css', 'pixel.css', 'plain.css'])
  assert.deepEqual((await readdir(join(project, 'node_modules'))).filter((name) => !name.startsWith('.')), ['scorecade'])
})

test('importing it on a server does nothing and doesn’t fail', async () => {
  const { stdout, stderr } = await run(process.execPath, ['-e', `
    const before = Object.keys(globalThis).length
    const { createScores } = await import('scorecade')
    console.log(typeof createScores, Object.keys(globalThis).length - before)`, '--input-type=module'], { cwd: project })
  assert.deepEqual([stdout.trim(), stderr], ['function 0', ''])
})

const GAME = `
import { createScores, ScoreError, type RunResult, type ScoreStorage } from 'scorecade'

const storage: ScoreStorage = {
  async save({ game, run, player, scores, boards }) {
    if (scores.score! > 1_000_000) throw new ScoreError('refused')
    const text: string = game + run.id + player.key + boards.score!.better
    return { boards: { score: { today: text.length, newBest: true } } }
  },
  top: ({ board, period, limit }) => [{ id: board.id, name: period, value: limit }]
}
const scores = createScores({
  game: 'my-game',
  boards: { score: { name: 'High score' }, lap: { name: 'Fastest lap', format: 'time', better: 'low', min: 1_000 } },
  storage,
  text: { empty: 'Nobody yet' }
})
const result: RunResult = await scores.start().finish({ score: 18_450 })
if (result.status === 'saved') console.log(result.boards.score?.today?.toFixed())
if (result.status === 'kept') console.log(result.reason satisfies string)
const stop: () => void = scores.watch('score', { period: 'week' }, ({ rows, me }) => console.log(rows[0]?.name, me?.rank))
stop()

const panel = document.querySelector('score-panel')!
panel.scores = scores
document.createElement('score-board').scores?.best('score')

// @ts-expect-error: a board needs a name
createScores({ game: 'my-game', boards: { score: {} } })
// @ts-expect-error: not a period
scores.top('score', { period: 'month' })
`

const check = (files: string[], ...ways: string[]) =>
  run(process.execPath, [tsc, '--noEmit', '--strict', '--target', 'es2022', '--lib', 'es2022,dom,dom.iterable', '--types', '', ...ways, ...files], { cwd: project })
    .catch(({ stdout }) => assert.fail(`${ways.join(' ')}:\n${stdout}`))

test('its types work in a strict TypeScript project, with either way of finding modules', async () => {
  await mkdir(join(project, 'src'), { recursive: true })
  await writeFile(join(project, 'src/game.ts'), GAME)
  await Promise.all([
    check(['src/game.ts'], '--module', 'esnext', '--moduleResolution', 'bundler'),
    check(['src/game.ts'], '--module', 'nodenext', '--moduleResolution', 'nodenext')
  ])
})

// What the examples in the README and the guides take for granted.
const AROUND = `
declare const scores: import('scorecade').Scores
declare const run: import('scorecade').Run
declare const points: number
declare const boards: Record<string, import('scorecade').BoardOptions>
declare function showResults(): void
declare function draw(): void
declare const over: boolean
declare const panel: HTMLElement
declare function drawRows(rows: import('scorecade').BoardRow[]): void
`

test('every example in the README and the guides has the right types', async () => {
  const folder = join(project, 'readme')
  await mkdir(folder, { recursive: true })
  const files = blocksIn('js').map((code, index) => ({ path: `readme/${index}.js`, code: `${code}\nexport {}\n` }))
  assert.ok(files.length >= 5)
  await writeFile(join(folder, 'around.d.ts'), AROUND)
  await Promise.all(files.map(({ path, code }) => writeFile(join(project, path), code)))
  await check(['readme/around.d.ts', ...files.map(({ path }) => path)], '--allowJs', '--checkJs', '--module', 'esnext', '--moduleResolution', 'bundler')
})

test('the guides list every variable, part and setting there is, and nothing that isn’t', async () => {
  const code = await readFile(join(root, 'dist/index.js'), 'utf8')
  const listed = (pattern: RegExp, text: string) => [...new Set([...text.matchAll(pattern)].map((match) => match[1]!))].sort()
  assert.deepEqual(listed(/(--score-[a-z-]+)/g, docs), listed(/var\((--score-[a-z-]+)/g, code))
  assert.deepEqual(listed(/(--score-[a-z-]+)/g, await readFile(join(root, 'themes/plain.css'), 'utf8')), listed(/var\((--score-[a-z-]+)/g, code))
  const parts = listed(/part: "([a-z ]+)"/g, code).flatMap((names) => names.split(' '))
  const section = /^#+ Parts\n(.*?)\n#/ms.exec(docs)![1]!
  const renamed = [...code.matchAll(/box: ([a-z-]+)/g)].map((match) => match[1]!)
  assert.deepEqual(listed(/`([a-z][a-z-]*)`/g, section), [...new Set([...parts, ...renamed, 'row', 'even', 'me', 'blank', 'selected'])].sort())
  for (const key of listed(/text\.(\w+)/g, docs)) assert.ok(key in TEXT, key)
  const words = blocksIn('text').flatMap((block) => [...block.matchAll(/^(\w+): +(.+)$/gm)].map(([, key, usual]) => [key, usual]))
  assert.deepEqual(Object.fromEntries(words), TEXT)
})

test('the themes and the plain script can be reached by their own addresses', async () => {
  const from = createRequire(join(project, 'package.json'))
  for (const path of ['scorecade/themes/plain.css', 'scorecade/themes/neon.css', 'scorecade/themes/pixel.css', 'scorecade/dist/scorecade.js'])
    assert.ok(from.resolve(path).startsWith(await import('node:fs/promises').then(({ realpath }) => realpath(project))), path)
})
