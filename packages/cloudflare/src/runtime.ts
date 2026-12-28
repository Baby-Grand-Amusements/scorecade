// Cloudflare's own runtime on this computer, for the dev command and the tests.
import { LIMITS } from '@scorecade/service'
import { Miniflare, type MiniflareOptions } from 'miniflare'
import { batchOn, type D1 } from './d1.ts'
import type { Tables } from './tables.ts'
import { LIMITERS } from './worker.ts'

/** The same as in infra/main.tf. */
export const RUNTIME_DATE = '2026-12-01'

/** What infra/main.tf gives the live Worker. */
export const bindings = ({ secret, dev }: { secret: string; dev: boolean }): Record<string, unknown> => ({
  DB: { type: 'd1', id: 'scores' },
  SIGNING_SECRET: { type: 'text', value: secret },
  ...(dev && { DEV: { type: 'text', value: '1' } }),
  ...Object.fromEntries(Object.entries(LIMITERS).map(([name, binding], index) => {
    const { limit, seconds } = LIMITS[name as keyof typeof LIMITS]
    return [binding, { type: 'rate-limit', namespace: String(1001 + index), simple: { limit, period: seconds } }]
  }))
})

/** One Worker. Its data is gone afterwards unless there is a folder for it. */
export const workerOptions = ({ script, env, folder, port }: { script: string; env: Record<string, unknown>; folder?: string; port?: number }) => ({
  telemetry: { enabled: false }, logRequests: false, host: '127.0.0.1', port, resourcePersistencePath: folder,
  workers: [{
    config: {
      name: 'scores', compatibilityDate: RUNTIME_DATE, env,
      manifest: { mainModule: 'worker.mjs', modules: { 'worker.mjs': { type: 'esm', contents: script } } }
    }
  }]
}) as unknown as MiniflareOptions

/** Starts a Worker for a moment, apart from the one that is running. Throws what Cloudflare's runtime has against it. */
export async function tryWorker(script: string, env: Record<string, unknown>): Promise<void> {
  let said = ''
  const trial = new Miniflare({ ...workerOptions({ script, env }), handleStructuredLogs: ({ message }) => { said ||= message } })
  try {
    await trial.ready
  } catch (error) {
    const [, what] = /Uncaught (.*)/.exec(said || (error as Error).message) ?? []
    throw new Error(`Cloudflare's runtime can't start this: ${what ?? (error as Error).message}`)
  } finally {
    await trial.dispose().catch(() => {}) // says the same again
  }
}

/** The database on this computer. */
export const localTables = (db: D1): Tables => {
  const query = batchOn(db)
  return {
    query,
    script: (sql) => query(sql.replace(/--.*$/gm, '').split(';').map((part) => part.trim()).filter(Boolean).map((part) => ({ sql: part, values: [] })))
  }
}
