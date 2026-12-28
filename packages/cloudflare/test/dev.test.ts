import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { dev } from '../src/dev.ts'
import { openProject } from '../src/project.ts'
import { CONFIG, project } from './helpers/project.ts'
import { freePort } from './helpers/port.ts'

async function started(t: TestContext, folder: string, port: number) {
  const said: string[] = []
  const running = await dev(openProject(folder), { port, print: (text) => { said.push(text) } })
  t.after(() => running.stop())
  const call = async (method: string, path: string, body?: object) => {
    const response = await fetch(`${running.url}${path}`, {
      method, body: body && JSON.stringify(body), headers: { origin: 'http://localhost:5173', authorization: `Player ${'a1'.repeat(16)}` }
    })
    return { status: response.status, body: await response.json() as any }
  }
  const play = async (points: number) => {
    const { ticket } = (await call('POST', '/v1/runs', { game: 'demo' })).body
    return (await call('POST', '/v1/scores', { ticket, scores: { points } })).status
  }
  const shown = async () => (await call('GET', '/v1/boards/demo/points')).body.rows.map(({ value }: { value: number }) => value)
  async function hears(what: RegExp) {
    for (let i = 0; i < 100 && !said.some((text) => what.test(text)); i++) await new Promise((resolve) => setTimeout(resolve, 100))
    assert.match(said.join('\n'), what)
    said.length = 0
  }
  return { ...running, said, call, play, shown, hears }
}

test('a game on this computer can play, and its scores are still there next time', async (t) => {
  const { folder } = await project(t, { '.env': '' }) // nothing of Cloudflare is needed
  const port = await freePort()
  const first = await started(t, folder, port)
  assert.equal(first.url, `http://localhost:${port}`)
  assert.match(first.said.join('\n'), new RegExp(`url: 'http://localhost:${port}'`))
  assert.equal((await first.call('PUT', '/v1/player', { handle: 'Ann' })).status, 200)
  assert.equal(await first.play(500), 200)
  assert.deepEqual(await first.shown(), [500])
  await first.stop()
  assert.deepEqual(await (await started(t, folder, port)).shown(), [500])
})

test('a change counts at once, and a mistake leaves the last good settings running', async (t) => {
  const { folder, write } = await project(t)
  const { call, play, hears, said } = await started(t, folder, await freePort())
  said.length = 0
  await call('PUT', '/v1/player', { handle: 'Ann' })
  assert.equal(await play(5_000), 422)
  await write('scores.config.js', CONFIG.replace('max: 1000', 'max: 9000'))
  await hears(/^Your settings changed, and count from now on\.$/m)
  assert.equal(await play(5_000), 200)

  await write('scores.config.js', CONFIG.replace('max: 1000', 'most: 1000'))
  await hears(/^scores\.config\.js: game "demo": "points" has no limit called "most".*\nThe last settings that worked are still in use\.$/m)
  assert.equal(await play(6_000), 200)
  await write('scores.config.js', `import { max } from './max.js'\n${CONFIG.replace('max: 1000', 'max')}`)
  await hears(/Could not resolve "\.\/max\.js"/)
  await write('max.js', 'export const max = 100\n')
  await hears(/^Your settings changed/m)
  assert.equal(await play(101), 422)
  await write('max.js', 'export const max = 200\n')
  await hears(/^Your settings changed/m)
  assert.equal(await play(101), 200)
})

test('a mistake that only Cloudflare’s runtime notices changes nothing, and is said once', async (t) => {
  const { folder, write } = await project(t)
  const { call, hears, said, url } = await started(t, folder, await freePort())
  said.length = 0
  const status = async () => (await call('GET', '/v1/boards/demo/points')).status
  // Without a break: a request every few milliseconds, all the way through.
  let watching = true
  const seen: (number | string)[] = []
  const watch = (async () => { while (watching) { seen.push(await status().catch((error) => error.cause?.code ?? error.name)); await new Promise((resolve) => setTimeout(resolve, 20)) } })()
  await write('scores.config.js', `const id = crypto.randomUUID()\n${CONFIG.replace("name: 'Points'", 'name: `Points ${id.length}`')}`)
  for (let i = 0; i < 100 && said.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 50))
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  watching = false
  await watch
  assert.deepEqual([...new Set(seen)], [200], url)
  assert.equal(said.length, 1, said.join('\n'))
  assert.match(said[0]!, /^Cloudflare's runtime can't start this: Error: Disallowed operation called within global scope\. .*\nThe last settings that worked are still in use\.$/)
  said.length = 0
  await write('scores.config.js', CONFIG)
  await hears(/^Your settings changed/m)
  assert.equal(await status(), 200)

  await write('worker.js', 'nope.nope()\nexport default {}\n')
  await hears(/^Cloudflare's runtime can't start this: ReferenceError: nope is not defined\n/m)
  await assert.rejects(dev(openProject(folder), { port: await freePort(), print() {} }), /^Error: Cloudflare's runtime can't start this: ReferenceError: nope is not defined$/)
})

test('a port that is taken, and settings that are wrong from the start', async (t) => {
  const { folder, write } = await project(t)
  // Browsers try both for "localhost", so either one could answer in place of the service.
  for (const host of ['127.0.0.1', '::1']) {
    const other = createServer()
    const port = await new Promise<number>((resolve) => { other.listen(0, host, () => resolve((other.address() as { port: number }).port)) })
    t.after(() => { other.close() })
    await assert.rejects(dev(openProject(folder), { port, print() {} }), new RegExp(`^Error: Port ${port} is in use already\\. Choose another, such as: npm run dev ${port + 1}$`))
  }
  await write('scores.config.js', 'export default {}')
  await assert.rejects(dev(openProject(folder), { port: await freePort(), print() {} }), /^Error: scores\.config\.js: sites needs a list/)
})
