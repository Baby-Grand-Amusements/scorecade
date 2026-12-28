import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import type { TestContext } from 'node:test'

export const TOKEN = 'pretend-token_0123456789'
export const ACCOUNT = '0a'.repeat(16)
export const DATABASE = '11111111-2222-4333-8444-555555555555'

type Rows = Record<string, unknown>[]
const isText = (value: unknown): value is string => typeof value === 'string'

/**
 * The part of Cloudflare's API that this package uses, with a real SQLite database behind it. It refuses
 * whatever the documentation doesn't mention, such as a value that isn't text.
 */
export async function pretendApi(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  const state = { workers: [] as string[], subdomain: 'me' as string | null, /** The database that a Worker is joined to. */ database: null as string | null, instead: null as null | { status: number; text: string } }
  const asked: { method: string; path: string; body: any }[] = []

  function together(work: () => Rows[]) {
    db.exec('BEGIN')
    try {
      const rows = work()
      db.exec('COMMIT')
      return rows.map((results) => ({ results, success: true, meta: { duration: 0.1 } }))
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function query(body: Record<string, unknown>) {
    const strange = Object.keys(body).find((name) => !['sql', 'params', 'batch'].includes(name))
    if (strange) throw new Error(`unknown field ${strange}`)
    const list = body.batch === undefined ? [body] : body.batch as Record<string, unknown>[]
    for (const { sql, params = [] } of list)
      if (!isText(sql) || sql.length > 100_000 || !Array.isArray(params) || !params.every(isText) || params.length > 100) throw new Error('not in the documentation')
    if (body.batch === undefined && !body.params) return together(() => { db.exec(body.sql as string); return [[]] })
    return together(() => list.map(({ sql, params = [] }) => db.prepare(sql as string).all(...(params as string[])) as Rows))
  }

  const server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const answer = (status: number, result: unknown, errors: { code: number; message: string }[] = []) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ success: status === 200, errors, messages: [], result }))
    }
    if (state.instead) {
      response.writeHead(state.instead.status)
      return response.end(state.instead.text)
    }
    const body = text ? JSON.parse(text) : undefined
    const path = request.url!.replace('/client/v4', '')
    asked.push({ method: request.method!, path, body })
    if (request.headers.authorization !== `Bearer ${TOKEN}`) return answer(403, null, [{ code: 10000, message: 'Authentication error' }])
    if (path === `/accounts/${ACCOUNT}/workers/scripts`) return answer(200, state.workers.map((id) => ({ id })))
    const [, worker] = /\/workers\/scripts\/([\w-]+)\/settings$/.exec(path) ?? []
    if (worker)
      return state.workers.includes(worker)
        ? answer(200, { bindings: [{ name: 'SIGNING_SECRET', type: 'secret_text' }, ...(state.database ? [{ name: 'DB', type: 'd1', database_id: state.database, id: state.database }] : [])] })
        : answer(404, null, [{ code: 10007, message: 'This Worker does not exist on your account.' }])
    if (path === `/accounts/${ACCOUNT}/workers/subdomain`)
      return state.subdomain ? answer(200, { subdomain: state.subdomain }) : answer(404, null, [{ code: 10007, message: 'You do not have a workers.dev subdomain.' }])
    if (path !== `/accounts/${ACCOUNT}/d1/database/${DATABASE}/query` || request.method !== 'POST') return answer(404, null, [{ code: 7003, message: `Could not route to ${path}` }])
    try {
      answer(200, query(body))
    } catch (error) {
      answer(400, null, [{ code: 7500, message: `${(error as Error).message}: SQLITE_ERROR` }])
    }
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  t.after(() => { server.closeAllConnections(); server.close() })
  return { address: `http://127.0.0.1:${(server.address() as { port: number }).port}/client/v4`, db, state, asked }
}
