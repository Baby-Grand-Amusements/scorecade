import type { BoardView } from './types.ts'

const EVERY = 30_000
const LONGEST = 300_000
const IDLE = 600_000
const INPUT = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel']

export interface Kept {
  last: BoardView
  loadedAt: number
}
type Draw = (view: BoardView) => void
export type Poller = ReturnType<typeof createPoller>

// Loads a board again and again for everyone watching it, but only while someone is likely looking.
// kept: what an earlier poller for the same board kept.
export function createPoller({ load, kept }: { load: () => Promise<BoardView>; kept?: Kept | undefined }) {
  const callbacks = new Set<Draw>()
  let last = kept?.last
  let timer: ReturnType<typeof setTimeout> | undefined
  let loading: Promise<void> | null = null
  let again = false
  let stopped = false
  let delay = EVERY
  let loadedAt = kept?.loadedAt ?? -Infinity
  let inputAt = Date.now()

  const asleep = () => Date.now() - inputAt >= IDLE

  function tell(callback: Draw) {
    try {
      callback(last!)
    } catch (error) {
      console.error(error)
    }
  }

  function wake() {
    clearTimeout(timer)
    if (stopped || loading || globalThis.document?.hidden || asleep()) return
    // Never longer than the delay, in case the device's clock was changed.
    const wait = Math.min(delay, loadedAt + delay - Date.now())
    if (wait <= 0) refresh()
    else timer = setTimeout(wake, wait)
  }

  function refresh() {
    if (loading) again = true
    else loading = reload()
  }

  async function reload() {
    clearTimeout(timer)
    do {
      again = false
      last = await load()
    } while (again && !stopped)
    loading = null
    loadedAt = Date.now()
    delay = last.offline ? Math.min(delay * 2, LONGEST) : EVERY
    if (stopped) return
    callbacks.forEach(tell)
    wake()
  }

  function onInput() {
    const slept = asleep()
    inputAt = Date.now()
    if (slept) wake()
  }

  const listening = { capture: true, passive: true }
  for (const type of INPUT) globalThis.addEventListener?.(type, onInput, listening)
  globalThis.document?.addEventListener('visibilitychange', wake)
  wake()

  return {
    refresh,
    // Resolves once everyone watching has been told whatever is on its way now.
    settled: () => loading ?? Promise.resolve(),
    // The last answer, unless a newer one is on its way.
    keep: (): Kept | null => (loading || !last || last.offline ? null : { last, loadedAt }),
    add(callback: Draw) {
      callbacks.add(callback)
      if (last) Promise.resolve().then(() => callbacks.has(callback) && tell(callback))
    },
    // Says whether anyone is still watching.
    remove(callback: Draw): boolean {
      callbacks.delete(callback)
      if (callbacks.size > 0) return true
      stopped = true
      clearTimeout(timer)
      for (const type of INPUT) globalThis.removeEventListener?.(type, onInput, listening)
      globalThis.document?.removeEventListener('visibilitychange', wake)
      return false
    }
  }
}
