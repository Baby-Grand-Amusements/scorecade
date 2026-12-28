import { hasNo, ID, isObject, mistake, readBoards, warn } from './boards.ts'
import { type Device, safeStorage } from './device.ts'
import { codeOf } from './errors.ts'
import { formatScore } from './format.ts'
import { foldName, tagOf, tidyName } from './names.ts'
import { createPlayers, isNamed, type NamedPlayer, newId, validKey } from './players.ts'
import { createPoller, type Kept, type Poller } from './poller.ts'
import { sortValue } from './rules.ts'
import { browserStorage } from './storages/browser.ts'
import { readUrl, serviceStorage } from './storages/service.ts'
import { readText, type Text } from './text.ts'
import type {
  Board, BoardOptions, BoardRow, BoardView, NameResult, Ranks, Run, RunResult, SaveRequest, ScoreStorage, StoragePlayer, TopOptions
} from './types.ts'

export interface ScoresOptions {
  /** Your game's id: lowercase letters, numbers and dashes. */
  game: string
  /** The boards by id, such as `{ score: { name: 'High score' } }`. */
  boards: Record<string, BoardOptions>
  /** The address of your scoring service, such as `https://scores.example.com`. Then everyone shares the boards. */
  url?: string
  /** Your own way to keep scores, instead of `url`. Without either, they stay in this browser. */
  storage?: ScoreStorage
  /** What everything is saved under in the browser. Games that use the same name share their players. */
  savedAs?: string
  /** Any wording to change, or translate. */
  text?: Partial<Text>
}

export interface Scores extends EventTarget {
  readonly game: string
  readonly boards: Readonly<Record<string, Board>>
  /** The newest run's result, while whoever played it is the current player. A `change` event says when it moves on. */
  readonly latest: RunResult | null
  /** Who is playing, once they have a name. */
  readonly player: { id: string; name: string; tag: string } | null
  /** Everyone who has played on this browser, up to five. */
  readonly players: { name: string | null; active: boolean }[]

  /** Call it when play begins. */
  start(): Run
  /** Loads a board once. */
  top(board: string, options?: TopOptions): Promise<BoardView>
  /** Draws a board now and whenever it changes, until you call what it returns. */
  watch(board: string, options: TopOptions, draw: (view: BoardView) => void): () => void
  /** The best score on this device. */
  best(board: string): number | null
  /** A score the way this board shows it. */
  format(board: string, value: number | null): string

  setName(name: string): Promise<NameResult>
  /** Keeps the last run off the board, instead of choosing a name. */
  skip(): void
  /** Someone else is playing. Returns a way to take that back, until they finish a run or choose a name. */
  newPlayer(): () => void
  /** Goes back to one of `players`, by its place in the list. */
  switchPlayer(index: number): void
  /** Removes the current player and their scores. */
  forgetPlayer(): Promise<{ ok: true; unlinked?: true } | { ok: false; reason: 'offline' | 'slow-down' | 'unsupported' }>
}

/** Something on the page that shows results, which `finish` waits for. */
export interface View {
  finishing(): void
  ready(boards: string[]): Promise<void>
  finished(): void
}

// What the components need and games don't.
interface Inside {
  text: Text
  onDevice: boolean
  canForget: boolean
  views: Set<View>
  /** A run has just ended and its results aren't ready to show yet. */
  readonly finishing: boolean
  /** The boards in the newest run. A new list for each run. */
  readonly played: string[]
  /** Resolves once a board that is being watched shows its newest answer. */
  settled(board: string, options: TopOptions): Promise<void>
  /** Resolves once the boards show what a player just changed, or when that takes too long. */
  shown(): Promise<void>
}
const insides = new WeakMap<Scores, Inside>()
export const inside = (scores: Scores) => insides.get(scores)!

const FUNCTIONS = ['save', 'top', 'start', 'rank', 'rename', 'forget'] as const
const OPTIONS = ['game', 'boards', 'url', 'storage', 'savedAs', 'text']

const READY_MS = 800
const START_MS = 5_000
const ANSWER_MS = 8_000
const KEEP_MS = 300_000
const DAY = 86_400_000
const MOST_WAITING = 20

