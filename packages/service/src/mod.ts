import { PERIODS, periodKeys } from '../../scorecade/src/rules.ts'
import { readConfig } from './config.ts'
import { cleanName } from './names.ts'
import type { Store } from './store.ts'
import type { Period, ServiceConfig } from './types.ts'

type Row = Record<string, unknown>

export interface ModerateOptions {
  store: Store
  config: ServiceConfig
  /** Asks the person at the keyboard. Nothing changes unless it resolves to true. */
  confirm(question: string): boolean | Promise<boolean>
  /** Shows a message or a table. On the console unless you say so. */
  print?(what: string | Row[]): void
  now?(): number
}

const USAGE = `
  top <game> <board> [period]  the 50 best on a board: all (the default), week or today
  find <name>                  players with this in their name, and their all-time bests
  recent                       the last 30 runs
  flagged                      the last 30 runs by flagged players
  hide <run id>                take one run off every board, and bring back the best before it
  rename <player id> <name>    give a player another name
  block <player id>            hide a player and everything they post
  unblock <player id>          show them again
  delete <player id>           delete a player and everything stored about them, for good`

// Something the person typed that can't be done.
class Mistake extends Error {}

const hexId = (what: string, length: number, text: string | undefined) => {
  if (text?.length !== length || !/^[0-9a-f]+$/.test(text)) throw new Mistake(`A ${what} id is ${length} of the characters 0-9 and a-f.`)
  return text
}
const timeOf = (at: number) => new Date(at).toISOString().slice(0, 19).replace('T', ' ')

interface Change {
  question?: string
  preview: Row[]
  apply(): Promise<unknown>
}

/**
 * The owner's commands, for a script that passes what was typed: `moderate(process.argv.slice(2), { store, config, confirm })`.
 * It works on the store directly, so there is no admin page to attack. Resolves to 0, or to 1 if it couldn't.
 */
export async function moderate(words: string[], options: ModerateOptions): Promise<number> {
  const { store, config, confirm, now = Date.now, print = (what) => (typeof what === 'string' ? console.log(what) : console.table(what)) } = options
  const { games, ...naming } = readConfig(config)

  const listRuns = async (flagged: boolean): Promise<Row[]> =>
    (await store.mod.runs({ flagged, limit: 30 })).map(({ id, at, game, player, name, scores, flagged, blocked }) =>
      ({ time: timeOf(at), game, name, scores: JSON.stringify(scores), flagged, blocked, player, run: id }))

  async function changePlayer(id: string, apply: Change['apply']): Promise<Change> {
    const found = await store.mod.players({ id })
    return { preview: found.map(({ id, name, flagged, blocked, bests }) => ({ name, flagged, blocked, boards: bests.length, player: id })), apply }
  }
  const setBlocked = (text: string | undefined, blocked: boolean) => {
    const player = hexId('player', 16, text)
    return changePlayer(player, () => store.mod.block({ player, blocked }))
  }

  // How many words each takes, and what it does: rows to show, or a change to confirm.
  const commands: Record<string, [most: number, (words: string[]) => Promise<Row[] | Change>]> = {
    top: [3, async ([game = '', id = '', period = 'all']) => {
      const board = games.get(game)?.get(id)
      if (!board) throw new Mistake(`Which board? ${[...games].flatMap(([game, boards]) => [...boards.keys()].map((id) => `${game} ${id}`)).join(', ')}`)
      if (!PERIODS.includes(period as Period)) throw new Mistake('The period is today, week or all.')
      const rows = await store.mod.top({ board: board.key, period: periodKeys(now(), false)[period as Period], limit: 50 })
      return rows.map(({ value, name, at, flagged, player, run }) => ({ value, name, time: timeOf(at), flagged, player, run }))
    }],
    find: [Infinity, async (words) => {
      // Any part of a name, which may be a rude one.
      const text = words.join(' ').toLowerCase()
      if (!/^[a-z0-9 _-]{1,16}$/.test(text)) throw new Mistake('A name has 1 to 16 letters, numbers, spaces, _ or -.')
      const found = await store.mod.players({ text })
      return found.flatMap(({ id, name, flagged, blocked, bests }) =>
        (bests.length ? bests : [{ board: '', value: '', run: '' }]).map(({ board, value, run }) => ({ name, board, value, flagged, blocked, player: id, run })))
    }],
    recent: [0, () => listRuns(false)],
    flagged: [0, () => listRuns(true)],
    hide: [1, async ([text]) => {
      const run = hexId('run', 32, text)
      const changes = await store.mod.hide({ run, dry: true })
      return {
        preview: changes.map(({ board, period, name, now, after }) => ({ board, period, name, now, after: after ?? 'off the board' })),
        apply: () => store.mod.hide({ run, dry: false })
      }
    }],
    rename: [Infinity, async ([text, ...words]) => {
      const player = hexId('player', 16, text)
      const cleaned = await cleanName(words.join(' '), naming)
      if (!cleaned) throw new Mistake('That name would be refused.')
      return changePlayer(player, () => store.mod.rename({ player, ...cleaned }))
    }],
    block: [1, async ([text]) => setBlocked(text, true)],
    unblock: [1, async ([text]) => setBlocked(text, false)],
    delete: [1, async ([text]) => {
      const player = hexId('player', 16, text)
      const change = await changePlayer(player, () => store.mod.forget({ player }))
      return { ...change, question: 'Delete this player and everything stored about them? There is no way back.' }
    }]
  }

  const [command, ...rest] = words
  let result: Row[] | Change
  try {
    if (!command) throw new Mistake('Which command?')
    if (!Object.hasOwn(commands, command)) throw new Mistake(`There is no command called "${command}".`)
    const [most, run] = commands[command]!
    if (rest.length > most) throw new Mistake(`Too many words after ${command}.`)
    result = await run(rest)
  } catch (error) {
    if (!(error instanceof Mistake)) throw error
    print(`${error.message}\n${USAGE}`)
    return 1
  }

  if (Array.isArray(result)) {
    print(result.length > 0 ? result : 'Nothing to show.')
    return 0
  }
  if (result.preview.length === 0) {
    print('Nothing matches that id.')
    return 1
  }
  print(result.preview)
  if (!(await confirm(result.question ?? 'Change this?'))) {
    print('Nothing changed.')
    return 0
  }
  await result.apply()
  print('Done. Boards catch up within 15 seconds.')
  return 0
}
