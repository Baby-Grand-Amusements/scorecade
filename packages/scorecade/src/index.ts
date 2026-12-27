import './elements/define.ts'
import type { Scores } from './client.ts'

export { createScores } from './registry.ts'
export { ScoreError, type ScoreErrorCode } from './errors.ts'
export type { Scores, ScoresOptions } from './client.ts'
export type { Text } from './text.ts'
export type {
  Board, BoardOptions, BoardRow, BoardView, Format, NameResult, Period, Ranks, Run, RunResult, SaveRequest, ScoreStorage,
  StoragePlayer, StorageRow, TopOptions
} from './types.ts'

/** `<score-panel>`, `<score-board>` or `<score-entry>`. */
export interface ScoreElement extends HTMLElement {
  /** The scores it shows. It finds them by itself, unless the page has more than one game. */
  scores: Scores | null
}

declare global {
  interface HTMLElementTagNameMap {
    'score-panel': ScoreElement
    'score-board': ScoreElement
    'score-entry': ScoreElement
  }
}
