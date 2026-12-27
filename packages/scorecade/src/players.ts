import type { Device } from './device.ts'
import { tagOf } from './names.ts'

// How a player is saved on the device. The same as in shwimp-scores, so both can share them.
export interface SavedPlayer {
  key: string
  id: string | null
  handle: string | null
  tag: string | null
  /** This browser joined a player who already existed, so it can't rename or remove them. */
  joined?: boolean
  /** Goes up each time someone plays. */
  used?: number
}
export type NamedPlayer = SavedPlayer & { id: string; handle: string }

interface Players {
  list: SavedPlayer[]
  active: SavedPlayer | null
}

const MOST_PLAYERS = 5

const randomHex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('')
export const newId = () => randomHex(8)
const newKey = () => randomHex(16)

export const validKey = (key: unknown): key is string => typeof key === 'string' && /^[0-9a-f]{32}$/.test(key)
export const isNamed = (player: SavedPlayer | null | undefined): player is NamedPlayer => Boolean(player?.handle && player.id)

// The players on this browser. Read from the device every time, because other tabs change them too.
export function createPlayers(device: Device, name: string) {
  function read(): Players {
    const saved = device.get(name) as { list?: unknown; active?: unknown } | null
    const all: unknown[] = Array.isArray(saved?.list) ? saved.list : []
    const list = all.filter((player): player is SavedPlayer => validKey((player as SavedPlayer | null)?.key))
    // Damaged, so a name is asked for again.
    for (const player of list) if (typeof player.id !== 'string' || typeof player.handle !== 'string') player.id = player.handle = null
    const active = list.indexOf(all[saved?.active as number] as SavedPlayer)
    return { list, active: list[active] ?? null }
  }
  const write = ({ list, active }: Players) => device.set(name, { active: active ? list.indexOf(active) : null, list })

  function use(players: Players, player: SavedPlayer) {
    player.used = 1 + Math.max(0, ...players.list.map(({ used }) => used || 0))
    players.active = player
  }

  function add(players = read()): SavedPlayer {
    const player: SavedPlayer = { key: newKey(), id: null, handle: null, tag: null }
    players.list.push(player)
    use(players, player)
    write(players)
    return player
  }

  // What a storage said about a player. Past five, the one who played longest ago makes room.
  function describe(key: string, about: { id: string; handle: string; joined: boolean } | null) {
    const players = read()
    const player = players.list.find((entry) => entry.key === key)
    if (!player) return
    Object.assign(player, about ? { ...about, tag: tagOf(about.id) } : { id: null, handle: null, tag: null })
    while (players.list.length > MOST_PLAYERS) {
      const idle = players.list.filter((entry) => entry !== players.active)
      const oldest = idle.reduce((a, b) => ((b.used || 0) < (a.used || 0) ? b : a))
      players.list.splice(players.list.indexOf(oldest), 1)
    }
    write(players)
  }

  return { read, write, use, add, describe, active: () => read().active, ensure: () => read().active ?? add() }
}
