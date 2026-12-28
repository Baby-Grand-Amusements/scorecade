import { fileURLToPath } from 'node:url'
import type { TestContext } from 'node:test'
import type { ServiceConfig } from '@scorecade/service'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { bindings, localTables, workerOptions } from '../../src/runtime.ts'
import { makeTables } from '../../src/tables.ts'

export const root = fileURLToPath(new URL('../..', import.meta.url))
export const SITE = 'https://me.github.io'
export const SECRET = 'a secret for tests, not for anyone else'
export const key = (n: number) => n.toString(16).padStart(32, '0')
export const config: ServiceConfig = {
  sites: [SITE],
  games: { demo: { boards: { points: { name: 'Points' }, time: { name: 'Fastest lap', format: 'time' } }, limits: { points: { max: 1_000_000 } } } }
}

/** What a developer's worker.js becomes, with this package's own source. */
export async function bundle(contents = `import { createWorker } from '@scorecade/cloudflare'\nexport default createWorker(${JSON.stringify(config)})`) {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: root }, alias: { '@scorecade/cloudflare': `${root}src/index.ts` },
    bundle: true, format: 'esm', target: 'es2022', write: false, logLevel: 'error'
  })
  return outputFiles[0]!.text
}

/** The Worker in Cloudflare's runtime, on an empty database. */
export async function start(t: TestContext, { env = {}, script }: { env?: Record<string, unknown>; script?: string } = {}) {
  const miniflare = new Miniflare(workerOptions({ script: script ?? await bundle(), env: { ...bindings({ secret: SECRET, dev: false }), ...env } }))
  t.after(() => miniflare.dispose())
  const db = await miniflare.getD1Database('DB')
  await makeTables(localTables(db))

  interface Options { body?: unknown; player?: number; origin?: string | null; address?: string; host?: string }
  async function call(method: string, path: string, { body, player, origin = SITE, address = '203.0.113.5', host = 'scores.example' }: Options = {}) {
    const response = await miniflare.dispatchFetch(`https://${host}${path}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140.0.0.0 Safari/537.36', 'cf-connecting-ip': address,
        ...(origin && { origin }), ...(player !== undefined && { authorization: `Player ${key(player)}` })
      }
    })
    const text = await response.text()
    return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null }
  }
  const name = (player: number, handle: string, options?: Options) => call('PUT', '/v1/player', { player, body: { handle }, ...options })
  async function play(player: number, scores: Record<string, number>, options?: Options) {
    const { body } = await call('POST', '/v1/runs', { body: { game: 'demo' }, ...options })
    return call('POST', '/v1/scores', { player, body: { ticket: body.ticket, scores }, ...options })
  }
  return { miniflare, db, call, name, play }
}
