// A stand-in for localStorage.
export function fakeStorage(saved: Record<string, string> = {}): Storage {
  const items = new Map(Object.entries(saved))
  return {
    get length() { return items.size },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (name) => items.get(name) ?? null,
    setItem: (name, value) => void items.set(name, String(value)),
    removeItem: (name) => void items.delete(name),
    clear: () => items.clear()
  }
}

export const fullStorage = (saved?: Record<string, string>): Storage => ({
  ...fakeStorage(saved),
  setItem() { throw new DOMException('full', 'QuotaExceededError') }
})
