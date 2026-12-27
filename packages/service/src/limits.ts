export interface LimitRequest {
  /** What is being counted: writes by a player, a connection or a network, or new runs from a network. */
  name: keyof typeof LIMITS
  /** Whom it is counted for. A hash, never an address or a player's key. */
  key: string
  /** How many are allowed… */
  limit: number
  /** …in this many seconds. */
  seconds: number
}

/** Counts a request, and says whether it is still allowed. */
export type Limiter = (request: LimitRequest) => boolean | Promise<boolean>

/** The network limits are loose, because a whole school can share one. */
export const LIMITS = {
  player: { limit: 12, seconds: 60 },
  connection: { limit: 120, seconds: 60 },
  network: { limit: 300, seconds: 60 },
  runs: { limit: 600, seconds: 60 }
}

// Counts in memory, afresh every minute. Enough for one server. Several each count on their own.
export function memoryLimiter(now: () => number, counts = new Map<string, number>()): (request: LimitRequest) => boolean {
  let current: number
  return ({ name, key, limit, seconds }) => {
    const minute = Math.floor(now() / (seconds * 1000))
    if (minute !== current) counts.clear()
    current = minute
    const id = `${name} ${key}`
    const count = (counts.get(id) ?? 0) + 1
    counts.set(id, count)
    return count <= limit
  }
}
