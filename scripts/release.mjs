// Gets the three packages ready for npm. docs/releasing.md explains when to use which.
//
//   node scripts/release.mjs pack <folder> [tag]   checks them, builds them, and puts the files for npm in a folder
//   node scripts/release.mjs publish               does the same from main, and publishes them from this computer
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const REPOSITORY = 'git+https://github.com/dills122/scorecade.git'

/** In the order to publish them: a package comes after the one it needs. */
export const NAMES = ['@scorecade/service', '@scorecade/cloudflare', 'scorecade']
const folderOf = (name) => name.replace('@scorecade/', '')

export const packages = () => NAMES.map((name) => JSON.parse(readFileSync(join(root, 'packages', folderOf(name), 'package.json'), 'utf8')))

/**
 * What `npm install scorecade` should give: "latest" is the version people get when they don't ask for one. Until
 * there is a 0.1.0 that is the newest beta. After it, betas are only for those who ask, with `scorecade@beta`.
 */
export const npmTag = (version) => (version.includes('-') && !version.startsWith('0.1.0-') ? 'beta' : 'latest')

/** Everything that would go wrong on npm, where a version can never be replaced. */
export function problems(list, { changelog, tag }) {
  const found = []
  const versions = [...new Set(list.map(({ version }) => version))]
  if (versions.length > 1) found.push(`The packages need the same version, and have ${versions.join(' and ')}.`)
  for (const version of versions) {
    if (!/^\d+\.\d+\.\d+(-[a-z]+\.\d+)?$/.test(version)) found.push(`${version} isn't a version such as 0.1.0 or 0.1.0-beta.1.`)
    if (!changelog.split('\n').includes(`## ${version}`)) found.push(`CHANGELOG.md has no part called "## ${version}".`)
    if (tag !== undefined && tag !== `v${version}`) found.push(`The tag is ${tag}, but the packages are ${version}.`)
  }
  for (const { name, version, private: hidden, publishConfig, repository } of list) {
    if (hidden) found.push(`${name} is private, so npm would refuse it.`)
    if (publishConfig?.access !== 'public') found.push(`${name} needs "access": "public" in publishConfig.`)
    if (publishConfig?.tag !== npmTag(version)) found.push(`${name} needs "tag": "${npmTag(version)}" in publishConfig.`)
    // npm compares this with where the release comes from.
    if (repository?.url !== REPOSITORY) found.push(`${name} has another repository than ${REPOSITORY}.`)
  }
  return found
}

/**
 * The files of a package that are neither in git nor built from what is. Git ignores a token, a state file or a local
 * database, so "everything is committed" says nothing about them, and packing would take them along.
 */
export const strays = (packed, inGit) => packed.filter((file) => !inGit.includes(file) && !/^dist\/.+\.(js|d\.ts)$/.test(file))

class Stop extends Error {}
const say = (command, ...words) => execFileSync(command, words, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()

/** Builds all three and puts them in the folder, numbered in the order to publish them. Returns their paths. */
function pack(folder, tag) {
  const found = problems(packages(), { changelog: readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), tag })
  if (found.length > 0) throw new Stop(found.join('\n'))
  mkdirSync(folder, { recursive: true })
  say('pnpm', '-r', 'build')
  return NAMES.map((name, index) => {
    const file = join(folder, `${index + 1}-${folderOf(name)}.tgz`)
    say('pnpm', '--filter', name, 'pack', '--out', file)
    check(name, file)
    return file
  })
}

function check(name, file) {
  const packed = say('tar', '-tzf', file).split('\n').map((path) => path.replace(/^package\//, ''))
  const inGit = say('git', 'ls-tree', '-r', '--name-only', `HEAD:packages/${folderOf(name)}`).split('\n')
  const found = strays(packed, inGit)
  if (found.length === 0) return
  rmSync(file)
  throw new Stop(`${name} would have files in it that aren’t in git. Move them out of packages/${folderOf(name)} first:\n${found.map((path) => `  ${path}`).join('\n')}`)
}

const isOnNpm = (name, version) => spawnSync('npm', ['view', `${name}@${version}`, 'version'], { encoding: 'utf8' }).stdout.trim() === version

async function publish() {
  say('git', 'fetch', '--quiet', 'origin', 'main')
  if (say('git', 'status', '--porcelain') !== '') throw new Stop('Some files aren’t committed. Publish from a clean copy of main.')
  if (say('git', 'rev-parse', 'HEAD') !== say('git', 'rev-parse', 'origin/main')) throw new Stop('This isn’t the newest main on GitHub.')
  const who = spawnSync('npm', ['whoami'], { encoding: 'utf8' })
  if (who.status !== 0) throw new Stop('You aren’t signed in to npm. Run `npm login` first.')

  const [{ version }] = packages()
  const folder = mkdtempSync(join(tmpdir(), 'scorecade-release-'))
  try {
    const files = pack(folder)
    console.log(`\nThis publishes ${NAMES.join(', ')} ${version} on npm, as ${who.stdout.trim()}.`)
    console.log('Anybody can install them from then on, and this version number can never be used again.')
    const input = createInterface({ input: process.stdin, output: process.stdout })
    const answer = await input.question(`Type ${version} to go on: `)
    input.close()
    if (answer.trim() !== version) throw new Stop('Nothing was published.')
    for (const [index, name] of NAMES.entries()) {
      // So that this can be run again if it stopped halfway.
      if (isOnNpm(name, version)) console.log(`${name} ${version} is already there.`)
      else if (spawnSync('npm', ['publish', files[index]], { stdio: 'inherit' }).status !== 0)
        throw new Stop(`${name} wasn’t published, nor what comes after it. Run this again to go on from there.`)
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, folder, tag] = process.argv.slice(2)
  try {
    if (command === 'pack' && folder) console.log(pack(resolve(folder), tag).join('\n'))
    else if (command === 'publish') await publish()
    else throw new Stop('Use: node scripts/release.mjs pack <folder> [tag], or node scripts/release.mjs publish')
  } catch (error) {
    if (!(error instanceof Stop)) throw error
    console.error(error.message)
    process.exitCode = 1
  }
}
