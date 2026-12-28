import { hasNo, isObject, mistake } from '../../scorecade/src/boards.ts'
import { PERIODS, periodKeys, sortValue } from '../../scorecade/src/rules.ts'
import { type Cache, memoryCache } from './cache.ts'
import { readConfig, type ServiceBoard } from './config.ts'
import { connectionHash, hashKey, isAddress, isOwnAddress, issueTicket, networkHash, randomHex, readTicket, validKey } from './identity.ts'
import { type Limiter, LIMITS, memoryLimiter } from './limits.ts'
import { cleanName } from './names.ts'
import { checkScore } from './rules.ts'
import type { Store } from './store.ts'
import type { Period, ServiceConfig } from './types.ts'

export interface ServiceOptions {
  /** Your sites and games. */
  config: ServiceConfig
  /**
   * At least 32 characters that nobody can guess. It proves that runs were started here, so keep it out of
   * your code. A new one only ends the runs being played, and forgets which connection players came from.
   */
  secret: string | undefined
  /** Where scores are kept, such as `sqliteStore(db)`. */
  store: Store
  /** Counts requests. Without it they are counted in memory, which is enough for one server. */
  limiter?: Limiter
  /** Keeps top rows for a few seconds. In memory unless you say so. */
  cache?: Cache
  /** For working on your game: pages on this computer may use the service, and errors are logged in full. */
  dev?: boolean
  /** The time in milliseconds, for tests. */
  now?(): number
}

/** What only the platform knows about a request. */
export interface Platform {
  /** The visitor's IP address, from the connection or from a header that your host sets itself. */
  address?: string | null
  /** Keeps the platform running until this is done, where answering would otherwise end it. */
  waitUntil?(work: Promise<unknown>): void
}

export interface Service {
  /** Answers a request. It never rejects. */
  fetch(request: Request, platform?: Platform): Promise<Response>
  /** Deletes what is no longer needed. Call it once a day. */
  cleanup(): Promise<void>
}

const OPTIONS = ['config', 'secret', 'store', 'limiter', 'cache', 'dev', 'now']
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/
const DAY = 86_400_000
export const MAX_BODY = 2048
const MAX_ROWS = 50
const CACHE_SECONDS = 15
const REJOIN_DAYS = 30
const NEW_PLAYERS_A_DAY = 8
const EARLIER_BESTS = 10

export const STATUS = {
  bad_request: 400,
  key_required: 401,
  origin_refused: 403,
  not_found: 404,
  handle_required: 409,
  ticket_used: 409,
  ticket_expired: 410,
  too_large: 413,
  handle_refused: 422,
  score_refused: 422,
  ticket_invalid: 422,
  slow_down: 429,
  unavailable: 503
}

// Thrown anywhere in a request to answer with one of the codes above.
class Refusal extends Error {
  code: keyof typeof STATUS
  constructor(code: keyof typeof STATUS) {
    super(code)
    this.code = code
  }
}
const refuse = (code: keyof typeof STATUS): never => {
  throw new Refusal(code)
}

const reply = (status: number, body?: object) =>
  new Response(body && JSON.stringify(body), {
    status,
    headers: {
      ...(body && { 'Content-Type': 'application/json; charset=utf-8' }),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  })

async function readBody(request: Request, fields: string[], optional: string[] = []) {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength
    if (size > MAX_BODY) refuse('too_large')
    chunks.push(chunk)
  }
  let body: unknown
  try {
    body = JSON.parse(await new Blob(chunks).text())
  } catch {
    refuse('bad_request')
  }
  if (!isObject(body)) return refuse('bad_request')
  const known = [...fields, ...optional]
  if (fields.some((field) => !Object.hasOwn(body, field)) || Object.keys(body).some((field) => !known.includes(field))) refuse('bad_request')
  return body
}

interface Call {
  request: Request
  platform: Platform
  params: URLSearchParams
  /** The parts of the path that a route picks out. */
  parts: string[]
}

