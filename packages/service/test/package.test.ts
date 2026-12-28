import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { migrate, workerOptions } from './helpers/d1.ts'
import { readme } from './helpers/docs.ts'

const run = promisify(execFile)
const root = fileURLToPath(new URL('..', import.meta.url))
const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc')
const EXPORTS = {
  '.': ['LIMITS', 'createService'], './node': ['nodeHandler'], './sqlite': ['MIGRATIONS', 'SQLITE', 'sqliteStore'],
  './sql': ['sqlStore'], './mod': ['moderate'], './testing': ['storeTests']
}

let project = '' // an empty project with the packed package installed in it
before(async () => {
  await run(process.execPath, ['scripts/build.mjs'], { cwd: root })
  project = await realpath(await mkdtemp(join(tmpdir(), 'scorecade-service-')))
  const pack = async (folder: string) =>
    (await run('npm', ['pack', '--ignore-scripts', '--silent', '--pack-destination', project], { cwd: folder })).stdout.trim()
  // The word filter comes from this repository's own copy, so that the test needs no network.
  const files = await Promise.all([pack(root), pack(await realpath(join(root, 'node_modules/obscenity')))])
  await writeFile(join(project, 'package.json'), '{ "name": "my-scores", "private": true, "type": "module" }')
  await run('npm', ['install', '--offline', '--no-audit', '--no-fund', '--ignore-scripts', ...files.map((file) => `./${file}`)], { cwd: project })
})
after(() => project && rm(project, { recursive: true }))

test('what gets installed is only what is needed, and each part can be imported', async () => {
  const installed = join(project, 'node_modules/@scorecade/service')
  assert.deepEqual((await readdir(installed)).sort(), ['LICENSE', 'README.md', 'dist', 'package.json'])
  assert.deepEqual((await readdir(join(project, 'node_modules'))).filter((name) => !name.startsWith('.')).sort(), ['@scorecade', 'obscenity'])
  const { stdout, stderr } = await run(process.execPath, ['--input-type=module', '-e', `
    const names = {}
    for (const path of ${JSON.stringify(Object.keys(EXPORTS))}) names[path] = Object.keys(await import('@scorecade/service' + path.slice(1))).sort()
    console.log(JSON.stringify(names))`], { cwd: project })
  assert.deepEqual([JSON.parse(stdout), stderr], [EXPORTS, ''])
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).exports), [...Object.keys(EXPORTS), './package.json'])
})

