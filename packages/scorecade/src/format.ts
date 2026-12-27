import type { Board } from './types.ts'

const whole = (value: number) => value.toLocaleString('en-US')

export function formatScore(board: Pick<Board, 'format' | 'unit' | 'labels'>, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '–' // such as a best that isn't there yet
  switch (board.format) {
    case 'time': {
      // Whole tenths, cut off rather than rounded, so a time never looks better than it was.
      const tenths = Math.floor(value / 100)
      const minutes = Math.floor(tenths / 600)
      const seconds = Math.floor((tenths % 600) / 10)
      return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths % 10}`
    }
    case 'cash':
      return `${value < 0 ? '−' : ''}$${whole(Math.abs(value))}`
    case 'count':
      return board.unit ? `${whole(value)} ${board.unit}` : whole(value)
    case 'stage':
      return board.labels?.[value] ?? String(value)
    default:
      return whole(value)
  }
}