/** The scoring service: give its `fetch` a request, and it gives you the response. It throws if a setting is wrong. */
export function createService(options: ServiceOptions): Service {
  if (!isObject(options)) throw mistake('createService needs its options, such as createService({ config, secret, store }).')
  for (const option of Object.keys(options)) if (!OPTIONS.includes(option)) throw mistake(`createService ${hasNo('option', option, OPTIONS)}`)
  const { store, dev = false, now = Date.now, limiter = memoryLimiter(now), cache = memoryCache(now) } = options
  const { sites, games, offlineCopies, ...naming } = readConfig(options.config)
  const secret = readSecret(options.secret)
  if (typeof dev !== 'boolean') throw mistake('dev needs to be true or false.')
  if (typeof store?.saveRun !== 'function') throw mistake("createService needs a store, such as sqliteStore(new DatabaseSync('scores.db')).")

  const allowed = (origin: string) => sites.has(origin) || (offlineCopies && origin === 'null') || (dev && LOCAL_ORIGIN.test(origin))
  const boardOf = (game: string, id: string) => games.get(game)?.get(id) ?? refuse('not_found')

  async function player(request: Request) {
    const key = request.headers.get('Authorization')?.match(/^Player (\S+)$/)?.[1]
    return validKey(key) ? hashKey(key) : null
  }
  const requirePlayer = async (request: Request) => (await player(request)) ?? refuse('key_required')

  // Without the address everyone would share one limit, and joining a player would only take their name.
  let told = false
  function addressOf({ address }: Platform) {
    const given = isAddress(address)
    if (given && (dev || !isOwnAddress(address))) return address
    if (!told)
      console.error(`Scorecade: the service needs each visitor's IP address, such as '203.0.113.5', to limit requests and tell players apart. ${
        given ? "It got this computer's own address, so there is a proxy in front of it. (On your own computer, use dev: true.) " : ''
      }Pass it as service.fetch(request, { address }), or behind a proxy from the header that it sets, as in nodeHandler(service, { address: (request) => request.headers['x-real-ip'] }). Until then boards can be read, and nothing can be saved.`)
    told = true
    return refuse('unavailable')
  }

  async function count(name: keyof typeof LIMITS, key: string) {
    if (!(await limiter({ name, key, ...LIMITS[name] }))) refuse('slow_down')
  }
  const countForNetwork = async (name: 'network' | 'runs', platform: Platform) => count(name, await networkHash(secret, addressOf(platform)))

  // Every write counts against the network, the connection, and the player when there is one.
  async function countWrite({ request, platform }: Call) {
    await countForNetwork('network', platform)
    const conn = await connectionHash(secret, { ip: addressOf(platform), userAgent: request.headers.get('User-Agent') })
    await count('connection', conn)
    const keyHash = await player(request)
    if (keyHash) await count('player', keyHash)
    return conn
  }

  // The top rows are kept under a key that changes every 15 seconds. A cache that fails is only slower.
  // While an update goes out, two versions share it: "rows" gets another name whenever the rows change shape.
  const cacheKey = (board: string, period: string, time: number) => `rows/${board}/${period}/${Math.floor(time / (CACHE_SECONDS * 1000))}`

  // So that players find what they just changed on the board straight away.
  async function showNow(boards: string[], time: number) {
    const periods = periodKeys(time, false)
    await Promise.all(boards.flatMap((board) => PERIODS.map((period) => cache.delete(cacheKey(board, periods[period], time)).catch(() => {}))))
  }

  async function topRows(board: ServiceBoard, wanted: Period, platform: Platform): ReturnType<Store['top']> {
    const time = now()
    const period = periodKeys(time, false)[wanted]
    const key = cacheKey(board.key, period, time)
    const cached = await cache.get(key).catch(() => null)
    if (cached) return JSON.parse(cached)
    const rows = await store.top({ board: board.key, period, limit: MAX_ROWS })
    const kept = cache.set(key, JSON.stringify(rows), CACHE_SECONDS).catch(() => {})
    if (platform.waitUntil) platform.waitUntil(kept)
    else await kept
    return rows
  }

  // Counted apart from scores: a ticket costs no work in the store, and a refused one loses the run.
  async function postRun({ request, platform }: Call) {
    await countForNetwork('runs', platform)
    const { game } = await readBody(request, ['game'])
    if (typeof game !== 'string') return refuse('bad_request')
    if (!games.has(game)) refuse('not_found')
    return reply(201, { ticket: await issueTicket(secret, { game, now: now() }) })
  }

  async function postScores(call: Call) {
    const conn = await countWrite(call)
    const keyHash = await requirePlayer(call.request)
    const body = await readBody(call.request, ['ticket', 'scores'])
    if (!isObject(body.scores) || Object.keys(body.scores).length === 0) return refuse('bad_request')
    const time = now()
    const ticket = await readTicket(secret, body.ticket, time)
    if (ticket.error) return refuse(ticket.error)
    const { id, game, issuedAt } = ticket
    const scores = Object.entries(body.scores).map(([name, value]) => {
      const board = boardOf(game, name)
      return checkScore(board, value, time - issuedAt) ? { board, value } : null
    })
    if (scores.includes(null)) refuse('score_refused')
    const real = scores.filter((score) => score !== null)

    const periods = periodKeys(time, false)
    const saved = await store.saveRun({
      id, game, keyHash, conn, now: time, periods, keep: EARLIER_BESTS,
      scores: real.map(({ board, value }) => ({ id: board.id, board: board.key, value, sort: sortValue(board, value) }))
    })
    if ('error' in saved) return refuse(saved.error === 'used' ? 'ticket_used' : 'handle_required')
    await showNow(real.map(({ board }) => board.key), time)
    return reply(200, saved)
  }

  function periodOf(params: URLSearchParams): Period {
    const wanted = params.get('period') ?? 'today'
    return PERIODS.find((period) => period === wanted) ?? refuse('bad_request')
  }

  async function getBoard({ platform, params, parts: [game, id] }: Call) {
    const board = boardOf(game!, id!)
    const limit = params.get('limit') ?? '10'
    if (!/^\d{1,2}$/.test(limit) || Number(limit) < 1 || Number(limit) > MAX_ROWS) refuse('bad_request')
    const rows = await topRows(board, periodOf(params), platform)
    const { name, format, better, unit, labels } = board
    return reply(200, {
      board: { name, format, better, unit, labels },
      rows: rows.slice(0, Number(limit)).map((row, index) => ({ rank: index + 1, id: row.id, handle: row.name, tag: tagOf(row.id), value: row.value }))
    })
  }

  async function getOwnRow({ request, platform, params, parts: [game, id] }: Call) {
    const board = boardOf(game!, id!)
    const period = periodKeys(now(), false)[periodOf(params)]
    await countForNetwork('network', platform)
    const keyHash = await requirePlayer(request)
    return reply(200, (await store.standing({ board: board.key, period, keyHash })) ?? { rank: null })
  }

  async function putPlayer(call: Call) {
    const conn = await countWrite(call)
    const { request } = call
    const keyHash = await requirePlayer(request)
    const { handle, fresh = false } = await readBody(request, ['handle'], ['fresh'])
    if (typeof fresh !== 'boolean') refuse('bad_request')
    const cleaned = (await cleanName(handle, naming)) ?? refuse('handle_refused')
    // Any website can put a page in a frame that sends "null", and could then try names from the boards on
    // its visitors. So offline copies always start a new player.
    const offline = request.headers.get('Origin') === 'null'
    const time = now()
    const { id, name, joined, boards } = await store.setName({
      keyHash, ...cleaned, conn, now: time, newId: randomHex(8),
      rejoinSince: fresh || offline ? null : time - REJOIN_DAYS * DAY,
      flag: { since: time - DAY, from: NEW_PLAYERS_A_DAY }
    })
    await showNow(boards, time)
    return reply(200, { id, handle: name, tag: tagOf(id), joined })
  }

  async function deletePlayer(call: Call) {
    await countWrite(call)
    const { boards } = await store.forget({ keyHash: await requirePlayer(call.request) })
    await showNow(boards, now())
    return reply(204)
  }

  // Whatever comes before /v1 is up to the site it is on.
  const routes: [string, RegExp, (call: Call) => Promise<Response>][] = [
    ['POST', /\/v1\/runs$/, postRun],
    ['POST', /\/v1\/scores$/, postScores],
    ['GET', /\/v1\/boards\/([a-z0-9-]+)\/([a-z0-9-]+)$/, getBoard],
    ['GET', /\/v1\/boards\/([a-z0-9-]+)\/([a-z0-9-]+)\/me$/, getOwnRow],
    ['PUT', /\/v1\/player$/, putPlayer],
    ['DELETE', /\/v1\/player$/, deletePlayer]
  ]

  async function respond(request: Request, platform: Platform) {
    const origin = request.headers.get('Origin')
    // Browsers always send an origin with a write, so one without it isn't a game.
    if (origin === null ? request.method !== 'GET' : !allowed(origin)) refuse('origin_refused')
    if (request.method === 'OPTIONS')
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '7200'
        }
      })
    const { pathname, searchParams: params } = new URL(request.url)
    for (const [method, path, handler] of routes) {
      const match = method === request.method && pathname.match(path)
      if (match) return handler({ request, platform, params, parts: match.slice(1) })
    }
    return refuse('not_found')
  }

  return {
    async fetch(request, platform) {
      let response: Response
      try {
        response = await respond(request, platform ?? {})
      } catch (error) {
        if (!(error instanceof Refusal)) report(error)
        const code = error instanceof Refusal ? error.code : 'unavailable'
        response = reply(STATUS[code], { error: code })
      }
      const origin = request.headers.get('Origin')
      if (origin !== null && allowed(origin)) response.headers.set('Access-Control-Allow-Origin', origin)
      response.headers.set('Vary', 'Origin')
      return response
    },

    async cleanup() {
      const time = now()
      const day = (daysAgo: number) => periodKeys(time - daysAgo * DAY, false).today
      await store.cleanup({
        runsBefore: time - 7 * DAY, connectionsBefore: time - 30 * DAY,
        firstDay: day(14), firstWeek: day(56).replace('d:', 'w:')
      })
    }
  }

  // Messages can quote a player's key, name or address, so they stay out of the log.
  function report(error: unknown) {
    if (dev) console.error('Scorecade:', error)
    else console.error(`Scorecade: a request failed with ${(error as Error)?.name ?? 'Error'}. While developing, dev: true shows all of it.`)
  }
}

function readSecret(secret: unknown): string {
  if (typeof secret === 'string' && secret.length >= 32) return secret
  throw mistake('secret needs at least 32 characters that nobody can guess. This makes one: openssl rand -hex 32')
}

/** Tells apart two players with one name. */
const tagOf = (id: string) => id.slice(-3).toUpperCase()
