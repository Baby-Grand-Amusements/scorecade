import { DatabaseSync } from 'node:sqlite'
import { createService, type ServiceOptions } from '../../src/index.ts'
import { sqliteStore } from '../../src/sqlite.ts'
import type { ServiceConfig } from '../../src/types.ts'

export const NOON = Date.UTC(2026, 11, 23, 12) // a Wednesday
export const SITE = 'https://me.github.io'
export const SECRET = 'a secret for tests, not for anyone else'
export const key = (n: number) => n.toString(16).padStart(32, '0')

const SECOND = { minSeconds: 1 }
export const config: ServiceConfig = {
  sites: [SITE, 'https://games.example'],
  games: {
    demo: {
      boards: {
        points: { name: 'Points' },
        time: { name: 'Fastest lap', format: 'time', min: 1_000 },
        cash: { name: 'Tips', format: 'cash', min: -10_000 },
        count: { name: 'Rounds', format: 'count', unit: 'cleared' },
        stage: { name: 'Furthest', format: 'stage', labels: ['Dusk', 'Mire', 'Hollow', 'Crown'] },
        endless: { name: 'Endless' }
      },
      limits: {
        points: { max: 1_000_000, ...SECOND }, time: { max: 3_600_000, ...SECOND }, cash: { max: 100_000, ...SECOND },
        count: { max: 1_000, ...SECOND }, stage: { max: 3, ...SECOND }, endless: { max: 1_000_000, ...SECOND, maxPerSecond: 100 }
      }
    },
    'night-shift': {
      boards: { classic: { name: 'Classic', min: 50 }, rush: { name: 'Rush', min: 50 } },
      limits: { classic: { max: 300_000, minSeconds: 60 }, rush: { max: 200_000, minSeconds: 40 } }
    },
    taxi: {
      boards: { coins: { name: 'Coins' }, time: { name: 'Fastest ride', format: 'time', min: 5_000 } },
      limits: { coins: { max: 5_000, minSeconds: 5 }, time: { max: 86_400_000, minSeconds: 5 } }
    }
  }
}

interface CallOptions { body?: unknown; player?: number; origin?: string | null; address?: string | null; headers?: Record<string, string> }

/** The service on an empty SQLite database, with a clock that only moves when told to. */
export function setup(options: Partial<ServiceOptions> & { offlineCopies?: boolean } = {}) {
  const { offlineCopies, ...rest } = options
  const db = new DatabaseSync(':memory:')
  let time = NOON
  const service = createService({ config: { ...config, offlineCopies: offlineCopies ?? false }, secret: SECRET, store: sqliteStore(db), now: () => time, ...rest })

  async function call(method: string, path: string, { body, player, origin = SITE, address = '203.0.113.5', headers = {} }: CallOptions = {}) {
    const response = await service.fetch(new Request(`https://scores.example${path}`, {
      method,
      headers: {
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140.0.0.0 Safari/537.36',
        ...(origin && { origin }),
        ...(player !== undefined && { authorization: `Player ${key(player)}` }),
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...headers
      },
      body: body === undefined || typeof body === 'string' ? body as string | undefined : JSON.stringify(body)
    }), { address })
    const text = await response.text()
    return { status: response.status, headers: response.headers, text, body: text ? JSON.parse(text) : null }
  }
  const ticket = async (game = 'demo', more?: CallOptions): Promise<string> => (await call('POST', '/v1/runs', { body: { game }, ...more })).body.ticket
  const name = (player: number, handle: unknown, more?: CallOptions) => call('PUT', '/v1/player', { player, body: { handle }, ...more })
  const advance = (ms: number) => { time += ms }
  async function play(player: number, scores: Record<string, number>, { game = 'demo', seconds = 60, ...more }: CallOptions & { game?: string; seconds?: number } = {}) {
    const issued = await ticket(game, more)
    advance(seconds * 1000)
    return call('POST', '/v1/scores', { player, body: { ticket: issued, scores }, ...more })
  }
  return { db, service, call, ticket, name, play, advance }
}
