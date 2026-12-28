import { mistake, warn } from '../boards.ts'
import { ScoreError, type ScoreErrorCode } from '../errors.ts'
import type { Ranks, ScoreStorage, StoragePlayer } from '../types.ts'

// What the service's answers mean here. Any other counts as being offline.
const CODES: Record<string, ScoreErrorCode> = {
  ticket_used: 'refused', ticket_expired: 'refused', ticket_invalid: 'refused', score_refused: 'refused', bad_request: 'refused', too_large: 'refused',
  handle_required: 'unknown-player', handle_refused: 'name-refused', slow_down: 'slow-down'
}

/** A service's address without what doesn't belong to it, so that every way to write it is the same. */
export function readUrl(url: unknown): string {
  try {
    const { protocol, origin, pathname } = new URL(url as string)
    if (/^https?:$/.test(protocol)) return (origin + pathname).replace(/\/+$/, '')
  } catch {
    // Not an address at all.
  }
  throw mistake("url needs the whole address of your service, such as 'https://scores.example.com'.")
}

// Sends scores to a scoring service. Only what is in ScoreStorage, as in anyone's own storage.
export function serviceStorage(address: string): ScoreStorage {
  async function ask(method: string, path: string, about: string, player?: StoragePlayer | null, body?: object): Promise<any> {
    const response = await fetch(`${address}/v1/${path}`, {
      method,
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        // Only ever here, because addresses end up in logs. Redirects aren't followed for the same reason.
        ...(player && { Authorization: `Player ${player.key}` })
      },
      body: body && JSON.stringify(body),
      redirect: 'error', credentials: 'omit', cache: 'no-store',
      signal: AbortSignal.timeout(8_000)
    }).catch(() => null)
    if (response?.status === 204) return
    const answer = await response?.json().catch(() => null)
    if (response?.ok && answer) return answer
    // A page on another site isn't told why it got no answer, and not being in the settings is the usual reason.
    const error = response ? answer?.error : 'origin_refused'
    const said = `${address} answered ${response?.status}${error ? ` ${error}` : ', but not like the scoring service. Check url.'}`
    if (error === 'bad_request') warn(said) // never the player's doing
    if (CODES[error]) throw new ScoreError(CODES[error])
    throw new Error(error === 'not_found' ? `${address} has no ${about}. Add it to games in its settings.`
      : error === 'origin_refused' ? `${address} can't be used from here. If it is running, and has https if this page does, add "${globalThis.origin}" to sites in its settings.` : said)
  }
  const board = (game: string, ...ids: string[]) => `board "${ids.join('" or "')}" for the game "${game}"`

  return {
    start: async ({ game }) => (await ask('POST', 'runs', `game "${game}"`, null, { game })).ticket,
    save: ({ game, run, player, scores }): Promise<{ boards?: Record<string, Ranks> }> =>
      ask('POST', 'scores', board(game, ...Object.keys(scores)), player, { ticket: run.ticket, scores }),
    top: async ({ game, board: { id }, period, limit }) =>
      (await ask('GET', `boards/${game}/${id}?period=${period}&limit=${limit}`, board(game, id))).rows
        .map((row: { id: string; handle: string; value: number }) => ({ id: row.id, name: row.handle, value: row.value })),
    async rank({ game, board: { id }, period, player }) {
      const own = await ask('GET', `boards/${game}/${id}/me?period=${period}`, board(game, id), player)
      return own.rank ? own : null
    },
    async rename({ player, name, separate }) {
      const { id, handle, joined } = await ask('PUT', 'player', '', player, { handle: name, fresh: separate })
      return { id, name: handle, joined }
    },
    forget: ({ player }) => ask('DELETE', 'player', '', player)
  }
}
