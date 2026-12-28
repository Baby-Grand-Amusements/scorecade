import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { nodeHandler } from '../src/node.ts'
import { key, setup, SITE } from './helpers/service.ts'

const closing: (() => void)[] = []
after(() => closing.forEach((close) => close()))

async function serve(handler: (request: IncomingMessage, response: ServerResponse) => unknown) {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closing.push(() => { server.closeAllConnections(); server.close() })
  const { port } = server.address() as AddressInfo
  const ask = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method, headers: { origin: SITE, authorization: `Player ${key(1)}`, 'content-type': 'application/json', ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) })
    })
    const text = await response.text()
    return { status: response.status, headers: response.headers, body: text && JSON.parse(text) }
  }
  // Sends exactly this, and gives what comes back until the connection closes or goes quiet.
  const raw = (text: string, { hangUp = false } = {}) => new Promise<string>((resolve) => {
    let got = ''
    const socket = connect(port, '127.0.0.1', () => { socket.write(text); if (hangUp) socket.destroy() })
    socket.setTimeout(500, () => socket.destroy())
    socket.on('data', (chunk) => { got += chunk }).on('error', () => {}).on('close', () => resolve(got))
  })
  return { ask, raw }
}

test('a whole visit through Node’s own server', async () => {
  const { service, advance } = setup({ dev: true })
  const { ask } = await serve(nodeHandler(service))
  const preflight = await ask('OPTIONS', '/v1/player')
  assert.deepEqual([preflight.status, preflight.headers.get('access-control-allow-origin')], [204, SITE])
  const { ticket } = (await ask('POST', '/v1/runs', { game: 'demo' })).body
  assert.equal((await ask('PUT', '/v1/player', { handle: 'Ann' })).body.handle, 'Ann')
  advance(60_000)
  assert.equal((await ask('POST', '/v1/scores', { ticket, scores: { points: 500 } })).status, 200)
  assert.equal((await ask('GET', '/v1/boards/demo/points?period=week&limit=5')).body.rows[0].value, 500)
  assert.equal((await ask('DELETE', '/v1/player')).status, 204)
})

test('the visitor’s address comes from the connection, or from where you say', async () => {
  const seen: unknown[] = []
  const fake = { fetch: async (_: Request, platform?: object) => { seen.push(platform); return new Response(null, { status: 204 }) }, cleanup: async () => {} }
  const direct = await serve(nodeHandler(fake))
  await direct.ask('GET', '/v1/x')
  const proxied = await serve(nodeHandler(fake, { address: (request) => request.headers['x-real-ip'] }))
  await proxied.ask('GET', '/v1/x', undefined, { 'x-real-ip': '198.51.100.7' })
  assert.deepEqual(seen, [{ address: '127.0.0.1' }, { address: '198.51.100.7' }])
})

test('behind a proxy that it wasn’t told about, nobody can post as someone else', async (t) => {
  const logged: string[] = []
  t.mock.method(console, 'error', (...parts: unknown[]) => { logged.push(parts.join(' ')) })
  // Even while developing, when this computer's own address will do.
  for (const header of ['x-forwarded-for', 'x-real-ip', 'forwarded', 'cf-connecting-ip', 'fly-client-ip']) {
    logged.length = 0
    const { service } = setup({ dev: true })
    const { ask } = await serve(nodeHandler(service))
    const name = await ask('PUT', '/v1/player', { handle: 'Ann' }, { [header]: '198.51.100.1' })
    assert.deepEqual([name.status, name.body], [503, { error: 'unavailable' }], header)
    assert.equal((await ask('GET', '/v1/boards/demo/points', undefined, { [header]: '198.51.100.1' })).status, 200)
    assert.equal(logged.length, 1)
    assert.match(logged[0]!, /nodeHandler\(service, \{ address: \(request\) => request\.headers\['x-real-ip'\] \}\)/)
  }
})

test('a mistake in your address function is logged, and boards can still be read', async (t) => {
  const logged: unknown[][] = []
  t.mock.method(console, 'error', (...parts: unknown[]) => { logged.push(parts) })
  const { service } = setup({ dev: true })
  const { ask } = await serve(nodeHandler(service, { address: (request) => (request.headers['x-forwarded-for'] as string).split(',')[0] }))
  assert.equal((await ask('GET', '/v1/boards/demo/points')).status, 200)
  const refused = await ask('POST', '/v1/runs', { game: 'demo' })
  assert.deepEqual([refused.status, refused.headers.get('access-control-allow-origin')], [503, SITE])
  await ask('POST', '/v1/runs', { game: 'demo' })
  const about = logged.filter(([text]) => String(text).includes('address function'))
  assert.equal(about.length, 1, 'once')
  assert.match(String(about[0]![1]), /TypeError.*split/)
})

test('it fits under a path in Express and the like, also when they have read the body already', async () => {
  const { service } = setup({ dev: true })
  const handler = nodeHandler(service)
  const { ask } = await serve(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    Object.assign(request, { url: request.url!.replace('/scores', ''), body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined })
    await handler(request, response)
  })
  assert.equal((await ask('POST', '/scores/v1/runs', { game: 'demo' })).status, 201)
  assert.equal((await ask('POST', '/scores/v1/runs', { game: 'x'.repeat(3000) })).status, 413)
  assert.equal((await ask('GET', '/scores/v1/boards/demo/points')).status, 200)
})

test('a body that is too big is refused before it has all arrived', async () => {
  const { service } = setup({ dev: true })
  const { raw, ask } = await serve(nodeHandler(service))
  const got = await raw(`POST /v1/runs HTTP/1.1\r\nHost: x\r\nOrigin: ${SITE}\r\nContent-Length: 1000000\r\n\r\n${'x'.repeat(5000)}`)
  assert.match(got, /^HTTP\/1\.1 413 /)
  assert.match(got, /\{"error":"too_large"\}/)
  assert.equal((await ask('GET', '/v1/boards/demo/points')).status, 200)
})

test('nothing a visitor sends can stop the server', async (t) => {
  const crashes: unknown[] = []
  const note = (error: unknown) => { crashes.push(error) }
  process.on('unhandledRejection', note)
  t.after(() => { process.off('unhandledRejection', note) })
  const { service } = setup({ dev: true })
  const { raw, ask } = await serve(nodeHandler(service))
  assert.match(await raw('GET /v1/boards/demo/points HTTP/1.0\r\n\r\n'), /^HTTP\/1\.1 200 /) // no Host
  assert.match(await raw('GET // HTTP/1.1\r\nHost: x\r\n\r\n'), /^HTTP\/1\.1 400 /)
  assert.match(await raw('OPTIONS * HTTP/1.1\r\nHost: x\r\n\r\n'), /^HTTP\/1\.1 403 /)
  assert.match(await raw('GET http://[ HTTP/1.1\r\nHost: x\r\n\r\n'), /^HTTP\/1\.1 400 /)
  assert.match(await raw('TRACE /v1/runs HTTP/1.1\r\nHost: x\r\n\r\n'), /^HTTP\/1\.1 400 /)
  assert.match(await raw(`GET /v1/runs HTTP/1.1\r\nHost: x\r\nOrigin: ${SITE}\r\nUser-Agent: \x80\xff\r\n\r\n`), /^HTTP\/1\.1 404 /)
  await raw(`POST /v1/runs HTTP/1.1\r\nHost: x\r\nOrigin: ${SITE}\r\nContent-Length: 100\r\n\r\n{"ga`, { hangUp: true })
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal((await ask('GET', '/v1/boards/demo/points')).status, 200)
  assert.deepEqual(crashes, [])
})
