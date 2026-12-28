import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connectionHash, hashKey, issueTicket, networkHash, readTicket as read, validKey, isAddress } from '../src/identity.ts'

const readTicket = async (...about: Parameters<typeof read>): Promise<{ id?: string; game?: string; issuedAt?: number; error?: string }> => read(...about)

const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
const chrome140 = `${mac} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36`
const chrome141 = `${mac} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36`
const chromeWindows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
const edge = `${chromeWindows} Edg/140.0.0.0`
const firefox = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:142.0) Gecko/20100101 Firefox/142.0'

test('player keys are 32 lowercase hex characters', () => {
  assert.equal(validKey('0123456789abcdef0123456789abcdef'), true)
  for (const key of ['', '0123456789ABCDEF0123456789ABCDEF', '0'.repeat(31), '0'.repeat(33), 'g'.repeat(32), `${'0'.repeat(32)}\n`, null, 7])
    assert.equal(validKey(key), false, String(key))
})

test('keys are stored as SHA-256', async () => {
  assert.equal(await hashKey('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('connection hash groups an IPv6 /64 and ignores browser version', async () => {
  const h = (ip: string, userAgent: string) => connectionHash('s', { ip, userAgent })
  assert.equal(await h('2001:db8:1:2::1', chrome140), await h('2001:db8:1:2:ffff::9', chrome141))
  assert.equal(await h('2001:db8::1', chrome140), await h('2001:0DB8:0:0:9::', chrome140))
  assert.notEqual(await h('2001:db8:1:2::1', chrome140), await h('2001:db8:1:3::1', chrome140))
  assert.notEqual(await h('203.0.113.5', chrome140), await h('203.0.113.5', firefox))
  assert.notEqual(await h('203.0.113.5', chrome140), await h('203.0.113.5', chromeWindows))
  assert.notEqual(await h('203.0.113.5', chromeWindows), await h('203.0.113.5', edge))
  assert.notEqual(await h('203.0.113.5', chrome140), await h('203.0.113.6', chrome140))
  assert.equal(await h('::ffff:203.0.113.5', chrome140), await h('203.0.113.5', chrome140))
})

test('connection hash depends on the secret and never shows the address', async () => {
  const a = await connectionHash('s', { ip: '203.0.113.5', userAgent: chrome140 })
  assert.notEqual(a, await connectionHash('t', { ip: '203.0.113.5', userAgent: chrome140 }))
  assert.match(a, /^[0-9a-f]{64}$/)
})

test('a missing address or browser still gives a hash', async () => {
  assert.match(await connectionHash('s', { ip: null, userAgent: null }), /^[0-9a-f]{64}$/)
})

test('network hash is the same for every browser on a network, and is not the connection hash', async () => {
  assert.equal(await networkHash('s', '2001:db8:1:2::1'), await networkHash('s', '2001:db8:1:2:ffff::9'))
  assert.notEqual(await networkHash('s', '203.0.113.5'), await networkHash('s', '203.0.113.6'))
  assert.notEqual(await networkHash('s', '203.0.113.5'), await networkHash('t', '203.0.113.5'))
  assert.notEqual(await networkHash('s', '203.0.113.5'), await connectionHash('s', { ip: '203.0.113.5', userAgent: null }))
  assert.match(await networkHash('s', null), /^[0-9a-f]{64}$/)
})

test('tickets', async () => {
  const t = await issueTicket('s', { game: 'midnight-zoomies', now: 1000 })
  const ticket = await readTicket('s', t, 1000)
  assert.equal(ticket.game, 'midnight-zoomies')
  assert.equal(ticket.issuedAt, 1000)
  assert.match(ticket.id!, /^[0-9a-f]{32}$/)
  assert.equal((await readTicket('other', t, 1000)).error, 'ticket_invalid')
  assert.equal((await readTicket('s', t, 1000 + 86_400_000)).error, undefined)
  assert.equal((await readTicket('s', t, 1000 + 86_400_001)).error, 'ticket_expired')
  for (const junk of ['junk', '', '.', 'a.b', 'a.b.c', '!!.!!', null, 7, {}])
    assert.equal((await readTicket('s', junk, 1000)).error, 'ticket_invalid', String(junk))
})

test('changing any part of a ticket makes it invalid', async () => {
  const [body, signature] = (await issueTicket('s', { game: 'midnight-zoomies', now: 1000 })).split('.') as [string, string]
  const flip = (text: string) => (text[0] === 'A' ? 'B' : 'A') + text.slice(1)
  const other = Buffer.from(JSON.stringify({ v: 1, id: '0'.repeat(32), g: 'midnight-zoomies', t: 9e15 })).toString('base64url')
  for (const ticket of [`${body}.${flip(signature)}`, `${flip(body)}.${signature}`, `${other}.${signature}`])
    assert.equal((await readTicket('s', ticket, 1000)).error, 'ticket_invalid')
})

test('every ticket has its own id', async () => {
  const ids = await Promise.all([1, 2, 3].map(async () => (await readTicket('s', await issueTicket('s', { game: 'g', now: 1 }), 1)).id))
  assert.equal(new Set(ids).size, 3)
})

test('tickets and connections from shwimp-scores still count, with the same secret', async () => {
  const secret = 'a secret only used in tests, 32+ characters'
  const ticket = 'eyJ2IjoxLCJpZCI6IjVlMjAxMGE4ZjAyMGQ2NDMzYTJhNmY1YmEzZTZlMWQ0IiwiZyI6Im15LWdhbWUiLCJ0IjoxNzk4MzcyODAwMDAwfQ.BTmls2edyRBHfSE4JHI3znsdHJje4YU6g7REtkexmPg'
  assert.deepEqual(await readTicket(secret, ticket, 1_798_372_801_000), { id: '5e2010a8f020d6433a2a6f5ba3e6e1d4', game: 'my-game', issuedAt: 1_798_372_800_000 })
  assert.equal(await connectionHash(secret, { ip: '203.0.113.5', userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/142.0' }),
    '02dd79c0370f5974eff1ea3d2b82585c64c2566eb39c1f81c74ff46fe3a9a52a')
})

test('an address is one IP address and nothing more', () => {
  for (const address of ['203.0.113.5', '2001:db8::1', '::1', '::', '::ffff:127.0.0.1', 'fe80::1%en0', '2001:DB8:0:1:2:3:4:5']) assert.ok(isAddress(address), address)
  for (const address of [undefined, null, '', 'unknown', 'localhost', '203.0.113.5:80', '[::1]:80', '203.0.113.5, 10.0.0.1', '::1, ::2', 'a:b', `::${'1'.repeat(70)}`, ['::1']])
    assert.ok(!isAddress(address), String(address))
  const started = performance.now()
  isAddress(':'.repeat(1_000_000) + ' ')
  assert.ok(performance.now() - started < 50)
})
