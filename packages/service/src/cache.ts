/** Somewhere to keep the top rows for a few seconds, so that a busy board doesn't ask the store every time. */
export interface Cache {
  get(key: string): Promise<string | null>
  set(key: string, value: string, seconds: number): Promise<void>
  delete(key: string): Promise<void>
}

export function memoryCache(now: () => number, kept = new Map<string, { value: string; until: number }>()): Cache {
  return {
    async get(key) {
      const entry = kept.get(key)
      return entry && now() < entry.until ? entry.value : null
    },
    async set(key, value, seconds) {
      const time = now()
      for (const [old, { until }] of kept) if (until <= time) kept.delete(old)
      kept.set(key, { value, until: time + seconds * 1000 })
    },
    async delete(key) {
      kept.delete(key)
    }
  }
}
