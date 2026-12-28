import type { Scores, ScoresOptions } from '../../src/client.ts'
import { ScoreError } from '../../src/errors.ts'
import type { Ranks, ScoreStorage, StoragePlayer, StorageRow } from '../../src/types.ts'
import { fakeStorage } from './storage.ts'

export const BOARDS = {
  points: { name: 'Points' },
  time: { name: 'Fastest lap', format: 'time' as const },
  count: { name: 'Rounds', format: 'count' as const, unit: 'cleared' }
}
export const RANKS: Ranks = { today: 4, week: 9, all: 31, newBest: true }

type Call = keyof Omit<ScoreStorage, 'onDevice'>

// A developer's own storage, with every optional function. Remembers what it was asked. Set `override`
// to answer something else: return a value, a promise, or throw. undefined means the usual answer.
export function fakeBackend() {
  const people = new Map<string, StoragePlayer>()
  let ids = 0
  const backend = {
    calls: [] as { name: Call; request: any }[],
    override: null as null | ((name: Call, request: any) => unknown),
    rows: [] as StorageRow[],
    people,
    asked: (name: Call) => backend.calls.filter((call) => call.name === name).map((call) => call.request),
    storage: {} as Required<Omit<ScoreStorage, 'onDevice'>>
  }
  const usual: Record<Call, (request: any) => unknown> = {
    start: () => `ticket-${++ids}`,
    save({ player, scores }) {
      if (!people.has(player.key)) throw new ScoreError('unknown-player')
      return { boards: Object.fromEntries(Object.keys(scores).map((id) => [id, RANKS])) }
    },
    top: ({ limit }) => backend.rows.slice(0, limit),
    rank: ({ player }) => (people.has(player.key) ? { rank: 4, value: 70 } : null),
    rename({ player, name }) {
      if (name === 'rude') throw new ScoreError('name-refused')
      const id = people.get(player.key)?.id ?? `server-${++ids}`
      people.set(player.key, { ...player, id, name })
      return { id, joined: false }
    },
    forget: ({ player }) => void people.delete(player.key)
  }
  for (const name of Object.keys(usual) as Call[])
    (backend.storage as any)[name] = async (request: unknown) => {
      backend.calls.push({ name, request: structuredClone(request) })
      const answer = await backend.override?.(name, request)
      return answer === undefined ? usual[name](request) : answer
    }
  return backend
}

let pages = 0

// A new page load: the library's own state is fresh, while the device and the storage carry on.
export async function openPage({ local, ...options }: Partial<ScoresOptions> & { local: Storage | (() => Storage) }): Promise<Scores> {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: typeof local === 'function' ? local : () => local })
  const { createScores } = await import(`../../src/registry.ts?page=${++pages}`)
  return createScores({ game: 'demo', boards: BOARDS, ...options })
}

export async function setup(options: Partial<ScoresOptions> & { local?: Storage | (() => Storage) } = {}) {
  const backend = fakeBackend()
  const local = fakeStorage()
  const page = (more = {}) => openPage({ local, storage: backend.storage, ...options, ...more })
  return { backend, local, page, scores: await page() }
}

export const play = (scores: Scores, values: Record<string, number> = { points: 500 }) => scores.start().finish(values)

export const savedNames = (local: Storage) => Array.from({ length: local.length }, (_, index) => local.key(index)!)
export const waitingIn = (local: Storage) => savedNames(local).filter((name) => name.includes(':pending:'))
export const playersIn = (local: Storage, savedAs = 'scorecade:v1:demo/storage') => JSON.parse(local.getItem(`${savedAs}:players`)!)

export const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate)
}
