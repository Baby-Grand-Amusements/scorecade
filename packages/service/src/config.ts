import { hasNo, ID, isObject, mistake, readBoards } from '../../scorecade/src/boards.ts'
import type { Board } from '../../scorecade/src/types.ts'
import type { Limits, ServiceConfig } from './types.ts'

/** A board with its defaults filled in, its limits, and the name its scores are stored under. */
export interface ServiceBoard extends Board {
  key: string
  limits: Limits
}

export interface Config extends Pick<ServiceConfig, 'reservedNames' | 'allowName'> {
  sites: Set<string>
  games: Map<string, Map<string, ServiceBoard>>
  offlineCopies: boolean
}

const SETTINGS = ['sites', 'games', 'reservedNames', 'allowName', 'offlineCopies']
const GAME_SETTINGS = ['boards', 'limits']
const LIMITS = ['max', 'minSeconds', 'maxPerSecond']

// Fills in the defaults, or throws a message that says what is wrong and what to change.
export function readConfig(input: unknown): Config {
  if (!isObject(input)) throw mistake('the service needs its settings, such as { sites: [\'https://me.github.io\'], games: { … } }.')
  for (const setting of Object.keys(input)) if (!SETTINGS.includes(setting)) throw mistake(`the service ${hasNo('setting', setting, SETTINGS)}`)
  const { sites, games, reservedNames, allowName, offlineCopies = false } = input

  if (!Array.isArray(sites))
    throw mistake("sites needs a list of the addresses your games are on, such as sites: ['https://me.github.io'].")
  sites.forEach(checkSite)
  if (!isObject(games) || Object.keys(games).length === 0)
    throw mistake("games needs a list of games, such as games: { 'my-game': { boards } }.")
  if (reservedNames !== undefined && !(Array.isArray(reservedNames) && reservedNames.every((name) => typeof name === 'string')))
    throw mistake("reservedNames needs a list of names, such as ['My Studio'].")
  if (allowName !== undefined && typeof allowName !== 'function') throw mistake('allowName needs to be a function.')
  if (typeof offlineCopies !== 'boolean') throw mistake('offlineCopies needs to be true or false.')

  return {
    sites: new Set(sites as string[]),
    games: new Map(Object.entries(games).map(([id, game]) => [id, readGame(id, game)])),
    reservedNames: reservedNames as string[] | undefined,
    allowName: allowName as Config['allowName'],
    offlineCopies
  }
}

// Browsers send a page's address without its path, so anything else would never match.
function checkSite(site: unknown) {
  const wrong = (message: string) => mistake(`in sites, ${JSON.stringify(site)} ${message}`)
  const text = String(site)
  if (/^(null$|file:)/.test(text)) throw wrong('stands for pages opened from a file. Use offlineCopies: true.')
  if (text.includes('*')) throw wrong("can't have a *. List each address.")
  const full = /^[\w-]+:/.test(text) && !/^[\w.-]+:\d/.test(text) ? text : `https://${text}`
  const url = typeof site === 'string' && URL.canParse(full) ? new URL(full) : null
  if (!url || !/^https?:$/.test(url.protocol)) throw wrong("isn't a web address, such as 'https://me.github.io'.")
  if (full !== text) throw wrong(`isn't a full address. Use "${url.origin}".`)
  if (url.origin !== text) throw wrong(`has more than browsers send. Use "${url.origin}".`)
}

function readGame(id: string, input: unknown): Map<string, ServiceBoard> {
  if (!ID.test(id)) throw mistake(`the game "${id}" needs a simpler id: lowercase letters, numbers and dashes.`)
  if (!isObject(input) || !isObject(input.boards) || Object.keys(input.boards).length === 0)
    throw mistake(`the game "${id}" needs boards, the same list that the game uses.`)
  for (const setting of Object.keys(input))
    if (!GAME_SETTINGS.includes(setting)) throw mistake(`the game "${id}" ${hasNo('setting', setting, GAME_SETTINGS)}`)

  for (const [board, options] of Object.entries(input.boards))
    for (const limit of LIMITS)
      if (isObject(options) && limit in options)
        throw mistake(`game "${id}": ${limit} for "${board}" goes beside boards, as limits: { ${board}: { ${limit}: ${options[limit]} } }.`)
  let boards: Record<string, Board>
  try {
    boards = readBoards(input.boards)
  } catch (error) {
    throw mistake(`game "${id}": ${(error as Error).message.replace(/^Scorecade: /, '')}`)
  }

  const limits = input.limits ?? {}
  if (!isObject(limits)) throw mistake(`game "${id}": limits need to be a list by board, such as { score: { max: 100000 } }.`)
  for (const board of Object.keys(limits)) if (!Object.hasOwn(boards, board)) throw mistake(`game "${id}" ${hasNo('board', board, boards)}`)
  return new Map(Object.values(boards).map((board) =>
    [board.id, { ...board, key: `${id}/${board.id}@${board.season}`, limits: readLimits(id, board, limits[board.id]) }]))
}

function readLimits(game: string, board: Board, input: unknown = {}): Limits {
  const wrong = (message: string) => mistake(`game "${game}": ${message}`)
  if (!isObject(input)) throw wrong(`limits for "${board.id}" need to be a list, such as { max: 100000 }.`)
  for (const limit of Object.keys(input)) if (!LIMITS.includes(limit)) throw wrong(`"${board.id}" ${hasNo('limit', limit, LIMITS)}`)
  const { max } = input
  if (max !== undefined && !Number.isSafeInteger(max)) throw wrong(`max for "${board.id}" needs to be a whole number.`)
  if (max !== undefined && board.min !== null && (max as number) < board.min)
    throw wrong(`max for "${board.id}" is below the lowest score it takes, ${board.min}.`)
  for (const limit of ['minSeconds', 'maxPerSecond'])
    if (input[limit] !== undefined && !(Number.isFinite(input[limit]) && (input[limit] as number) > 0))
      throw wrong(`${limit} for "${board.id}" needs to be a number above 0.`)
  return input as Limits
}
