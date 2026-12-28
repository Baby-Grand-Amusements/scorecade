import type { Device } from '../device.ts'
import { isObject } from '../boards.ts'
import { PERIODS, periodKeys, sortValue } from '../rules.ts'
import type { Board, Period, Ranks, ScoreStorage } from '../types.ts'

// The best rows kept for each board and period. Nobody scrolls further on one device.
const MOST = 100

// A player's id, their value, and when they reached it.
type Best = [id: string, value: number, at: number]
type Saved = Record<string, Best[]>

const isBest = (row: unknown): row is Best =>
  Array.isArray(row) && typeof row[0] === 'string' && Number.isSafeInteger(row[1]) && Number.isFinite(row[2])

export type BrowserStorage = Omit<Required<ScoreStorage>, 'start' | 'save'> & {
  save(request: Parameters<ScoreStorage['save']>[0]): Promise<{ boards: Record<string, Ranks> }>
}

// The default: like one arcade cabinet, everyone who plays on this browser shares its boards.
export function browserStorage({ device, prefix, now }: { device: Device; prefix: string; now: () => number }): BrowserStorage {
  const NAMES = `${prefix}:names`
  const BOARDS = `${prefix}:boards:`
  const place = (game: string, board: Board) => `${BOARDS}${game}/${board.id}@${board.season}`

  const readNames = (): Record<string, string> => {
    const saved = device.get(NAMES)
    return Object.fromEntries(Object.entries(isObject(saved) ? saved : {}).filter(([, name]) => typeof name === 'string')) as Record<string, string>
  }
  const read = (name: string): Saved => {
    const saved = device.get(name)
    if (!isObject(saved)) return {}
    return Object.fromEntries(Object.entries(saved).map(([key, rows]) => [key, Array.isArray(rows) ? rows.filter(isBest) : []]))
  }

  // Forgets the names of players who have no rows left.
  function tidyNames() {
    const used = new Set(device.names(BOARDS).flatMap((name) => Object.values(read(name)).flat().map(([id]) => id)))
    const names = readNames()
    device.set(NAMES, Object.fromEntries(Object.entries(names).filter(([id]) => used.has(id))))
  }

  const order = (board: Board) => (a: Best, b: Best) => sortValue(board, a[1]) - sortValue(board, b[1]) || a[2] - b[2]

  // The rows of one board and period, best first.
  const rowsOf = ({ game, board, period }: { game: string; board: Board; period: Period }) =>
    (read(place(game, board))[periodKeys(now(), true)[period]] ?? []).sort(order(board))

  return {
    onDevice: true,

    async save({ game, run, player, scores, boards }) {
      const at = now()
      const keys = periodKeys(at, true)
      // A run may have waited for days, so it only counts where it was played.
      const played = Math.min(run.at || at, at)
      const playedIn = periodKeys(played, true)
      const ranks: Record<string, Ranks> = {}
      device.set(NAMES, { ...readNames(), [player.id]: player.name })
      for (const [id, value] of Object.entries(scores)) {
        const board = boards[id]!
        const saved = read(place(game, board))
        const next: Saved = {} // only today, this week and all time, so past ones are dropped here
        const own: Ranks = {}
        for (const period of PERIODS) {
          const rows = saved[keys[period]] ?? []
          next[keys[period]] = rows
          if (playedIn[period] !== keys[period]) continue
          const before = rows.find(([owner]) => owner === player.id)
          const better = !before || sortValue(board, value) < sortValue(board, before[1])
          const row: Best = better ? [player.id, value, played] : before
          const all = [...rows.filter((entry) => entry !== before), row].sort(order(board))
          own[period] = all.indexOf(row) + 1
          if (period === 'all') own.newBest = better
          next[keys[period]] = all.slice(0, MOST)
        }
        device.set(place(game, board), next)
        ranks[id] = own
      }
      tidyNames()
      return { boards: ranks }
    },

    async top(request) {
      const names = readNames()
      return rowsOf(request).slice(0, request.limit).map(([id, value]) => ({ id, name: names[id] ?? '?', value }))
    },

    async rank(request) {
      const rows = rowsOf(request)
      const index = rows.findIndex(([id]) => id === request.player.id)
      return index < 0 ? null : { rank: index + 1, value: rows[index]![1] }
    },

    async rename({ player, name }) {
      const names = readNames()
      if (Object.hasOwn(names, player.id)) device.set(NAMES, { ...names, [player.id]: name })
    },

    async forget({ player }) {
      for (const name of device.names(BOARDS))
        device.set(name, Object.fromEntries(Object.entries(read(name)).map(([key, rows]) => [key, rows.filter(([id]) => id !== player.id)])))
      tidyNames()
    }
  }
}
