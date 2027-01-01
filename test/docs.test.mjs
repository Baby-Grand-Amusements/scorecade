import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (path) => readFileSync(join(root, path), 'utf8')
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n').filter((path) => existsSync(join(root, path)))
// Plans and designs are a record of their day, so their links may point at what was there then. The template's README
// is for a project of its own.
const pages = files.filter((path) => path.endsWith('.md') && !/^docs\/(plans|design)\/|\/template\//.test(path))

const withoutCode = (text) => text.replace(/^```.*?^```/gms, '')
/** The names GitHub gives to a page's headings. */
const headings = (path) => [...withoutCode(read(path)).matchAll(/^#+ (.+)$/gm)]
  .map(([, line]) => line.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replaceAll(' ', '-'))
const HERE = /^https:\/\/(?:github\.com\/dills122\/scorecade\/(?:blob|tree)|raw\.githubusercontent\.com\/dills122\/scorecade)\/main\//

/** Every link and picture on a page: where it points in this repository, or null if that is somewhere else. */
function links(path) {
  return [...withoutCode(read(path)).matchAll(/\]\(([^)\s]+)\)/g)].map(([, address]) => {
    const ours = HERE.test(address)
    if (!ours && /^[a-z]+:/.test(address)) return { address, target: null }
    const [place, heading] = address.replace(HERE, '').split('#')
    const target = place === '' ? path : normalize(ours ? place : join(dirname(path), place)).replace(/\/$/, '')
    return { address, target, heading, ours }
  })
}

test('every link to this repository leads somewhere, down to the heading', () => {
  assert.ok(pages.includes('README.md') && pages.includes('docs/games.md'), pages.join())
  for (const path of pages) for (const { address, target, heading } of links(path)) {
    if (target === null) continue
    assert.ok(files.includes(target) || files.some((file) => file.startsWith(target + '/')), `${path}: ${address}`)
    if (heading === undefined) continue
    const page = files.includes(target) ? target : `${target}/README.md`
    assert.ok(headings(page).includes(heading), `${path}: ${address}`)
  }
})

test('a README that npm shows has whole addresses, because it has no files beside it', () => {
  for (const path of pages.filter((path) => path.startsWith('packages/')))
    for (const { address, target, ours } of links(path)) assert.ok(target === null || ours || address.startsWith('#'), `${path}: ${address}`)
})

test('every picture is used, and says what it shows', () => {
  const shown = new Set()
  for (const path of pages) for (const [, words, address] of withoutCode(read(path)).matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)) {
    assert.ok(words.length > 20, `${path}: ${address}`)
    shown.add(links(path).find((link) => link.address === address).target)
  }
  assert.deepEqual([...shown].sort(), files.filter((path) => path.startsWith('docs/images/')).sort())
})

test('the games page and the front page only show games that exist here', () => {
  const games = links('docs/games.md').filter(({ address }) => address.startsWith('https://baby-grand-amusements.github.io/')).map(({ address }) => address)
  for (const { address } of links('README.md')) if (address.startsWith('https://baby-grand-amusements.github.io/')) assert.ok(games.includes(address), address)
})
