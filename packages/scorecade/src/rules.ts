import type { Board, Period } from './types.ts'

export const PERIODS: Period[] = ['today', 'week', 'all']

const DAY = 86_400_000
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

// Which day and week a moment belongs to, by UTC or by the device's own clock. Weeks start on Monday.
export function periodKeys(ms: number, local: boolean): Record<Period, string> {
  const date = new Date(ms)
  // The same date at midnight UTC, so that a day is always 24 hours in what follows.
  const day = local ? Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) : ms
  const sinceMonday = (new Date(day).getUTCDay() + 6) % 7
  return { today: `d:${isoDay(day)}`, week: `w:${isoDay(day - sinceMonday * DAY)}`, all: 'all' }
}

// Lower is always better, so one comparison serves every board.
export const sortValue = (board: Pick<Board, 'better'>, value: number) => (board.better === 'high' ? -value : value)
