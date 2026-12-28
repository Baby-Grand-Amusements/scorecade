// The built package on whatever runs this file: every store test, and one whole visit through the service.
import { createService } from '../../dist/index.js'
import { storeTests } from '../../dist/testing.js'

const SITE = 'https://me.github.io'
const same = (got, wanted, what) => {
  const [a, b] = [got, wanted].map((value) => JSON.stringify(value))
  if (a !== b) throw new Error(`${what}: got ${a}, wanted ${b}`)
}

/** newStore() gives an empty store each time. */
export async function visit(newStore) {
  for (const { name, run } of storeTests)
    await run(await newStore()).catch((error) => { throw new Error(`${name}\n${error.message}`) })

  const service = createService({
    config: { sites: [SITE], games: { demo: { boards: { score: { name: 'High score' } }, limits: { score: { max: 1_000 } } } } },
    secret: 'a secret for tests, not for anyone else', store: await newStore()
  })
  const ask = async (method, path, body, origin = SITE) => {
    const response = await service.fetch(new Request(`https://scores.example/api${path}`, {
      method, headers: { origin, authorization: `Player ${'a1'.repeat(16)}`, 'user-agent': 'Chrome/140 Windows' }, body: body && JSON.stringify(body)
    }), { address: '2001:db8::1' })
    const text = await response.text()
    return [response.status, text ? JSON.parse(text) : null, response.headers.get('access-control-allow-origin')]
  }
  same((await ask('OPTIONS', '/v1/runs')).slice(0, 2), [204, null], 'preflight')
  const [started, { ticket }] = await ask('POST', '/v1/runs', { game: 'demo' })
  same(started, 201, 'a ticket')
  const post = (score) => ask('POST', '/v1/scores', { ticket, scores: { score } })
  same((await post(5)).slice(0, 2), [409, { error: 'handle_required' }], 'no name yet')
  same((await ask('PUT', '/v1/player', { handle: 'shit' }))[1], { error: 'handle_refused' }, 'a rude name')
  const [, { id, tag }] = await ask('PUT', '/v1/player', { handle: 'Ann' })
  same((await post(5_000))[1], { error: 'score_refused' }, 'a score that can’t be')
  same(await post(5), [200, { boards: { score: { today: 1, week: 1, all: 1, newBest: true } } }, SITE], 'a score')
  same((await ask('GET', '/v1/boards/demo/score'))[1].rows, [{ rank: 1, id, handle: 'Ann', tag, value: 5 }], 'the board')
  same((await ask('GET', '/v1/boards/demo/score/me'))[1], { rank: 1, value: 5 }, 'the own place')
  same(await ask('POST', '/v1/runs', { game: 'demo' }, 'https://evil.test'), [403, { error: 'origin_refused' }, null], 'another site')
  same((await ask('POST', '/v1/runs', { game: 'x'.repeat(3_000) }))[0], 413, 'too much')
  await service.cleanup()
  same((await ask('DELETE', '/v1/player')).slice(0, 2), [204, null], 'leaving')
  return `${storeTests.length} store tests and a visit pass`
}
