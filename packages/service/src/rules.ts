import type { ServiceBoard } from './config.ts'

// Room for slow networks in every time check.
const SLACK_MS = 5_000

/** Whether a score can be real, going by the board's limits and how long ago the run began. */
export function checkScore(board: Pick<ServiceBoard, 'format' | 'min' | 'limits'>, value: unknown, elapsedMs: number): value is number {
  const { format, min, limits: { max, minSeconds, maxPerSecond } } = board
  if (!Number.isSafeInteger(value)) return false
  const score = value as number
  const allowed = elapsedMs + SLACK_MS
  return (min === null || score >= min)
    && (max === undefined || score <= max)
    && (minSeconds === undefined || allowed >= minSeconds * 1000)
    && (maxPerSecond === undefined || score <= (maxPerSecond * allowed) / 1000)
    && (format !== 'time' || score <= allowed)
}
