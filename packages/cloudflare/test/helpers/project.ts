import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { init } from '../../src/init.ts'
import { ACCOUNT, TOKEN } from './api.ts'
import { root } from './runtime.ts'

export const CONFIG = `export default {
  sites: ['https://me.github.io'],
  games: { demo: { boards: { points: { name: 'Points' } }, limits: { points: { max: 1000 } } } }
}
`
export const ENV = `CLOUDFLARE_API_TOKEN=${TOKEN}\nCLOUDFLARE_ACCOUNT_ID=${ACCOUNT}\n`

export async function temporary(t: TestContext) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'scorecade-cloudflare-')))
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }))
  return folder
}

/** What `init` makes, filled in, with this package installed. */
export async function project(t: TestContext, files: Record<string, string> = {}) {
  const folder = join(await temporary(t), 'scores')
  init(folder)
  await mkdir(join(folder, 'node_modules/@scorecade'), { recursive: true })
  await symlink(root, join(folder, 'node_modules/@scorecade/cloudflare'))
  const write = (name: string, text: string) => writeFile(join(folder, name), text)
  for (const [name, text] of Object.entries({ 'scores.config.js': CONFIG, '.env': ENV, ...files })) await write(name, text)
  return { folder, write, read: (name: string) => readFile(join(folder, name), 'utf8') }
}
