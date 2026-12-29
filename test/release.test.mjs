import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { NAMES, npmTag, packages, problems, strays } from '../scripts/release.mjs'

const run = promisify(execFile)
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (path) => readFile(join(root, path), 'utf8')

const like = (version, change = {}) => NAMES.map((name) => ({
  name, version, repository: { url: 'git+https://github.com/dills122/scorecade.git' },
  publishConfig: { access: 'public', tag: npmTag(version) }, ...change[name]
}))
const changelog = '# Changelog\n\n## 0.1.0-beta.1\n\nFirst.\n'

test('all three packages are ready to be published, as they are now', async () => {
  assert.deepEqual(packages().map(({ name }) => name), NAMES)
  assert.deepEqual(problems(packages(), { changelog: await read('CHANGELOG.md') }), [])
})

test('people get the newest beta until there is a 0.1.0, and only finished versions after it', () => {
  assert.deepEqual(['0.1.0-beta.1', '0.1.0-beta.12', '0.1.0', '0.1.1', '1.0.0'].map(npmTag), Array(5).fill('latest'))
  assert.deepEqual(['0.1.1-beta.1', '0.2.0-beta.1', '1.0.0-rc.1'].map(npmTag), Array(3).fill('beta'))
})

test('it finds what would go wrong on npm', () => {
  const found = (list, options = {}) => problems(list, { changelog, ...options })
  const [service, cloudflare, library] = NAMES
  assert.deepEqual(found(like('0.1.0-beta.1')), [])
  assert.deepEqual(found(like('0.1.0-beta.1'), { tag: 'v0.1.0-beta.1' }), [])
  assert.match(found(like('0.1.0-beta.1'), { tag: 'v0.1.0-beta.2' }).join(), /v0\.1\.0-beta\.2.*0\.1\.0-beta\.1/)
  assert.match(found(like('0.1.0-beta.1', { [library]: { version: '0.1.0-beta.2' } })).join(), /same version/)
  assert.match(found(like('0.1.0-beta.1', { [service]: { private: true } })).join(), /@scorecade\/service is private/)
  assert.match(found(like('0.1.0-beta.1', { [cloudflare]: { publishConfig: { access: 'public', tag: 'beta' } } })).join(), /@scorecade\/cloudflare.*"latest"/)
  assert.match(found(like('0.1.0-beta.1', { [cloudflare]: { publishConfig: { tag: 'latest' } } })).join(), /@scorecade\/cloudflare.*"public"/)
  assert.match(found(like('0.1.0-beta.1', { [library]: { repository: { url: 'https://github.com/someone/else' } } })).join(), /repository/)
  assert.match(found(like('0.1.0-beta.2')).join(), /CHANGELOG\.md.*0\.1\.0-beta\.2/)
  assert.match(found(like('0.1')).join(), /0\.1 isn't a version/)
})

test('a game that uses the plain script gets this version, and always the same one', async () => {
  const [{ version }] = packages()
  for (const path of ['packages/scorecade/README.md', 'docs/styling.md', 'examples/plain/index.html']) {
    const found = [...(await read(path)).matchAll(/cdn\.jsdelivr\.net\/npm\/scorecade@([^/]+)\//g)].map((match) => match[1])
    assert.deepEqual([...new Set(found)], [version], path)
  }
})

test('every README says that this is a beta for as long as it is one', async () => {
  const [{ version }] = packages()
  for (const path of ['README.md', ...['scorecade', 'service', 'cloudflare'].map((name) => `packages/${name}/README.md`)]) {
    const text = await read(path)
    assert.equal(/^> \*\*This is a beta\.\*\*/m.test(text), version.includes('-'), path)
    assert.doesNotMatch(text, /not (on npm|released) yet/i, path)
  }
})

// Git ignores a token or a state file in the template, so "everything is committed" doesn't notice one. npm's packer
// would still take it.
test('a file that isn’t in git never gets into a package', () => {
  const inGit = ['package.json', 'README.md', 'LICENSE', 'src/cli.ts', 'template/env.example', 'template/infra/main.tf']
  const packed = ['package.json', 'README.md', 'LICENSE', 'dist/cli.js', 'dist/types/index.d.ts', 'template/env.example', 'template/infra/main.tf']
  assert.deepEqual(strays(packed, inGit), [])
  const secret = ['template/.env', 'template/.env.local', 'template/.local/scores.sqlite', 'template/infra/terraform.tfstate',
    'template/infra/mine.auto.tfvars', 'template/infra/.terraform/providers/x', 'template/notes.txt', 'dist/.env', 'dist/cli.js.map']
  assert.deepEqual(strays([...packed, ...secret], inGit), secret)
})

const folders = []
after(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true }))))