interface WaitingRun {
  game: string
  scores: Record<string, number>
  key: string
  at: number
  ticket?: unknown
}
type Answer<T> = { ok: true; value: T } | { ok: false; error: ReturnType<typeof codeOf> }

const isRanked = (value: unknown) => isObject(value) && Number.isSafeInteger(value.rank) && Number.isSafeInteger(value.value)
// Some servers number their players.
const isText = (value: unknown) => ['string', 'number'].includes(typeof value)
const isRow = (row: unknown) => isObject(row) && isText(row.id) && Number.isSafeInteger(row.value)

// Gives something time to finish, but never more than players would notice.
export async function soon(work: Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([work.catch(console.error), new Promise((resolve) => { timer = setTimeout(resolve, READY_MS) })])
  clearTimeout(timer)
}

export const isSending = (result: RunResult | null) => (result as { reason?: string } | null)?.reason === 'sending'

export const limitOf = (limit: unknown) => Math.min(50, Math.max(1, Math.floor(Number(limit)) || 10))

export function readOptions(options: unknown) {
  if (!isObject(options) || typeof options.game !== 'string')
    throw mistake(`createScores needs your game's id, such as { game: 'my-game', boards: { score: { name: 'High score' } } }.`)
  const { game, url, storage, savedAs } = options
  if (!ID.test(game)) throw mistake(`the game "${game}" needs a simpler id: lowercase letters, numbers and dashes.`)
  for (const option of Object.keys(options))
    if (!OPTIONS.includes(option)) throw mistake(`createScores ${hasNo('option', option, OPTIONS)}`)
  if (storage !== undefined) {
    // Only the first two have to be there.
    FUNCTIONS.forEach((name, index) => {
      const given = (storage as Record<string, unknown> | null)?.[name]
      if (typeof given !== 'function' && (index < 2 || given !== undefined)) throw mistake(`storage.${name} needs to be a function.`)
    })
  }
  const address = url === undefined ? null : readUrl(url)
  if (address && storage) throw mistake('use url or storage, not both.')
  if (savedAs !== undefined && (typeof savedAs !== 'string' || !savedAs)) throw mistake('savedAs needs to be a name.')
  return {
    game,
    boards: readBoards(options.boards),
    storage: address ? serviceStorage(address) : (storage as ScoreStorage | undefined),
    // A name that was given for this device only must not reach a server that the game gets later. So those
    // are kept apart, and the player is asked again.
    savedAs: (savedAs as string | undefined) ?? `scorecade:v1:${address ?? game}${!storage || (storage as ScoreStorage).onDevice ? '' : '/storage'}`,
    text: readText(options.text)
  }
}

