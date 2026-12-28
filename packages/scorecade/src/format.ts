import type { Board } from './types.ts'

const whole = (value: number) => value.toLocaleString('en-US')

export function formatScore(board: Pick<Board, 'format' | 'unit' | 'labels'>, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '–' // such as a best that isn't there yet
  switch (board.format) {
    case 'time': {
      // Whole hundredths, cut off rather than rounded, as a stopwatch does.
      const two = (part: number) => String(Math.floor(part)).padStart(2, '0')
      return `${Math.floor(value / 60_000)}:${two((value % 60_000) / 1_000)}.${two((value % 1_000) / 10)}`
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
