import { mistake } from '../boards.ts'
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
    let response: Response
    try {
      response = await fetch(`${address}/v1/${path}`, {
        method,
        headers: {
          ...(body && { 'Content-Type': 'application/json' }),
          // Only ever here, because addresses end up in logs. Redirects aren't followed for the same reason.
          ...(player && { Authorization: `Player ${player.key}` })
        },
        body: body && JSON.stringify(body),
        redirect: 'error', credentials: 'omit', cache: 'no-store',
        signal: AbortSignal.timeout(8_000)
      })
    } catch {
      // Browsers don't tell a page why, and this is the usual reason.
      throw new Error(`${address} can't be reached. If it is running, add "${globalThis.location?.origin}" to sites in its settings.`)
    }
    const { ok, status } = response
    if (status === 204) return
    const answer = await response.json().catch(() => null)
    if (ok && answer) return answer
    const error = answer?.error
    if (CODES[error]) throw new ScoreError(CODES[error])
    throw new Error(error === 'not_found'
      ? `${address} has no ${about}. Add it to games in its settings.`
      : `${address} answered ${status}${error ? ` ${error}` : ', but not like the scoring service. Check url.'}`)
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
