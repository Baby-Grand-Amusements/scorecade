import type { Period, Ranks } from './types.ts'

/** One score of a run, ready to store. */
export interface StoreScore {
  /** The board's id in the game, which its ranks are returned under. */
  id: string
  /** The name its scores are stored under. It holds the game and the season. */
  board: string
  value: number
  /** Lower is always better. */
  sort: number
}

/**
 * Where a service keeps everything. The service makes the rules, and a store carries them out: every
 * time and number that matters is in the request.
 *
 * Each function is one step that happens completely or not at all, also when two requests arrive at
 * once. `storeTests` in `@scorecade/service/testing` checks all of it.
 */
export interface Store {
  /**
   * Gives a browser's player a name, and makes the player first if there is none.
   *
   * - A browser that owns its player renames them.
   * - A browser that joined someone else's player keeps them if the name is the same. Otherwise it gets
   *   a new player of its own.
   * - A browser that is new here joins the player with this name who was last seen on this connection, if
   *   that was at `rejoinSince` or later. With null it never joins anyone.
   *
   * `boards` are those that show the player and now need their new name. Empty for a new player.
   */
  setName(request: {
    /** A hash of the browser's key. */
    keyHash: string
    name: string
    /** The name as it is compared: two spellings of one name are the same here. */
    fold: string
    /** A hash of the network, browser and system. */
    conn: string
    now: number
    /** The id for a player who has to be made. */
    newId: string
    rejoinSince: number | null
    /** A new player is flagged if this connection already made `from` players at `since` or later. */
    flag: { since: number; from: number }
  }): Promise<{ id: string; name: string; joined: boolean; boards: string[] }>

  /**
   * Stores a run and answers with its ranks, for each of the player's boards and periods where it is
   * their best. The same run again gets the same answer and changes nothing, and another player's run is
   * `used`. A hidden best counts as none.
   */
  saveRun(request: {
    id: string
    game: string
    keyHash: string
    conn: string
    now: number
    periods: Record<Period, string>
    scores: StoreScore[]
    /** How many replaced bests to remember for each player, board and period, so that hiding can bring them back. */
    keep: number
  }): Promise<{ boards: Record<string, Ranks> } | { error: 'unknown-player' | 'used' }>

  /** The best rows first, one for each player. The earlier of two equal scores is first. */
  top(request: { board: string; period: string; limit: number }): Promise<{ id: string; name: string; value: number }[]>

  /** The player's own place. Hidden and blocked players still see theirs. Counting may stop at 1,000. */
  standing(request: { board: string; period: string; keyHash: string }): Promise<{ rank: number; value: number } | null>

  /**
   * Removes the player and their scores. A browser that only joined them lets go instead. Their runs stay
   * `used`. `boards` are those that they were removed from.
   */
  forget(request: { keyHash: string }): Promise<{ boards: string[] }>

  /** Deletes what is older than these: runs, connection hashes, and the days and weeks before the ones named. */
  cleanup(request: { runsBefore: number; connectionsBefore: number; firstDay: string; firstWeek: string }): Promise<void>

  /** What the moderation commands need. */
  mod: {
    /** A board as players see it, with the ids to act on. */
    top(request: { board: string; period: string; limit: number }): Promise<ModScore[]>
    /** Players whose compared name has this in it, or the one with this id, and their all-time bests. */
    players(request: { text: string } | { id: string }): Promise<ModPlayer[]>
    /** The newest runs first. */
    runs(request: { flagged: boolean; limit: number }): Promise<ModRun[]>
    /** Takes a run off every board and brings back the best before it. `dry` only says what would happen. */
    hide(request: { run: string; dry: boolean }): Promise<ModChange[]>
    /** False if there is no such player. */
    rename(request: { player: string; name: string; fold: string }): Promise<boolean>
    /** Hides a player and everything they post, or shows them again. False if there is no such player. */
    block(request: { player: string; blocked: boolean }): Promise<boolean>
    /** Removes a player as `forget` does, whichever browser they use. False if there is no such player. */
    forget(request: { player: string }): Promise<boolean>
  }
}

export interface ModScore { value: number; name: string; at: number; flagged: boolean; player: string; run: string }
export interface ModPlayer { id: string; name: string; flagged: boolean; blocked: boolean; bests: { board: string; value: number; run: string }[] }
export interface ModRun { id: string; at: number; game: string; player: string; name: string; scores: Record<string, number>; flagged: boolean; blocked: boolean }
/** `after` is null when the player is left with nothing on that board. */
export interface ModChange { board: string; period: string; name: string; now: number; after: number | null }
