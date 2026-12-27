export interface Device {
  get(name: string): unknown
  set(name: string, value: unknown): void
  remove(name: string): void
  names(prefix: string): string[]
}

// localStorage when it works, and memory for as long as the page is open when it doesn't.
export function safeStorage(open: () => Storage): Device {
  const memory = new Map<string, unknown>()
  let real: Storage | undefined
  try {
    real = open()
  } catch {
    // Blocked, as in some private windows and embedded pages.
  }
  return {
    get(name) {
      if (memory.has(name)) return memory.get(name)
      try {
        return JSON.parse(real!.getItem(name)!)
      } catch {
        return null
      }
    },
    set(name, value) {
      try {
        real!.setItem(name, JSON.stringify(value))
        memory.delete(name)
      } catch {
        memory.set(name, value)
      }
    },
    remove(name) {
      memory.delete(name)
      try {
        real!.removeItem(name)
      } catch {
        // Nothing was stored there.
      }
    },
    names(prefix) {
      const names = new Set(memory.keys())
      try {
        for (let i = 0; i < real!.length; i++) names.add(real!.key(i)!)
      } catch {
        // Only what is in memory.
      }
      return [...names].filter((name) => name.startsWith(prefix))
    }
  }
}