test('nothing in it belongs to one platform', async () => {
  const files = (await readdir(join(root, 'dist'))).filter((name) => name.endsWith('.js'))
  let found = 0
  for (const file of files) {
    const code = await readFile(join(root, 'dist', file), 'utf8')
    const imported = [...code.matchAll(/(?:^import |^\} from |^(?:import|export) [^"\n]* from |\bimport\()"([^"]+)"/gm)].map((match) => match[1]!).filter((name) => !name.startsWith('./'))
    assert.deepEqual(imported.filter((name) => name !== 'obscenity'), [], file)
    found += imported.length
    assert.doesNotMatch(code, /\b(process|Buffer|Bun|Deno|require|__dirname)\b(?=[.(])/, file)
  }
  assert.equal(found, 1, 'the word filter')
})

// Platforms

const say = (command: string, words: string[]) =>
  run(command, words, { cwd: root }).then(({ stdout }) => stdout.trim(), (error) => assert.fail(`${error.stderr || error.stdout || error}`))
const PASS = /^\d+ store tests and a visit pass$/

test('it works on Node.js', async () => assert.match(await say(process.execPath, ['--no-warnings', 'test/platforms/sqlite.mjs']), PASS))

for (const [name, command, words] of [['Bun', 'bun', ['run']], ['Deno', 'deno', ['run', '--allow-read', '--allow-env']]] as const)
  test(`it works on ${name}`, async (t) => {
    const found = await run(command, ['--version']).then(() => true, () => false)
    if (!found && !process.env.CI) return t.skip(`${name} isn’t on this computer`)
    assert.match(await say(command, [...words, 'test/platforms/sqlite.mjs']), PASS)
  })

test('it works in Cloudflare’s runtime, with the README’s way to connect D1', async (t) => {
  const d1 = readme.blocksIn('js').find((code) => code.includes('d1Store = '))!
  const { outputFiles } = await build({
    absWorkingDir: root, entryPoints: ['test/platforms/worker.mjs'], bundle: true, format: 'esm', target: 'es2022', write: false,
    plugins: [{
      name: 'readme',
      setup({ onResolve, onLoad }) {
        onResolve({ filter: /^d1-store$/ }, () => ({ path: 'd1-store', namespace: 'readme' }))
        onResolve({ filter: /^@scorecade\/service\// }, ({ path }) => ({ path: join(root, 'dist', `${path.split('/').at(-1)}.js`) }))
        onLoad({ filter: /./, namespace: 'readme' }, () => ({ contents: d1, resolveDir: root }))
      }
    }]
  })
  const miniflare = new Miniflare(workerOptions(outputFiles[0]!.text, { DB: { type: 'd1', id: 'test' } }))
  t.after(() => miniflare.dispose())
  await migrate(await miniflare.getD1Database('DB'))
  const response = await miniflare.dispatchFetch('http://localhost/')
  assert.match(await response.text(), PASS)
})

// The README

const check = (files: string[], ...ways: string[]) =>
  run(process.execPath, [tsc, '--noEmit', '--strict', '--target', 'es2022', '--types', '', ...ways, ...files], { cwd: project })
    .catch(({ stdout }) => assert.fail(`${ways.join(' ')}:\n${stdout}`))

const SERVER = `
import { createService, type Limiter, type ServiceConfig, type Store } from '@scorecade/service'
import { nodeHandler } from '@scorecade/service/node'
import { type OpenDatabase, sqliteStore } from '@scorecade/service/sqlite'
import { type SqlDatabase, sqlStore } from '@scorecade/service/sql'
import { moderate } from '@scorecade/service/mod'
import { storeTests } from '@scorecade/service/testing'

declare const open: OpenDatabase
declare const other: SqlDatabase
const config: ServiceConfig = {
  sites: ['https://ann.github.io'],
  games: { race: { boards: { score: { name: 'High score' }, lap: { name: 'Lap', format: 'time' } }, limits: { score: { max: 5 } } } },
  allowName: async (name) => name !== 'Bob'
}
const limiter: Limiter = ({ name, key, limit }) => name.length + key.length < limit
const stores: Store[] = [sqliteStore(open), sqlStore(other)]
const service = createService({ config, limiter, store: stores[0]!, secret: 'x'.repeat(32), now: () => 0 })
const response: Response = await service.fetch(new Request('https://x.example'), { address: '2001:db8::1', waitUntil: (work) => void work })
const code: number = await moderate(['recent'], { config, store: stores[1]!, confirm: () => true, print: (what) => void what })
for (const { name, run } of storeTests) await run(stores[name.length + code + response.status]!)
export const listener = nodeHandler(service, { address: ({ headers }) => headers['x-real-ip'] })

// @ts-expect-error: a game needs boards
createService({ config: { sites: [], games: { race: {} } }, store: stores[0]!, secret: 'x' })
// @ts-expect-error: a service needs a store
createService({ config, secret: 'x' })
`

test('its types work in a strict TypeScript project, with either way of finding modules', async () => {
  await writeFile(join(project, 'server.ts'), SERVER)
  await Promise.all([
    check(['server.ts'], '--lib', 'es2022,dom', '--module', 'esnext', '--moduleResolution', 'bundler'),
    check(['server.ts'], '--lib', 'es2022,dom', '--module', 'nodenext', '--moduleResolution', 'nodenext')
  ])
})

// What the README's examples take for granted, besides Node.js.
const AROUND = `
declare const config: import('@scorecade/service').ServiceConfig
declare const secret: string
declare const store: import('@scorecade/service').Store
declare const service: import('@scorecade/service').Service
declare const nodeHandler: typeof import('@scorecade/service/node').nodeHandler
declare const createServer: typeof import('node:http').createServer
declare const createService: typeof import('@scorecade/service').createService
declare const counter: { add(key: string, seconds: number): Promise<number> }
declare const app: { use(path: string, listener: (request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse) => void): void }
declare const Bun: { serve(options: { port: number; fetch(request: Request, server: { requestIP(request: Request): { address: string } | null }): Promise<Response> }): void }
declare const Deno: { serve(options: { port: number }, handler: (request: Request, info: { remoteAddr: { hostname: string } }) => Promise<Response>): void }
declare function confirm(question: string): Promise<boolean>
`

test('every example in the README has the right types', async () => {
  const folder = join(project, 'readme')
  await mkdir(folder, { recursive: true })
  const blocks = readme.blocksIn('js').filter((code) => !code.includes("from 'scorecade'")) // that one is checked in the other package
  assert.ok(blocks.length >= 9, String(blocks.length))
  await writeFile(join(folder, 'around.d.ts'), AROUND)
  await writeFile(join(folder, 'my-store.js'), "/** @returns {import('@scorecade/service').Store} */\nexport const myStore = () => { throw new Error() }\n")
  const files = blocks.map((code, index) => ({ path: `readme/${index}.js`, code: `${code.replace('(db) =>', '(/** @type {any} */ db) =>')}\nexport {}\n` }))
  await Promise.all(files.map(({ path, code }) => writeFile(join(project, path), code)))
  await check(['readme/around.d.ts', ...files.map(({ path }) => path)], '--allowJs', '--checkJs', '--lib', 'es2022,dom', '--module', 'esnext', '--moduleResolution', 'bundler',
    '--typeRoots', join(root, 'node_modules/@types'), '--types', 'node', '--noImplicitAny', 'false')
})

test('the README’s quick start runs as it is written', async (t) => {
  const port = await new Promise<number>((resolve) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })
  const [code] = readme.blocksIn('js')
  assert.ok(code!.includes('listen(8787)'))
  await writeFile(join(project, 'server.mjs'), code!.replace('8787', String(port)))
  const [, start] = readme.blocksIn('bash')
  assert.match(start!, /^echo "SCORES_SECRET=\$\(openssl rand -hex 32\)" >> \.env\nnode --env-file=\.env server\.mjs --dev\n$/)
  await writeFile(join(project, '.env'), `SCORES_SECRET=${'5'.repeat(64)}\n`)
  const child = spawn(process.execPath, ['--no-warnings', '--env-file=.env', 'server.mjs', '--dev'], { cwd: project, stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => { child.kill() })
  let said = ''
  child.stdout.on('data', (chunk) => { said += chunk })
  child.stderr.on('data', (chunk) => { said += chunk })
  const board = async () => fetch(`http://127.0.0.1:${port}/v1/boards/ann-space-race/score`, { headers: { origin: 'http://localhost:5173' } }).catch(() => null)
  let response = await board()
  for (let i = 0; i < 100 && !response; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50))
    response = await board()
  }
  assert.equal(response?.status, 200, said)
  assert.equal(response!.headers.get('access-control-allow-origin'), 'http://localhost:5173')
  assert.deepEqual((await response!.json()).rows, [])
  assert.equal(said, '')
})
