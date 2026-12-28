import type { SqlStatement } from '@scorecade/service/sql'
import type { Tables } from './tables.ts'

export interface Api {
  /** A live D1 database, by its id. */
  tables(database: string): Tables
  /** The names of all Workers in the account. */
  workers(): Promise<string[]>
  /** The id of the database that a Worker has as DB, or null if it has none or Cloudflare won't say. */
  databaseOf(worker: string): Promise<string | null>
  /** The account's name on workers.dev, or null if it never chose one. */
  subdomain(): Promise<string | null>
}

interface Answer {
  success: boolean
  errors?: { code: number; message: string }[]
  result: unknown
}
class Refused extends Error {
  code: number | undefined
  constructor(message: string, code?: number) {
    super(message)
    this.name = 'Error'
    this.code = code
  }
}

const NO_SUBDOMAIN = 10007
const BAD_TOKEN = [6003, 9109, 10000]

// The API is only documented to take values as text, so the SQL turns them back into what they were. Our own
// SQL has no question marks besides these.
const asText = ({ sql, values }: SqlStatement) => ({
  sql: sql.replace(/\?(\d+)/g, (mark, number) => {
    const value = values[Number(number) - 1]
    return value === null ? `nullif(${mark}, ${mark})` : typeof value === 'number' ? `CAST(${mark} AS NUMERIC)` : mark
  }),
  params: values.map((value) => String(value ?? ''))
})

/** What this package needs of Cloudflare's API. The token only ever goes into a header. */
export function cloudflare({ token, accountId, address = 'https://api.cloudflare.com/client/v4' }: { token: string; accountId: string; address?: string }): Api {
  async function ask(path: string, body?: object): Promise<unknown> {
    let response: Response
    let text: string
    try {
      response = await fetch(`${address}/accounts/${accountId}${path}`, {
        method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(60_000),
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
      })
      text = await response.text()
    } catch (error) {
      // Only its kind. The message can quote the header.
      const { name, cause } = error as Error & { cause?: { code?: string } }
      throw new Refused(`Cloudflare couldn't be reached (${cause?.code ?? name}).`)
    }
    let answer: Answer | null = null
    try {
      answer = JSON.parse(text)
    } catch {
      // Something in between answered, such as a page that says it is busy.
    }
    if (answer?.success) return answer.result
    const [error] = answer?.errors ?? []
    if (!error) throw new Refused(`Cloudflare answered with status ${response.status}. Try again in a while.`)
    if (response.status === 401 || BAD_TOKEN.includes(error.code))
      throw new Refused(`Cloudflare refused the token: ${error.message}. Check CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in .env, and the token's permissions in the README.`, error.code)
    throw new Refused(`Cloudflare: ${error.message}`, error.code)
  }

  return {
    tables(database) {
      const query = (body: object) => ask(`/d1/database/${database}/query`, body) as Promise<{ results?: Record<string, unknown>[] }[]>
      return {
        query: async (statements) => (await query({ batch: statements.map(asText) })).map(({ results }) => results ?? []),
        // As Wrangler sends its migrations, which are undone if they fail.
        script: (sql) => query({ sql })
      }
    },
    workers: async () => (await ask('/workers/scripts') as { id: string }[]).map(({ id }) => id),
    async databaseOf(worker) {
      try {
        const { bindings = [] } = await ask(`/workers/scripts/${worker}/settings`) as { bindings?: { name: string; type: string; database_id?: string; id?: string }[] }
        const db = bindings.find(({ name, type }) => name === 'DB' && type === 'd1')
        return db?.database_id ?? db?.id ?? null
      } catch (error) {
        if ((error as Refused).code !== undefined) return null
        throw error
      }
    },
    async subdomain() {
      try {
        return (await ask('/workers/subdomain') as { subdomain?: string } | null)?.subdomain || null
      } catch (error) {
        if ((error as Refused).code === NO_SUBDOMAIN) return null
        throw error
      }
    }
  }
}
