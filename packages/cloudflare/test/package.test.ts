import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { freePort } from './helpers/port.ts'
import { root } from './helpers/runtime.ts'

const run = promisify(execFile)
const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc')
const read = async (path: string) => readFile(join(root, path), 'utf8')
const blocks = (text: string, language: string) => [...text.matchAll(/^```(\w+)\n(.*?)^```/gms)].filter((block) => block[1] === language).map((block) => block[2]!)
const service = join(root, '../service')

let folder = ''
let scores = '' // what init made, with the packed packages installed in it
let installed = ''
const cli = (...words: string[]) => run(process.execPath, [join(installed, 'dist/cli.js'), ...words], { cwd: scores })

before(async () => {
  // "pnpm test" builds both packages first. Building one here would take its files away from the tests that run meanwhile.
  folder = await realpath(await mkdtemp(join(tmpdir(), 'scorecade-cloudflare-')))
  scores = join(folder, 'scores')
  installed = join(scores, 'node_modules/@scorecade/cloudflare')
  // Both as they would come from npm. What they depend on is this repository's own copy, so no network is needed.
  async function install(from: string, dependencies: string[]) {
    const { name, version } = JSON.parse(await readFile(join(from, 'package.json'), 'utf8'))
    await run('pnpm', ['pack', '--pack-destination', folder], { cwd: from })
    const to = join(scores, 'node_modules', name)
    await mkdir(join(to, 'node_modules'), { recursive: true })
    await run('tar', ['-xzf', join(folder, `${name.slice(1).replace('/', '-')}-${version}.tgz`), '--strip-components', '1', '-C', to])
    for (const dependency of dependencies) await symlink(await realpath(join(from, 'node_modules', dependency)), join(to, 'node_modules', dependency))
  }
  await install(service, ['obscenity'])
  await install(root, ['esbuild', 'miniflare'])
})
after(() => folder && rm(folder, { recursive: true, maxRetries: 3 }))

test('what gets installed is only what is needed, and says what it needs', async () => {
  assert.deepEqual((await readdir(installed)).sort(), ['LICENSE', 'README.md', 'dist', 'node_modules', 'package.json', 'template'])
  assert.deepEqual((await readdir(join(installed, 'dist'))).sort(), ['cli.js', 'index.js', 'types'])
  const { dependencies, version } = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'))
  assert.deepEqual(Object.keys(dependencies), ['@scorecade/service', 'esbuild', 'miniflare'])
  for (const range of Object.values(dependencies)) assert.match(range as string, /^\d+\.\d+\.\d+(-beta\.\d+)?$/)
  assert.match(version, /^\d/)
  assert.match(await readFile(join(installed, 'dist/cli.js'), 'utf8'), /^#!\/usr\/bin\/env node\n/)
})

test('the half that runs on Cloudflare has nothing of Node.js or of the commands in it', async () => {
  const code = await readFile(join(installed, 'dist/index.js'), 'utf8')
  const imported = [...code.matchAll(/^(?:import|export|\}) .*?from "([^"]+)"/gm)].map(([, name]) => name!)
  assert.ok(imported.length > 0)
  assert.deepEqual(imported.filter((name) => !/^@scorecade\/service(\/|$)/.test(name)), [])
})

test('from an empty folder to a score on the board, as the README says', async (t) => {
  const { stdout } = await run(process.execPath, [join(installed, 'dist/cli.js'), 'init'], { cwd: folder })
  assert.match(stdout, /scores\/\.gitignore\n/)
  assert.ok((await readdir(scores)).includes('.env.example'))
  const [config] = blocks(await read('README.md'), 'js')
  assert.match(config!, /ann-space-race/)
  await writeFile(join(scores, 'scores.config.js'), config!)
  const port = await freePort()
  const child = spawn(process.execPath, [join(installed, 'dist/cli.js'), 'dev', String(port)], { cwd: scores, stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => { child.kill('SIGKILL') })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { said += chunk })
  for (let i = 0; i < 200 && !said.includes('Your service runs') && child.exitCode === null; i++) await new Promise((resolve) => setTimeout(resolve, 50))
  assert.match(said, new RegExp(`runs at http://localhost:${port}`))
  const call = async (method: string, path: string, body?: object) => {
    const response = await fetch(`http://localhost:${port}/v1${path}`, {
      method, body: body && JSON.stringify(body), headers: { origin: 'http://localhost:5173', authorization: `Player ${'b2'.repeat(16)}` }
    })
    return response.json() as Promise<any>
  }
  await call('PUT', '/player', { handle: 'Ann' })
  const { ticket } = await call('POST', '/runs', { game: 'ann-space-race' })
  await call('POST', '/scores', { ticket, scores: { score: 42 } })
  assert.deepEqual((await call('GET', '/boards/ann-space-race/score')).rows.map(({ handle, value }: any) => [handle, value]), [['Ann', 42]])
  assert.match((await cli('mod', 'local', 'recent')).stdout, /Ann/)

  const ended = new Promise((resolve) => child.once('exit', (code) => resolve(code)))
  child.kill('SIGINT')
  assert.equal(await ended, 0, said)
  assert.match((await cli('mod', 'local', 'recent')).stdout, /Ann/)
  await assert.rejects(fetch(`http://localhost:${port}/`), 'still running')
})

