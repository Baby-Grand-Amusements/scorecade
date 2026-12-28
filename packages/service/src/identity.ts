// A run counts for a day after it began.
const TICKET_MS = 86_400_000

const encoder = new TextEncoder()
const toHex = (bytes: ArrayBuffer | Uint8Array<ArrayBuffer>) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
const toBase64Url = (bytes: ArrayBuffer | Uint8Array<ArrayBuffer>) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0))

export const randomHex = (bytes: number) => toHex(crypto.getRandomValues(new Uint8Array(bytes)))

const hmacKey = (secret: string) =>
  crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])

export const validKey = (key: unknown): key is string => typeof key === 'string' && key.length === 32 && /^[0-9a-f]+$/.test(key)

export const hashKey = async (key: string) => toHex(await crypto.subtle.digest('SHA-256', encoder.encode(key)))

/** An address that means "this computer", so never a visitor's. */
export const isOwnAddress = (address: string) => /^(::ffff:)?127\.|^::1$/i.test(address)

/** One IP address and nothing around it, such as a port or a list of proxies. Those would count as someone else. */
export const isAddress = (address: unknown): address is string =>
  typeof address === 'string' && address.length < 64 && (/^\d{1,3}(\.\d{1,3}){3}$/.test(address) || /^(?=.*:.*:)[\da-f:]+(\d+(\.\d+){3})?(%\w+)?$/i.test(address))

// One household or phone usually holds a whole IPv6 /64, so only the first four groups count.
function network(ip: string | null) {
  const address = (ip ?? '').toLowerCase()
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return mapped[1]!
  if (!address.includes(':')) return address
  const [head, tail] = address.split('::') as [string, string?]
  const before = head ? head.split(':') : []
  const after = tail ? tail.split(':') : []
  const middle = tail === undefined ? [] : Array(Math.max(0, 8 - before.length - after.length)).fill('0')
  return [...before, ...middle, ...after].slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')
}

const firstMatch = (text: string, table: [string, RegExp][]) => table.find(([, test]) => test.test(text))?.[0] ?? 'other'

const browser = (userAgent: string) =>
  firstMatch(userAgent, [
    ['edge', /Edg(e|A|iOS)?\//],
    ['opera', /OPR\//],
    ['samsung', /SamsungBrowser\//],
    ['firefox', /Firefox\/|FxiOS\//],
    ['chrome', /Chrome\/|CriOS\//],
    ['safari', /Safari\//]
  ])

const system = (userAgent: string) =>
  firstMatch(userAgent, [
    ['ios', /iPhone|iPad|iPod/],
    ['android', /Android/],
    ['windows', /Windows/],
    ['chromeos', /CrOS/],
    ['mac', /Mac OS X|Macintosh/],
    ['linux', /Linux/]
  ])

const keyedHash = async (secret: string, text: string) =>
  toHex(await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(text)))

/** Who seems to be on the other end: their network, browser and system. The address can't be read back from it. */
export function connectionHash(secret: string, { ip, userAgent }: { ip: string | null; userAgent: string | null }) {
  const agent = userAgent ?? ''
  return keyedHash(secret, `connection:${network(ip)}|${browser(agent)}|${system(agent)}`)
}

// Only for counting requests, never stored. The caller picks their browser name, but not their address.
export const networkHash = (secret: string, ip: string | null) => keyedHash(secret, `network:${network(ip)}`)

/** Proof of when a run began, which only this service can make. It works once. */
export async function issueTicket(secret: string, { game, now }: { game: string; now: number }) {
  const body = toBase64Url(encoder.encode(JSON.stringify({ v: 1, id: randomHex(16), g: game, t: now })))
  return `${body}.${toBase64Url(await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(body)))}`
}

type Ticket = { id: string; game: string; issuedAt: number; error?: undefined } | { error: 'ticket_invalid' | 'ticket_expired' }

export async function readTicket(secret: string, ticket: unknown, now: number): Promise<Ticket> {
  const invalid = { error: 'ticket_invalid' } as const
  const [, body, signed] = (typeof ticket === 'string' && ticket.match(/^([\w-]+)\.([\w-]+)$/)) || []
  if (!body || !signed) return invalid
  try {
    const signature = fromBase64Url(signed)
    if (!(await crypto.subtle.verify('HMAC', await hmacKey(secret), signature, encoder.encode(body)))) return invalid
    const { v, id, g: game, t: issuedAt } = JSON.parse(new TextDecoder().decode(fromBase64Url(body)))
    if (v !== 1) return invalid
    return now - issuedAt > TICKET_MS ? { error: 'ticket_expired' } : { id, game, issuedAt }
  } catch {
    return invalid
  }
}
