import type { Board, Format } from './types.ts'

const FORMATS: Format[] = ['points', 'time', 'cash', 'count', 'stage']
const FIELDS = ['name', 'format', 'better', 'min', 'unit', 'labels', 'season', 'best']
// These catch fake scores, so they belong where players can't read or change them.
const LIMITS = ['max', 'minSeconds', 'maxPerSecond']

export const ID = /^[a-z0-9-]{1,64}$/

export const mistake = (message: string) => new TypeError(`Scorecade: ${message}`)
export const warn = (message: string, ...more: unknown[]) => console.warn(`Scorecade: ${message}`, ...more)

/** The end of a message about a name that doesn't exist, with those that do. */
export const hasNo = (kind: string, name: unknown, all: string[] | object) =>
  `has no ${kind} called "${name}". Choose from: ${(Array.isArray(all) ? all : Object.keys(all)).join(', ')}.`

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// Fills in the defaults, or throws a message that says which board is wrong and what to change.
export function readBoards(input: unknown): Record<string, Board> {
  if (!isObject(input) || Object.keys(input).length === 0)
    throw mistake("createScores needs a list of boards, such as boards: { score: { name: 'High score' } }.")
  const boards: Record<string, Board> = Object.create(null)
  for (const [id, options] of Object.entries(input)) boards[id] = readBoard(id, options)
  return boards
}

function readBoard(id: string, options: unknown): Board {
  const wrong = (message: string) => mistake(`board "${id}" ${message}`)
  if (!ID.test(id)) throw wrong('needs a simpler id: lowercase letters, numbers and dashes.')
  if (!isObject(options) || typeof options.name !== 'string' || !options.name.trim())
    throw wrong(`needs a name, such as { name: 'High score' }.`)

  for (const field of Object.keys(options)) {
    if (LIMITS.includes(field)) throw wrong(`can't have ${field}. Limits belong in the service, not in the game.`)
    if (!FIELDS.includes(field)) throw wrong(hasNo('setting', field, FIELDS))
  }
  const { name, format = 'points', better = format === 'time' ? 'low' : 'high', unit, labels, season = 1, best } = options
  if (!FORMATS.includes(format as Format)) throw wrong(hasNo('format', format, FORMATS))
  if (better !== 'high' && better !== 'low') throw wrong(`needs better to be 'high' or 'low'.`)
  if (!Number.isSafeInteger(season) || (season as number) < 1) throw wrong('needs season to be a whole number from 1.')
  if (format === 'stage' && !(Array.isArray(labels) && labels.length > 0 && labels.every((label) => typeof label === 'string')))
    throw wrong(`needs a name for each stage, such as labels: ['Forest', 'Cave'].`)
  const min = options.min ?? (format === 'cash' ? null : format === 'stage' ? 0 : 1)
  if (min !== null && !Number.isSafeInteger(min)) throw wrong('needs min to be a whole number.')

  return {
    id, name, format: format as Format, better, min: min as number | null, season: season as number,
    ...(typeof unit === 'string' && { unit }),
    // It comes from the player's device, so anything odd in it is no reason to stop the game.
    ...(best && Number.isSafeInteger(best) ? { best: best as number } : {}),
    ...(format === 'stage' && { labels: [...(labels as string[])] })
  }
}
