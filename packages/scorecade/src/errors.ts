/** What a storage can say. Anything else it throws counts as being offline, and the run is tried again later. */
export type ScoreErrorCode =
  /** Never try this run again. */
  | 'refused'
  /** This name isn't allowed. For `rename`. */
  | 'name-refused'
  /** The storage no longer knows this player, so ask for a name again. */
  | 'unknown-player'
  /** Too many requests. Try again later. */
  | 'slow-down'

export class ScoreError extends Error {
  readonly code: ScoreErrorCode
  constructor(code: ScoreErrorCode, message: string = code) {
    super(message)
    this.name = 'ScoreError'
    this.code = code
  }
}

const CODES = ['refused', 'name-refused', 'unknown-player', 'slow-down']

// By its code rather than its class, so that a second copy of this package works too.
export function codeOf(error: unknown): ScoreErrorCode | 'offline' {
  const code = (error as { code?: unknown } | null)?.code
  return CODES.includes(code as string) ? (code as ScoreErrorCode) : 'offline'
}