test('what it packs is what npm would get', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'scorecade-release-'))
  folders.push(folder)
  const [{ version }] = packages()
  await run(process.execPath, ['scripts/release.mjs', 'pack', folder], { cwd: root })
  // The numbers are the order to publish in: a package comes after the one it needs.
  const files = ['1-service.tgz', '2-cloudflare.tgz', '3-scorecade.tgz']
  assert.deepEqual((await readdir(folder)).sort(), files)
  for (const [index, file] of files.entries()) {
    const packed = JSON.parse(execFileSync('tar', ['-xOzf', join(folder, file), 'package/package.json'], { encoding: 'utf8' }))
    assert.deepEqual([packed.name, packed.version, packed.private], [NAMES[index], version, undefined])
    assert.doesNotMatch(JSON.stringify(packed), /workspace:/)
    if (packed.name === '@scorecade/cloudflare') assert.equal(packed.dependencies['@scorecade/service'], version)
    // Nothing of ours runs on the computer of whoever installs it.
    for (const script of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(packed.scripts?.[script], undefined)
    const names = execFileSync('tar', ['-tzf', join(folder, file)], { encoding: 'utf8' }).trim().split('\n')
    assert.deepEqual(names.filter((name) => !/^package\/(package\.json|README\.md|LICENSE|(dist|themes|template)\/.+)$/.test(name)), [])
    assert.deepEqual(names.filter((name) => /\.env$|tfstate|tfvars|\.map$|\.test\./.test(name)), [])
  }
})

test('it packs nothing when something is wrong, and says what', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'scorecade-release-'))
  folders.push(folder)
  const failed = await run(process.execPath, ['scripts/release.mjs', 'pack', folder, 'v9.9.9'], { cwd: root }).catch((error) => error)
  assert.equal(failed.code, 1)
  assert.match(failed.stderr, /v9\.9\.9/)
  assert.doesNotMatch(failed.stderr, /\n\s+at /)
  assert.deepEqual(await readdir(folder), [])
})

test('a version tag publishes all three in order, and a run that stopped halfway goes on from there', async () => {
  const script = (await read('.github/workflows/release.yml')).split('- name: Publish on npm\n')[1]?.split('run: |\n')[1]
  assert.ok(script, 'release.yml has a step called "Publish on npm"')
  const folder = await mkdtemp(join(tmpdir(), 'scorecade-release-'))
  folders.push(folder)
  const files = ['1-service.tgz', '2-cloudflare.tgz', '3-scorecade.tgz']
  await mkdir(join(folder, 'release'))
  for (const file of files) await writeFile(join(folder, 'release', file), file)
  // Stands in for npm. The file `there` has the versions it knows, with their checksums, and it fails to publish what is in `broken`.
  await writeFile(join(folder, 'npm'), `#!/bin/sh
echo "$*" >> log
case "$1" in
  view) grep "^$2 " there | cut -d' ' -f2 ;;
  publish) ! grep -qx "$2" broken ;;
esac
`, { mode: 0o755 })
  const release = async ({ there = '', broken = '' } = {}) => {
    await writeFile(join(folder, 'there'), there)
    await writeFile(join(folder, 'broken'), broken)
    await writeFile(join(folder, 'log'), '')
    // The way GitHub runs a step.
    const { code = 0 } = await run('bash', ['-e', '-c', script], { cwd: folder, env: { PATH: `${folder}:${process.env.PATH}`, GITHUB_REF_NAME: 'v1.2.3' } }).catch((error) => error)
    const log = await readFile(join(folder, 'log'), 'utf8')
    return { code, published: [...log.matchAll(/^publish .\/release\/(.+)$/gm)].map(([, file]) => file) }
  }
  const known = (content) => `@scorecade/service@1.2.3 ${createHash('sha1').update(content).digest('hex')}\n`

  assert.deepEqual(await release(), { code: 0, published: files })
  assert.deepEqual(await release({ broken: './release/2-cloudflare.tgz\n' }), { code: 1, published: files.slice(0, 2) }, 'it stops at the first one that fails')
  assert.deepEqual(await release({ there: known(files[0]) }), { code: 0, published: files.slice(1) }, 'what is already there is left alone')
  assert.deepEqual(await release({ there: known('something else'), broken: './release/1-service.tgz\n' }), { code: 1, published: files.slice(0, 1) }, 'something else under this version is an error')
  await rm(join(folder, 'release', files[1]))
  assert.deepEqual(await release(), { code: 1, published: files.slice(0, 1) }, 'a missing file is an error')
})
