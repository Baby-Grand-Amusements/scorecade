import type { BoardOptions } from '../../scorecade/src/types.ts'

export type { Board, BoardOptions, Format, Period, Ranks } from '../../scorecade/src/types.ts'

/** What catches fake scores. All of it is optional: refusing a real score is worse than accepting a fake one. */
export interface Limits {
  /** The highest score there can be. */
  max?: number
  /** The shortest run that can end with a score. */
  minSeconds?: number
  /** The most a player can score in a second, on average over the whole run. */
  maxPerSecond?: number
}

export interface GameSettings {
  /** The same list that the game passes to `createScores`. */
  boards: Record<string, BoardOptions>
  /** Limits by board id. */
  limits?: Record<string, Limits>
}

/** The service's settings. */
export interface ServiceConfig {
  /** The addresses your games are on, such as `https://me.github.io`. Pages anywhere else are refused. */
  sites: string[]
  /** Your games by id. */
  games: Record<string, GameSettings>
  /** Names nobody can take, besides "admin", "moderator" and the like. */
  reservedNames?: string[]
  /** Decides about a name instead of the built-in filter for rude words. */
  allowName?(name: string): boolean | Promise<boolean>
  /**
   * Also accepts pages opened from a file. Off unless you ask for it, because any website can pretend
   * to be one.
   */
  offlineCopies?: boolean
}
