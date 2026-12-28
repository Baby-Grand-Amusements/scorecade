import type { ServiceConfig } from '@scorecade/service'

export interface Target {
  url: string
  config: ServiceConfig
  /** How many milliseconds a new address may take to work. */
  patience: number
  /** An address that must not answer. */
  off?: string
}
export interface Result {
  name: string
  ok: boolean
  detail: string
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const attempt = <T>(work: () => Promise<T>): Promise<T | false> => work().catch(() => false)

/** Checks a live service from the outside, as a game would use it. */
export async function checkLive({ url, config, patience, off }: Target): Promise<Result[]> {
  const [game] = Object.keys(config.games)
  const board = `/v1/boards/${game}/${Object.keys(config.games[game!]!.boards)[0]}`
  const site = config.sites[0] ?? 'null' // what offline copies send
  const get = (address: string, origin: string) => fetch(address + board, { headers: { origin }, signal: AbortSignal.timeout(10_000) })

  let unknown = false
  const loads = () => attempt(async () => {
    unknown = false
    const response = await get(url, site).catch((error) => {
      unknown = ['ENOTFOUND', 'EAI_AGAIN'].includes(error.cause?.code)
      throw error
    })
    const { rows } = await response.json() as { rows?: unknown }
    return response.status === 200 && Array.isArray(rows) && response.headers.get('access-control-allow-origin') === site
  })
  // A new address can take a few minutes to get its certificate.
  const until = Date.now() + patience
  let loaded = await loads()
  while (!loaded && Date.now() < until) {
    await sleep(Math.min(5_000, patience))
    loaded = await loads()
  }
  // Then nothing else can be checked either, and the service may be fine.
  if (!loaded && unknown)
    return [{
      name: 'this computer can find the address', ok: false,
      detail: `there is no ${new URL(url).hostname} yet. After a first deploy a network can go on repeating that for about half an hour. Wait, and then run: npm run check`
    }]

  const results: Result[] = [
    { name: 'a board loads', ok: loaded, detail: url + board },
    { name: 'other websites are refused', ok: await attempt(async () => (await get(url, 'https://not-your-site.invalid')).status === 403), detail: 'a request as if from https://not-your-site.invalid' }
  ]
  if (off) results.push({ name: 'the workers.dev address is off', ok: !(await attempt(async () => (await get(off, site)).ok)), detail: off })

  // Scores without a player are refused, but counted first. Cloudflare counts roughly and in each of its
  // places apart, so this goes well past the 120 for one connection.
  const post = () => attempt(async () => {
    const response = await fetch(`${url}/v1/scores`, {
      method: 'POST', headers: { origin: site, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(10_000)
    })
    await response.arrayBuffer()
    return response.status
  })
  const answers: (number | false)[] = []
  for (let i = 0; i < 12 && !answers.includes(429); i++) answers.push(...(await Promise.all(Array.from({ length: 25 }, post))))
  const slowed = answers.includes(429)
  results.push({
    name: 'the rate limiter works', ok: slowed,
    detail: slowed || !answers.includes(401) ? `${answers.length} quick requests` : `all of ${answers.length} quick requests got through, so one person could fill your boards with made-up scores`
  })
  return results
}
