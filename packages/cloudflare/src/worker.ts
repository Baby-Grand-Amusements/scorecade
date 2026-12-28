import { type Cache, createService, type Limiter, type Service, type ServiceConfig } from '@scorecade/service'
import { checkConfig } from './config.ts'
import { type D1, d1Store } from './d1.ts'

interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

/** What infra/main.tf gives the Worker. */
export interface Env {
  DB: D1
  SIGNING_SECRET: string
  PLAYER_LIMIT: RateLimit
  CONN_LIMIT: RateLimit
  NET_LIMIT: RateLimit
  RUN_LIMIT: RateLimit
  /** `1` on a developer's own computer. */
  DEV?: string
}

/** What each of the service's limits is called there. */
export const LIMITERS = { player: 'PLAYER_LIMIT', connection: 'CONN_LIMIT', network: 'NET_LIMIT', runs: 'RUN_LIMIT' } as const
const NEEDED = ['DB', 'SIGNING_SECRET', ...Object.values(LIMITERS)] as const

// Cloudflare's cache, which every copy of the Worker in one place shares. Always under https, so that a copy
// whose first visitor came without it finds and clears the same rows as the others.
function sharedCache(host: string): Cache {
  const cache = () => (caches as unknown as { default: globalThis.Cache }).default
  const at = (key: string) => new URL(`/cache/${key}`, `https://${host}`).href
  return {
    get: async (key) => (await (await cache().match(at(key)))?.text()) ?? null,
    set: (key, value, seconds) => cache().put(at(key), new Response(value, { headers: { 'Cache-Control': `max-age=${seconds}` } })),
    delete: async (key) => { await cache().delete(at(key)) }
  }
}

/** The scoring service as a Cloudflare Worker: `export default createWorker(config)`. */
export function createWorker(config: ServiceConfig) {
  checkConfig(config)
  function make(env: Env, cache?: Cache): Service {
    const missing = NEEDED.find((name) => !env[name])
    if (missing) throw new Error(`Scorecade: the Worker needs ${missing}, as in infra/main.tf.`)
    // The numbers are in infra/main.tf, because Cloudflare does the counting.
    const limiter: Limiter = async ({ name, key }) => (await env[LIMITERS[name]].limit({ key })).success
    return createService({ config, secret: env.SIGNING_SECRET, store: d1Store(env.DB), limiter, cache, dev: env.DEV === '1' })
  }

  let service: Service | undefined
  return {
    async fetch(request: Request, env: Env, context: { waitUntil(work: Promise<unknown>): void }): Promise<Response> {
      const { host, hostname } = new URL(request.url)
      // Cloudflare only promises its cache on a domain of your own. Elsewhere each copy of the Worker keeps its own.
      service ??= make(env, hostname.endsWith('.workers.dev') ? undefined : sharedCache(host))
      return service.fetch(request, { address: request.headers.get('CF-Connecting-IP'), waitUntil: (work) => context.waitUntil(work) })
    },
    scheduled: (_event: unknown, env: Env): Promise<void> => make(env).cleanup()
  }
}
