export type Format = 'points' | 'time' | 'cash' | 'count' | 'stage'
export type Period = 'today' | 'week' | 'all'
type Later<T> = T | Promise<T>

/** How a board is set up. Only `name` is needed. */
export interface BoardOptions {
  /** What players see. */
  name: string
  /** `points` (the default), `time` in milliseconds, `cash` in whole dollars, `count`, or `stage`. */
  format?: Format
  /** Which way is better: `low` for `time` and `high` for everything else, unless you say so. */
  better?: 'high' | 'low'
  /** Lower scores stay on the device. 1 unless you say so, 0 for `stage`, and none for `cash`. */
  min?: number
  /** For `count`: what is being counted, as in "12 rounds". */
  unit?: string
  /** For `stage`: the name of each stage, starting with stage 0. */
  labels?: string[]
  /** Raise it to start the board afresh. 1 unless you say so. */
  season?: number
  /** The best score your game already kept on this device, so that a lower one isn't called a new best. 0 for none. */
  best?: number
}

/** A board with every default filled in. */
export interface Board {
  id: string
  name: string
  format: Format
  better: 'high' | 'low'
  min: number | null
  unit?: string
  labels?: string[]
  season: number
  best?: number
}

/** A player as a storage sees them. */
export interface StoragePlayer {
  /** Public: it appears on boards. */
  id: string
  name: string
  /** Secret: it proves this is the same browser. Send it only to your own server, and store only a hash of it. */
  key: string
}

/** One row of a board, as a storage returns it. */
export interface StorageRow {
  id: string
  name: string
  value: number
}

export interface Ranks {
  today?: number
  week?: number
  all?: number
  /** Better than this player's best before it. */
  newBest?: boolean
}

export interface SaveRequest {
  game: string
  run: {
    /** The same each time a run is tried again. */
    id: string
    /** When the run ended, by the device's clock. */
    at: number
    /** What `start` returned. */
    ticket?: unknown
  }
  player: StoragePlayer
  /** Whole numbers by board id. */
  scores: Record<string, number>
  /** The boards in `scores`. */
  boards: Record<string, Board>
}

/** Where scores go. Only `save` and `top` are needed. A function that throws counts as being offline. */
export interface ScoreStorage {
  save(request: SaveRequest): Later<{ boards?: Record<string, Ranks> } | void>
  /** The best rows first, one for each player. */
  top(request: { game: string; board: Board; period: Period; limit: number }): Later<StorageRow[]>
  /** Called when play begins. Whatever it returns comes back to `save` as `run.ticket`. */
  start?(request: { game: string }): Later<unknown>
  /** The player's own place, for when they are outside the top rows. */
  rank?(request: { game: string; board: Board; period: Period; player: StoragePlayer }): Later<{ rank: number; value: number } | null>
  /**
   * Called before a new name is used. `separate`: someone else on this browser already has that name.
   * Return an `id` if your server chooses it, and `joined` if that player already existed there.
   */
  rename?(request: { game: string; player: StoragePlayer; name: string; separate: boolean }): Later<{ id?: string; name?: string; joined?: boolean } | void>
  /** Removes the player and all their scores. */
  forget?(request: { game: string; player: StoragePlayer }): Later<void>
  /** Names never leave this device, and the name form says so. */
  onDevice?: boolean
}

export type RunResult =
  /** On the board, with the ranks where they are known. */
  | { status: 'saved'; boards: Record<string, Ranks> }
  /** Waiting for the player to choose a name. */
  | { status: 'needs-name' }
  /** Not confirmed yet. It is kept on the device and sent when that is possible. */
  | { status: 'waiting'; reason: 'sending' | 'offline' | 'slow-down' }
  /** Only counts as a personal best on this device. */
  | { status: 'kept'; reason: 'below-min' | 'no-score' | 'skipped' | 'offline' | 'refused' }

export interface Run {
  /**
   * Call it when play ends, with whole numbers by board id. It always resolves: as soon as the results
   * are ready to show, and after 0.8 seconds at most.
   */
  finish(scores: Record<string, number>): Promise<RunResult>
}

export interface BoardRow extends StorageRow {
  rank: number
  /** Tells two players with one name apart. */
  tag: string
}

export interface BoardView {
  rows: BoardRow[]
  /** The current player's own place, if they have one. */
  me: { rank: number; value: number } | null
  /** True when the storage couldn't be reached. */
  offline: boolean
}

export interface TopOptions {
  period?: Period
  /** 1 to 50. 10 unless you say so. */
  limit?: number
}

export type NameResult = { ok: true } | { ok: false; reason: 'format' | 'refused' | 'offline' | 'slow-down' }