test('a wrong use ends with 1, and one sentence instead of a stack trace', async () => {
  for (const words of [['deploy'], ['plan'], ['check'], ['mod', 'recent']])
    await assert.rejects(cli(...words), ({ code, stdout, stderr }: any) => {
      assert.deepEqual([code, stdout, stderr], [1, 'There is no .env here yet. Copy .env.example to .env and fill in its first two lines.\n', ''], words.join(' '))
      return true
    })
})

test('the project and every example in the README have the right types', async () => {
  const readme = await read('README.md')
  const examples = blocks(readme, 'js').filter((code) => !code.includes("from 'scorecade'")) // that one is checked in the other package
  assert.ok(examples.length >= 2, String(examples.length))
  const files = ['scores.config.js', 'worker.js']
  for (const [index, code] of examples.entries()) {
    await writeFile(join(scores, `${index}.js`), code)
    files.push(`${index}.js`)
  }
  await writeFile(join(scores, 'typed.ts'), `
    import { createWorker, type D1, d1Store, type Env, type ServiceConfig } from '@scorecade/cloudflare'
    const config: ServiceConfig = { sites: [], games: { demo: { boards: { score: { name: 'High score' } } } } }
    const worker = createWorker(config)
    declare const env: Env
    declare const db: D1
    export const response: Promise<Response> = worker.fetch(new Request('https://x.example'), env, { waitUntil: (work: Promise<unknown>) => void work })
    export const store = d1Store(db)
    // @ts-expect-error: a game needs boards
    createWorker({ sites: [], games: { demo: {} } })
  `)
  const check = (...ways: string[]) => run(process.execPath, [tsc, '--noEmit', '--strict', '--allowJs', '--checkJs', '--target', 'es2022', '--lib', 'es2022,dom', '--types', '', ...ways, ...files, 'typed.ts'], { cwd: scores })
    .catch(({ stdout }) => assert.fail(stdout))
  await Promise.all([check('--module', 'esnext', '--moduleResolution', 'bundler'), check('--module', 'nodenext', '--moduleResolution', 'nodenext')])
})

test('the README names every command and every setting', async () => {
  const readme = await read('README.md')
  const { stdout } = await cli('--help')
  const commands = [...new Set([...stdout.matchAll(/^ {2}(\w+) /gm)].map(([, name]) => name!))]
  assert.deepEqual(commands, ['init', 'dev', 'plan', 'deploy', 'check', 'mod'])
  const listed = [...readme.matchAll(/^\| `(?:npm run |npx @scorecade\/cloudflare )(\w+)/gm)].map(([, name]) => name)
  assert.deepEqual(listed, commands)
  assert.deepEqual(Object.keys(JSON.parse(await read('template/package.json')).scripts), commands.slice(1))
  for (const [, setting] of (await read('template/env.example')).matchAll(/^(\w+)=/gm)) assert.ok(readme.includes(`\`${setting}\``), setting)
  // The links in the project's own files lead to headings that exist.
  const headings = (await readFile(join(service, 'README.md'), 'utf8')).match(/^#+ .*/gm)!.map((line) => line.replace(/^#+ /, '').toLowerCase().replaceAll(' ', '-'))
  const [, heading] = /packages\/service#([\w-]+)/.exec(await read('template/scores.config.js'))!
  assert.ok(headings.includes(heading!), heading)
})