export function createClient({ game, boards, storage: given, savedAs, text }: ReturnType<typeof readOptions>): Scores {
  const PLAYERS = `${savedAs}:players`
  const PENDING = `${savedAs}:pending:`
  const BEST = `${savedAs}:best:`

  const device: Device = safeStorage(() => globalThis.localStorage)
  const storage: ScoreStorage = given ?? browserStorage({ device, prefix: savedAs, now: Date.now })
  const players = createPlayers(device, PLAYERS)
  const boardOf = (id: string): Board | undefined => boards[id]

  const scores = new EventTarget() as Scores
  const views = new Set<View>()
  const pollers = new Map<string, Poller & { board: string; ask(): void }>()
  const kept = new Map<string, Kept>() // the last answers for boards that nobody is watching now
  const sending = new Map<string, Promise<RunResult>>() // by run id
  let delivering: Promise<void> | undefined // the runs of whoever was chosen last

  let latest: RunResult | null = null
  let newest: Run | null = null // the run most recently finished
  let finishing: Run | null = null // the same run, until its results are ready to show
  let current: string | null = null // its id, once it is saved on the device
  let copy: WaitingRun // and what was saved
  let shown: Run | null = null // the run that "latest" is about
  let owner: string | undefined // the key of whoever played it
  let naming: { name: string; answer: Promise<NameResult> } | null = null

  const changed = () => scores.dispatchEvent(new Event('change'))
  function show(result: RunResult) {
    if (shown === newest && isSending(result) && isSending(latest)) return
    shown = newest
    latest = result
    changed()
  }

  // Asks the storage for something. Always answers, even if the storage throws or never does.
  const failing = new Set<string>()
  async function ask<Name extends (typeof FUNCTIONS)[number]>(
    name: Name, request: Parameters<NonNullable<ScoreStorage[Name]>>[0], limit = ANSWER_MS
  ): Promise<Answer<Awaited<ReturnType<NonNullable<ScoreStorage[Name]>>>>> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const value = await Promise.race([
        (async () => (storage[name] as (request: unknown) => unknown)(request))(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${limit / 1000} seconds`)), limit) })
      ])
      if (name === 'top' && !Array.isArray(value)) throw new TypeError('it needs to return a list of rows')
      if (name === 'rank' && (value ?? null) !== null && !isRanked(value)) throw new TypeError('it needs to return { rank, value } or null')
      failing.delete(name)
      return { ok: true, value: value as never }
    } catch (error) {
      const code = codeOf(error)
      if (code === 'offline' && !failing.has(name)) {
        failing.add(name)
        warn(`storage.${name} failed, so scores stay on this device for now.`, error)
      }
      return { ok: false, error: code }
    } finally {
      clearTimeout(timer)
    }
  }
  const asPlayer = ({ id, handle, key }: { id: string | null; handle: string | null; key: string }): StoragePlayer =>
    ({ id: id ?? newId(), name: handle ?? '', key })

  // Runs waiting to be saved, one entry each so that two tabs can't overwrite each other.

  function readRun(id: string): WaitingRun | null {
    const run = device.get(PENDING + id) as WaitingRun | null
    return isObject(run) && isObject(run.scores) && validKey(run.key) ? run : null
  }
  const waiting = () =>
    device.names(PENDING)
      .map((name) => ({ id: name.slice(PENDING.length), run: readRun(name.slice(PENDING.length)) }))
      .filter((entry): entry is { id: string; run: WaitingRun } => entry.run !== null)
      .sort((a, b) => (a.run.at || 0) - (b.run.at || 0))
  const dropRun = (id: string) => device.remove(PENDING + id)
  // Past twenty, the oldest go. But only those that were beaten since on every board they count for, which
  // can't matter any more, or a best score would be lost while its player hasn't chosen a name.
  function makeRoom() {
    const own = waiting().filter(({ run }) => run.game === game)
    const beaten = own.filter(({ run }, index) => Object.entries(run.scores).every(([id, value]) => {
      const board = boardOf(id)
      return !board || own.some((later, place) => place > index && later.run.key === run.key &&
        Number.isSafeInteger(later.run.scores[id]) && !isBetter(board, value, later.run.scores[id]))
    }))
    beaten.slice(0, Math.max(0, own.length - MOST_WAITING)).forEach(({ id }) => dropRun(id))
  }
  const canClaim = (id: string | null): id is string => id !== null && !sending.has(id) && readRun(id) !== null
  function giveRun(id: string, key: string) {
    device.set(PENDING + id, { ...(readRun(id) ?? copy), key })
    if (id === current) owner = key
  }

  function send(id: string): Promise<RunResult> {
    let answer = sending.get(id)
    if (!answer) {
      answer = trySend(id).finally(() => sending.delete(id))
      sending.set(id, answer)
    }
    return answer
  }

  async function trySend(id: string): Promise<RunResult> {
    const offline: RunResult = { status: 'waiting', reason: 'offline' }
    const run = readRun(id)
    if (!run) return offline
    const values = Object.fromEntries(Object.entries(run.scores).filter(([board, value]) => boardOf(board) && Number.isSafeInteger(value)))
    const player = players.read().list.find((entry) => entry.key === run.key)
    // Its boards were taken out of the game, or its player isn't on this browser any more.
    if (Object.keys(values).length === 0 || !player) {
      dropRun(id)
      return offline
    }
    if (!isNamed(player)) return { status: 'needs-name' }

    if (id === current) show({ status: 'waiting', reason: 'sending' })
    const request: SaveRequest = {
      game,
      run: { id, at: run.at, ...(run.ticket !== undefined && { ticket: run.ticket }) },
      player: asPlayer(player),
      scores: values,
      boards: Object.fromEntries(Object.keys(values).map((board) => [board, boardOf(board)!]))
    }
    const answer = await ask('save', request)
    const result = answer.ok ? await saved(id, player, values, answer.value) : unsaved(id, run, answer.error)
    if (id === current) show(result)
    return result
  }

  async function saved(id: string, player: NamedPlayer, values: Record<string, number>, answer: { boards?: Record<string, Ranks> } | void): Promise<RunResult> {
    dropRun(id)
    refreshBoards(Object.keys(values))
    const ranks: Record<string, Ranks> = {}
    for (const [board, value] of Object.entries(values)) {
      const given = answer?.boards?.[board] ?? { ...(await rankFromTop(board, player)), ...(newBests.get(id)?.has(board) && { newBest: true }) }
      ranks[board] = isBetter(boardOf(board)!, value, boardOf(board)!.best) ? given : { ...given, newBest: false }
    }
    newBests.delete(id)
    return { status: 'saved', boards: ranks }
  }

  // For a storage that doesn't say. Only for players among the top rows.
  async function rankFromTop(board: string, player: NamedPlayer): Promise<Ranks> {
    const { rows } = await loadBoard(board, { period: 'today', limit: 50 }, false)
    const row = rows.find(({ id }) => id === player.id)
    return row ? { today: row.rank } : {}
  }

  function unsaved(id: string, run: WaitingRun, error: ReturnType<typeof codeOf>): RunResult {
    if (error === 'unknown-player') {
      players.describe(run.key, null)
      return { status: 'needs-name' }
    }
    if (error === 'refused') {
      dropRun(id)
      return { status: 'kept', reason: 'refused' }
    }
    if (Date.now() - run.at > DAY) {
      dropRun(id)
      return { status: 'kept', reason: 'offline' }
    }
    return { status: 'waiting', reason: error === 'slow-down' ? 'slow-down' : 'offline' }
  }

  // One at a time, the run on screen first, unless saving takes no time: then in the order they were played,
  // so that its ranks take the others into account. After one that has to wait, only those without one of its boards
  // are tried: it may be the board that the storage doesn't know. Those of a player without a name go on waiting.
  async function sendWaiting(key?: string) {
    const ids = waiting().filter(({ run }) => run.game === game && (!key || run.key === key)).map(({ id }) => id)
    if (!storage.onDevice && current && ids.includes(current)) ids.unshift(...ids.splice(ids.indexOf(current), 1))
    const stuck: string[][] = []
    for (const id of ids) {
      const played = Object.keys(readRun(id)?.scores ?? {})
      if (stuck.some((boards) => boards.every((board) => played.includes(board)))) continue
      const result = await send(id)
      if (result.status !== 'waiting' || !readRun(id)) continue
      if (result.reason === 'slow-down') return
      stuck.push(played)
    }
  }

  // Starting and finishing

  let lastPlayed: string[] = []
  const newBests = new Map<string, Set<string>>() // for storages that don't say

  function start(): Run {
    const ticket = storage.start ? ask('start', { game }, START_MS) : null
    let finished: Promise<RunResult> | undefined
    const run: Run = {
      finish(values) {
        finished ??= finishInTime(run, ticket, values)
        return finished
      }
    }
    return run
  }

  // Waits until the results are ready to show, but never for long.
  async function finishInTime(run: Run, ticket: ReturnType<typeof ask<'start'>> | null, values: unknown): Promise<RunResult> {
    let result: RunResult = { status: 'waiting', reason: 'sending' }
    newest = finishing = run
    views.forEach((view) => view.finishing())
    const ready = async () => {
      result = await finish(run, ticket, values)
      // Some may only be put on the page in the meantime.
      const told = new Set<View>()
      while (finishing === run) {
        const next = [...views].filter((view) => !told.has(view))
        if (next.length === 0) return
        await Promise.all(next.map((view) => told.add(view) && view.ready(lastPlayed)))
      }
    }
    await soon(ready())
    if (finishing === run) {
      finishing = null
      views.forEach((view) => view.finished())
    }
    return result
  }

  async function finish(run: Run, asked: ReturnType<typeof ask<'start'>> | null, values: unknown): Promise<RunResult> {
    current = null
    owner = players.active()?.key
    const answer = (result: RunResult) => {
      if (newest === run) show(result)
      return result
    }
    const real = realScores(values)
    const bests = new Set(real.filter(([board, value]) => keepBest(board, value)).map(([board]) => board.id))
    const worthy = real.filter(([{ min }, value]) => min === null || value >= min)
    if (worthy.length === 0) return answer({ status: 'kept', reason: real.length > 0 ? 'below-min' : 'no-score' })
    lastPlayed = worthy.map(([board]) => board.id)

    answer({ status: 'waiting', reason: 'sending' })
    const ticket = asked ? await asked : null
    if (ticket && !ticket.ok) return answer({ status: 'kept', reason: 'offline' })
    const id = newId()
    const player = players.ensure()
    const saved: WaitingRun = {
      game, scores: Object.fromEntries(worthy.map(([board, value]) => [board.id, value])), key: player.key, at: Date.now(),
      ...(ticket && { ticket: ticket.value })
    }
    // Saved before it is sent, so closing the page now doesn't lose it.
    device.set(PENDING + id, saved)
    newBests.set(id, bests)
    makeRoom()
    if (newest === run) [current, copy, owner] = [id, saved, player.key]
    return isNamed(player) ? send(id) : answer({ status: 'needs-name' })
  }

  // The scores that mean something here. The rest are mistakes in the game, so they are pointed out. None at all
  // is fine: a lost race has no time.
  function realScores(values: unknown): [Board, number][] {
    const all = isObject(values) ? Object.entries(values) : []
    if (!isObject(values)) warn(`finish needs at least one score, such as { ${Object.keys(boards)[0]}: 100 }.`)
    return all.flatMap(([id, value]): [Board, number][] => {
      const board = boardOf(id)
      if (!board) warn(`this game ${hasNo('board', id, boards)}`)
      else if (!Number.isSafeInteger(value)) warn(`the score ${JSON.stringify(value) ?? value} for "${id}" isn't a whole number.`)
      else return [[board, value as number]]
      return []
    })
  }

  const bestName = (board: Board) => `${BEST}${game}/${board.id}@${board.season}`
  function best(id: string): number | null {
    const board = boardOf(id)
    const value = board && device.get(bestName(board))
    const own = Number.isSafeInteger(value) ? (value as number) : null
    return board?.best !== undefined && isBetter(board, board.best, own) ? board.best : own
  }
  const isBetter = (board: Board, value: number, old?: number | null) => (old ?? null) === null || sortValue(board, value) < sortValue(board, old!)
  function keepBest(board: Board, value: number): boolean {
    const better = isBetter(board, value, best(board.id))
    if (better) device.set(bestName(board), value)
    return better
  }

  // Players

  function setName(name: string): Promise<NameResult> {
    if (naming) return naming.name === name ? naming.answer : naming.answer.then(() => setName(name))
    const answer = rename(name).finally(() => { naming = null })
    naming = { name, answer }
    return answer
  }

  async function rename(input: string): Promise<NameResult> {
    const name = tidyName(input)
    if (!name) return { ok: false, reason: 'format' }
    const player = players.ensure()
    const about = asPlayer(player)
    // Someone else on this browser has this name, so a server must not take us for them.
    const separate = players.read().list.some((other) => other.key !== player.key && other.handle && foldName(other.handle) === foldName(name))
    const answer: Answer<{ id?: string; name?: string; joined?: boolean } | void> =
      storage.rename ? await ask('rename', { game, player: about, name, separate }) : { ok: true, value: undefined }
    if (!answer.ok) {
      const reason = answer.error === 'slow-down' ? 'slow-down' : answer.error === 'offline' ? 'offline' : 'refused'
      return { ok: false, reason }
    }
    const { id, name: handle, joined = false } = answer.value ?? {}
    players.describe(player.key, { id: String(id ?? about.id), handle: String(handle ?? name), joined })
    // The run on screen is theirs, also if another tab has just removed it along with the player.
    if (latest?.status === 'needs-name' && current && !sending.has(current)) giveRun(current, player.key)
    playersChanged()
    delivering = sendWaiting(player.key)
    if (storage.onDevice) await delivering // it takes no time, so whoever asks for the board next gets all of it
    return { ok: true }
  }

  // The run that just ended goes with the new player, unless it is already saved.
  function newPlayer(): () => void {
    const before = players.active()
    if (before && !before.handle) return () => {}
    const { key } = players.add()
    const [run, result] = [newest, latest]
    const claimed = canClaim(current)
    if (claimed) {
      giveRun(current!, key)
      latest = { status: 'needs-name' }
    }
    playersChanged()
    return () => {
      const { list, active } = players.read()
      const index = list.findIndex((player) => player.key === before?.key)
      if (index < 0 || active?.key !== key || active.handle || newest !== run) return
      if (claimed) latest = result
      switchPlayer(index)
    }
  }

  function switchPlayer(index: number) {
    const all = players.read()
    const player = all.list[index]
    if (!player || player === all.active) return
    // A player who never chose a name isn't kept. Their waiting runs go to the one chosen now.
    const nameless = all.list.filter((entry) => !entry.handle && entry !== player).map((entry) => entry.key)
    all.list = all.list.filter((entry) => !nameless.includes(entry.key))
    players.use(all, player)
    players.write(all)
    for (const { id, run } of waiting()) if (nameless.includes(run.key) && canClaim(id)) giveRun(id, player.key)
    if (canClaim(current)) giveRun(current, player.key)
    playersChanged()
    if (player.handle) delivering = sendWaiting(player.key)
  }

  const forgetPlayer: Scores['forgetPlayer'] = async () => {
    const player = players.active()
    if (!player) return { ok: true }
    if (isNamed(player)) {
      if (!storage.forget) return { ok: false, reason: 'unsupported' }
      const answer = await ask('forget', { game, player: asPlayer(player) })
      if (!answer.ok) return { ok: false, reason: answer.error === 'slow-down' ? 'slow-down' : 'offline' }
    }
    const all = players.read()
    all.list = all.list.filter((entry) => entry.key !== player.key)
    if (all.active?.key === player.key) all.active = null
    players.write(all)
    for (const { id, run } of waiting()) if (run.key === player.key) dropRun(id)
    latest = null
    playersChanged()
    // A browser that joined an existing player can't delete them, only let go of them.
    return player.joined ? { ok: true, unlinked: true } : { ok: true }
  }

  function skip() {
    if (latest?.status !== 'needs-name') return
    if (canClaim(current)) dropRun(current)
    show({ status: 'kept', reason: 'skipped' })
  }

  // Boards

  async function loadBoard(id: string, { period = 'today', limit }: TopOptions = {}, own = true): Promise<BoardView & { sure: boolean }> {
    const board = boardOf(id)
    if (!board) return { rows: [], me: null, offline: true, sure: false }
    const active = own ? players.active() : null
    const player = isNamed(active) ? active : null
    const most = limitOf(limit)
    const [top, mine] = await Promise.all([
      ask('top', { game, board, period, limit: most }),
      player && storage.rank ? ask('rank', { game, board, period, player: asPlayer(player) }) : null
    ])
    if (!top.ok) return { rows: [], me: null, offline: true, sure: false }
    const good = top.value.filter(isRow)
    if (good.length < top.value.length && !failing.has('rows')) {
      failing.add('rows')
      warn('storage.top gave rows without an id or a whole number as value.')
    }
    const rows = good.slice(0, most)
      .map(({ id, name, value }, index): BoardRow => ({ rank: index + 1, id: String(id), name: isText(name) ? String(name) : '?', value, tag: tagOf(id) }))
    const row = rows.find((entry) => entry.id === player?.id) ?? (mine?.ok ? mine.value : null)
    return { rows, me: row ? { rank: row.rank, value: row.value } : null, offline: false, sure: !mine || mine.ok }
  }

  async function top(id: string, options?: TopOptions): Promise<BoardView> {
    const { rows, me, offline } = await loadBoard(id, options)
    return { rows, me, offline }
  }

  const watchName = (id: string, { period = 'today', limit }: TopOptions) => JSON.stringify([id, period, limitOf(limit)])

  function watch(id: string, options: TopOptions, draw: (view: BoardView) => void): () => void {
    const { period = 'today', limit } = options ?? {}
    const name = watchName(id, { period, ...(limit !== undefined && { limit }) })
    if (!pollers.has(name)) pollers.set(name, watchBoard(name, id, { period, limit: limitOf(limit) }))
    const poller = pollers.get(name)!
    poller.add(draw)
    return () => {
      if (pollers.get(name) !== poller || poller.remove(draw)) return
      pollers.delete(name)
      const last = poller.keep()
      if (last) kept.set(name, last)
    }
  }

  function watchBoard(name: string, id: string, options: TopOptions) {
    // The player's own row is only asked for when the board opens, they finish a run, or they change.
    let me: BoardView['me'] = null
    let meFor: string | null | undefined
    let wanted = 0 // goes up each time the row may have changed, even while a request is on its way
    let had = -1
    const before = kept.get(name)
    kept.delete(name)
    const poller = createPoller({
      kept: before && Date.now() - before.loadedAt < KEEP_MS ? before : undefined,
      load: async () => {
        const player = players.active()?.id ?? null
        const asking = wanted
        const own = meFor !== player || had !== asking
        const { rows, me: mine, offline, sure } = await loadBoard(id, options, own)
        if (own && !offline) {
          me = mine
          if (sure) [meFor, had] = [player, asking]
        }
        const row = rows.find((entry) => entry.id === player)
        if (player && row) me = { rank: row.rank, value: row.value }
        return { rows, me: offline ? null : me, offline }
      }
    })
    return {
      ...poller,
      board: id,
      ask() {
        wanted++
        poller.refresh()
      }
    }
  }

  function refreshBoards(ids?: string[]) {
    const asked = (board: string) => !ids || ids.includes(board)
    for (const name of kept.keys()) if (asked(JSON.parse(name)[0])) kept.delete(name)
    for (const poller of pollers.values()) if (asked(poller.board)) poller.ask()
  }
  function playersChanged() {
    changed()
    refreshBoards()
  }

  Object.assign(scores, {
    start, top, watch, best, setName, skip, newPlayer, switchPlayer, forgetPlayer,
    format: (id: string, value: number | null) => formatScore(boardOf(id) ?? { format: 'points' }, value)
  })
  // Defined rather than assigned, so that they are read each time and can't be written.
  const own: Pick<Scores, 'game' | 'boards' | 'latest' | 'player' | 'players'> = {
    get game() { return game },
    get boards() { return boards },
    // Nobody should read someone else's rank as their own. With no player at all, it may still need a name.
    get latest() { return [undefined, owner].includes(players.active()?.key) ? latest : null },
    get player() {
      const player = players.active()
      return isNamed(player) ? { id: player.id, name: player.handle, tag: tagOf(player.id) } : null
    },
    get players() {
      const { list, active } = players.read()
      return list.map((player) => ({ name: player.handle, active: player === active }))
    }
  }
  Object.defineProperties(scores, Object.getOwnPropertyDescriptors(own))

  insides.set(scores, {
    text,
    onDevice: storage.onDevice === true,
    canForget: Boolean(storage.forget),
    views,
    get finishing() { return finishing !== null },
    get played() { return lastPlayed },
    settled: (id, options) => pollers.get(watchName(id, options))?.settled() ?? Promise.resolve(),
    shown: () => soon((async () => {
      await delivering
      await Promise.all([...pollers.values()].map((poller) => poller.settled()))
    })())
  })

  globalThis.addEventListener?.('storage', ({ key }) => {
    if (key === PLAYERS || key === null) playersChanged()
    else if (key.startsWith(`${savedAs}:boards:`)) refreshBoards()
  })

  // Runs saved on an earlier visit.
  Promise.resolve().then(() => sendWaiting())

  return scores
}
